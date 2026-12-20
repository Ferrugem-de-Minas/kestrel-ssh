use std::sync::Arc;

use super::ports::{secret_key, Repository, SecretStore};
use crate::domain::{
    host::{in_group, normalize_group, Group, Host, HostDraft, HostId},
    AppError, AppResult,
};

/// O que fazer com o segredo ao salvar um host.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(tag = "action", content = "value", rename_all = "camelCase")]
pub enum SecretChange {
    /// Mantém o que já está no keychain.
    #[default]
    Keep,
    /// Grava (ou troca) o segredo.
    Set(String),
    /// Apaga o segredo do keychain.
    Clear,
}

impl SecretChange {
    /// Aplica a mudança em `key` e diz se há segredo guardado depois dela.
    pub fn apply(self, secrets: &dyn SecretStore, key: &str, current: bool) -> AppResult<bool> {
        match self {
            SecretChange::Keep => Ok(current),
            SecretChange::Set(s) if s.is_empty() => Ok(current),
            SecretChange::Set(s) => {
                secrets.set(key, &s)?;
                Ok(true)
            }
            // Sem segredo guardado não há o que apagar: assim quem não tem cofre salva hosts.
            SecretChange::Clear if !current => Ok(false),
            SecretChange::Clear => {
                secrets.delete(key)?;
                Ok(false)
            }
        }
    }
}

/// Hosts e grupos.
pub struct HostService {
    repo: Arc<dyn Repository<Host>>,
    groups: Arc<dyn Repository<Group>>,
    secrets: Arc<dyn SecretStore>,
    clock: fn() -> i64,
}

impl HostService {
    pub fn new(
        repo: Arc<dyn Repository<Host>>,
        groups: Arc<dyn Repository<Group>>,
        secrets: Arc<dyn SecretStore>,
    ) -> Self {
        Self {
            repo,
            groups,
            secrets,
            clock: || chrono::Utc::now().timestamp(),
        }
    }

    pub fn list(&self) -> AppResult<Vec<Host>> {
        let mut hosts = self.repo.list()?;
        hosts.sort_by(|a, b| {
            a.group
                .cmp(&b.group)
                .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
        });
        Ok(hosts)
    }

    pub fn get(&self, id: &HostId) -> AppResult<Host> {
        self.repo
            .get(&id.0)?
            .ok_or_else(|| AppError::not_found(format!("host {id}")))
    }

    /// O host já com os valores herdados do grupo.
    pub fn resolved(&self, id: &HostId) -> AppResult<Host> {
        Ok(self.get(id)?.with_group_defaults(&self.groups.list()?))
    }

    pub fn create(
        &self,
        draft: HostDraft,
        secret: SecretChange,
        proxy_secret: SecretChange,
    ) -> AppResult<Host> {
        let d = draft.validated()?;
        let now = (self.clock)();
        let mut host = Host {
            id: HostId::new(),
            label: d.label,
            hostname: d.hostname,
            port: d.port,
            username: d.username,
            auth: d.auth,
            group: d.group,
            has_saved_secret: false,
            created_at: now,
            updated_at: now,
            last_connected_at: None,
            os: None,
            options: d.options,
        };
        host.has_saved_secret =
            secret.apply(&*self.secrets, &secret_key::host(&host.id.0), false)?;
        proxy_secret.apply(&*self.secrets, &secret_key::proxy(&host.id.0), false)?;
        self.repo.upsert(host.clone())?;
        Ok(host)
    }

    pub fn update(
        &self,
        id: &HostId,
        draft: HostDraft,
        secret: SecretChange,
        proxy_secret: SecretChange,
    ) -> AppResult<Host> {
        let mut host = self.get(id)?;
        let d = draft.validated()?;
        let had_proxy = host.options.proxy.is_some();
        host.label = d.label;
        host.hostname = d.hostname;
        host.port = d.port;
        host.username = d.username;
        host.auth = d.auth;
        host.group = d.group;
        host.options = d.options;
        host.updated_at = (self.clock)();
        host.has_saved_secret = secret.apply(
            &*self.secrets,
            &secret_key::host(&id.0),
            host.has_saved_secret,
        )?;
        proxy_secret.apply(&*self.secrets, &secret_key::proxy(&id.0), had_proxy)?;
        self.repo.upsert(host.clone())?;
        Ok(host)
    }

    pub fn delete(&self, id: &HostId) -> AppResult<()> {
        // Apaga primeiro o segredo: nunca deixar senha órfã no keychain.
        let host = self.get(id)?;
        if host.has_saved_secret {
            self.secrets.delete(&secret_key::host(&id.0))?;
        }
        if host.options.proxy.is_some() {
            self.secrets.delete(&secret_key::proxy(&id.0))?;
        }
        self.repo.delete(&id.0)
    }

    /// Anota que o host foi usado agora e, se for novo, o sistema dele.
    pub fn touch(&self, id: &HostId, os: Option<String>) -> AppResult<()> {
        let mut host = self.get(id)?;
        host.last_connected_at = Some((self.clock)());
        if os.is_some() {
            host.os = os;
        }
        self.repo.upsert(host)
    }

    pub(super) fn mark_secret_saved(&self, id: &HostId) -> AppResult<()> {
        let mut host = self.get(id)?;
        host.has_saved_secret = true;
        self.repo.upsert(host)
    }

    // ---- Grupos ----

    pub fn groups(&self) -> AppResult<Vec<Group>> {
        let mut groups = self.groups.list()?;
        groups.sort_by_key(|g| g.path.to_lowercase());
        Ok(groups)
    }

    /// Cria ou altera um grupo. Mudar o caminho leva junto os hosts e os subgrupos.
    pub fn save_group(&self, previous: Option<String>, mut group: Group) -> AppResult<Group> {
        group.path = normalize_group(&group.path).ok_or_else(|| {
            AppError::validation(crate::i18n::tr(
                "Dê um nome ao grupo",
                "Give the group a name",
            ))
        })?;
        group.username = group
            .username
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty());
        if group.auth == Some(crate::domain::host::AuthMethod::Inherit) {
            group.auth = None;
        }
        if let Some(old) = previous.filter(|old| *old != group.path) {
            if in_group(&group.path, &old) {
                return Err(AppError::validation(crate::i18n::tr(
                    "Um grupo não pode ficar dentro dele mesmo",
                    "A group can't be inside itself",
                )));
            }
            self.rebase(&old, Some(&group.path))?;
        }
        self.groups.upsert(group.clone())?;
        Ok(group)
    }

    /// Apaga o grupo; hosts e subgrupos sobem para o grupo de cima.
    pub fn delete_group(&self, path: &str) -> AppResult<()> {
        self.groups.delete(path)?;
        self.rebase(path, path.rsplit_once('/').map(|(parent, _)| parent))
    }

    fn rebase(&self, old: &str, new: Option<&str>) -> AppResult<()> {
        let moved = |path: &str| -> Option<String> {
            let rest = path[old.len()..].trim_start_matches('/');
            normalize_group(&format!("{}/{rest}", new.unwrap_or("")))
        };
        for mut h in self.repo.list()? {
            if let Some(g) = h.group.clone().filter(|g| in_group(g, old)) {
                h.group = moved(&g);
                self.repo.upsert(h)?;
            }
        }
        for mut g in self.groups.list()? {
            if in_group(&g.path, old) {
                self.groups.delete(&g.path)?;
                if let Some(path) = moved(&g.path) {
                    g.path = path;
                    self.groups.upsert(g)?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::host::AuthMethod;
    use crate::infrastructure::{persistence::MemoryRepository, secrets::MemorySecretStore};

    fn service() -> (HostService, Arc<MemorySecretStore>) {
        let secrets = Arc::new(MemorySecretStore::default());
        (
            HostService::new(
                Arc::new(MemoryRepository::default()),
                Arc::new(MemoryRepository::default()),
                secrets.clone(),
            ),
            secrets,
        )
    }

    fn draft() -> HostDraft {
        HostDraft {
            label: "web".into(),
            hostname: "10.0.0.1".into(),
            port: 22,
            username: "deploy".into(),
            auth: AuthMethod::Password,
            group: Some("Prod".into()),
            options: Default::default(),
        }
    }

    #[test]
    fn segredo_vai_para_o_cofre_e_nao_para_o_host() {
        let (svc, secrets) = service();
        let h = svc
            .create(
                draft(),
                SecretChange::Set("s3nha".into()),
                SecretChange::Keep,
            )
            .unwrap();
        assert!(h.has_saved_secret);
        assert_eq!(
            secrets.get(&secret_key::host(&h.id.0)).unwrap().as_deref(),
            Some("s3nha")
        );
        let json = serde_json::to_string(&h).unwrap();
        assert!(!json.contains("s3nha"));
    }

    #[test]
    fn apagar_host_apaga_segredo() {
        let (svc, secrets) = service();
        let h = svc
            .create(draft(), SecretChange::Set("x".into()), SecretChange::Keep)
            .unwrap();
        svc.delete(&h.id).unwrap();
        assert_eq!(secrets.get(&secret_key::host(&h.id.0)).unwrap(), None);
        assert!(svc.list().unwrap().is_empty());
    }

    #[test]
    fn editar_mantem_segredo_com_keep() {
        let (svc, _) = service();
        let h = svc
            .create(draft(), SecretChange::Set("x".into()), SecretChange::Keep)
            .unwrap();
        let mut d = draft();
        d.label = "novo".into();
        let h2 = svc
            .update(&h.id, d, SecretChange::Keep, SecretChange::Keep)
            .unwrap();
        assert!(h2.has_saved_secret);
        assert_eq!(h2.label, "novo");
    }

    #[test]
    fn renomear_e_apagar_grupo_move_os_hosts() {
        let (svc, _) = service();
        let mut d = draft();
        d.group = Some("Prod/Web".into());
        let h = svc
            .create(d, SecretChange::Keep, SecretChange::Keep)
            .unwrap();
        let group = |p: &str| Group {
            path: p.into(),
            ..Default::default()
        };
        svc.save_group(None, group("Prod")).unwrap();
        svc.save_group(None, group("Prod/Web")).unwrap();

        svc.save_group(Some("Prod".into()), group("Produção"))
            .unwrap();
        assert_eq!(
            svc.get(&h.id).unwrap().group.as_deref(),
            Some("Produção/Web")
        );
        let paths: Vec<_> = svc.groups().unwrap().into_iter().map(|g| g.path).collect();
        assert_eq!(paths, ["Produção", "Produção/Web"]);

        assert!(svc
            .save_group(Some("Produção".into()), group("Produção/X"))
            .is_err());

        svc.delete_group("Produção").unwrap();
        assert_eq!(svc.get(&h.id).unwrap().group.as_deref(), Some("Web"));
        svc.delete_group("Web").unwrap();
        assert_eq!(svc.get(&h.id).unwrap().group, None);
    }
}
