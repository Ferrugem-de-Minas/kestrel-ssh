use std::sync::Arc;

use super::ports::{HostRepository, SecretStore};
use crate::domain::{
    host::{Host, HostDraft, HostId},
    AppError, AppResult,
};

/// O que fazer com o segredo ao salvar um host.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(tag = "action", content = "value", rename_all = "camelCase")]
pub enum SecretChange {
    /// Mantém o que já está no keychain.
    Keep,
    /// Grava (ou troca) o segredo.
    Set(String),
    /// Apaga o segredo do keychain.
    Clear,
}

pub struct HostService {
    repo: Arc<dyn HostRepository>,
    secrets: Arc<dyn SecretStore>,
    clock: fn() -> i64,
}

impl HostService {
    pub fn new(repo: Arc<dyn HostRepository>, secrets: Arc<dyn SecretStore>) -> Self {
        Self {
            repo,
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
            .get(id)?
            .ok_or_else(|| AppError::not_found(format!("host {id}")))
    }

    pub fn create(&self, draft: HostDraft, secret: SecretChange) -> AppResult<Host> {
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
        };
        host.has_saved_secret = self.apply_secret(&host.id, secret, false)?;
        self.repo.upsert(host.clone())?;
        Ok(host)
    }

    pub fn update(&self, id: &HostId, draft: HostDraft, secret: SecretChange) -> AppResult<Host> {
        let mut host = self.get(id)?;
        let d = draft.validated()?;
        host.label = d.label;
        host.hostname = d.hostname;
        host.port = d.port;
        host.username = d.username;
        host.auth = d.auth;
        host.group = d.group;
        host.updated_at = (self.clock)();
        host.has_saved_secret = self.apply_secret(&host.id, secret, host.has_saved_secret)?;
        self.repo.upsert(host.clone())?;
        Ok(host)
    }

    pub fn delete(&self, id: &HostId) -> AppResult<()> {
        // Apaga primeiro o segredo: nunca deixar senha órfã no keychain.
        self.secrets.delete(id)?;
        self.repo.delete(id)
    }

    /// Grava a senha digitada na hora da conexão, se o usuário pediu "lembrar".
    pub fn remember_secret(&self, id: &HostId, secret: &str) -> AppResult<()> {
        let mut host = self.get(id)?;
        self.secrets.set(id, secret)?;
        host.has_saved_secret = true;
        self.repo.upsert(host)
    }

    pub fn saved_secret(&self, id: &HostId) -> AppResult<Option<String>> {
        self.secrets.get(id)
    }

    fn apply_secret(&self, id: &HostId, change: SecretChange, current: bool) -> AppResult<bool> {
        match change {
            SecretChange::Keep => Ok(current),
            SecretChange::Set(s) if s.is_empty() => Ok(current),
            SecretChange::Set(s) => {
                self.secrets.set(id, &s)?;
                Ok(true)
            }
            SecretChange::Clear => {
                self.secrets.delete(id)?;
                Ok(false)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::host::AuthMethod;
    use crate::infrastructure::{
        persistence::memory::MemoryHostRepository, secrets::MemorySecretStore,
    };

    fn service() -> (HostService, Arc<MemorySecretStore>) {
        let secrets = Arc::new(MemorySecretStore::default());
        (
            HostService::new(Arc::new(MemoryHostRepository::default()), secrets.clone()),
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
        }
    }

    #[test]
    fn segredo_vai_para_o_cofre_e_nao_para_o_host() {
        let (svc, secrets) = service();
        let h = svc
            .create(draft(), SecretChange::Set("s3nha".into()))
            .unwrap();
        assert!(h.has_saved_secret);
        assert_eq!(secrets.get(&h.id).unwrap().as_deref(), Some("s3nha"));
        let json = serde_json::to_string(&h).unwrap();
        assert!(!json.contains("s3nha"));
    }

    #[test]
    fn apagar_host_apaga_segredo() {
        let (svc, secrets) = service();
        let h = svc.create(draft(), SecretChange::Set("x".into())).unwrap();
        svc.delete(&h.id).unwrap();
        assert_eq!(secrets.get(&h.id).unwrap(), None);
        assert!(svc.list().unwrap().is_empty());
    }

    #[test]
    fn editar_mantem_segredo_com_keep() {
        let (svc, _) = service();
        let h = svc.create(draft(), SecretChange::Set("x".into())).unwrap();
        let mut d = draft();
        d.label = "novo".into();
        let h2 = svc.update(&h.id, d, SecretChange::Keep).unwrap();
        assert!(h2.has_saved_secret);
        assert_eq!(h2.label, "novo");
    }
}
