use std::sync::Arc;

use super::{
    host_service::SecretChange,
    ports::{secret_key, KeyTool, Repository, SecretStore},
};
use crate::domain::{
    host::{AuthMethod, Group, Host},
    keychain::{Identity, IdentityDraft, KeyEntry, KeyKind, KeyMaterial},
    AppError, AppResult,
};

/// Chaveiro: chaves SSH e identidades reutilizáveis.
pub struct KeychainService {
    keys: Arc<dyn Repository<KeyEntry>>,
    identities: Arc<dyn Repository<Identity>>,
    hosts: Arc<dyn Repository<Host>>,
    groups: Arc<dyn Repository<Group>>,
    secrets: Arc<dyn SecretStore>,
    tool: Arc<dyn KeyTool>,
}

impl KeychainService {
    pub fn new(
        keys: Arc<dyn Repository<KeyEntry>>,
        identities: Arc<dyn Repository<Identity>>,
        hosts: Arc<dyn Repository<Host>>,
        groups: Arc<dyn Repository<Group>>,
        secrets: Arc<dyn SecretStore>,
        tool: Arc<dyn KeyTool>,
    ) -> Self {
        Self {
            keys,
            identities,
            hosts,
            groups,
            secrets,
            tool,
        }
    }

    pub fn keys(&self) -> AppResult<Vec<KeyEntry>> {
        let mut list = self.keys.list()?;
        list.sort_by_key(|k| k.label.to_lowercase());
        Ok(list)
    }

    pub fn key(&self, id: &str) -> AppResult<KeyEntry> {
        self.keys.get(id)?.ok_or_else(|| {
            AppError::not_found(crate::i18n::tr(
                "a chave escolhida (foi apagada do chaveiro)",
                "the chosen key (it was deleted from the keychain)",
            ))
        })
    }

    pub fn generate(
        &self,
        label: String,
        kind: KeyKind,
        passphrase: Option<String>,
        save_passphrase: bool,
    ) -> AppResult<KeyEntry> {
        let passphrase = passphrase.filter(|p| !p.is_empty());
        let label = required_label(label)?;
        let material = self.tool.generate(kind, &label, passphrase.as_deref())?;
        self.store(label, material, passphrase.filter(|_| save_passphrase))
    }

    /// Importa uma chave privada (OpenSSH, PEM ou PPK). Se tiver passphrase, ela precisa vir junto.
    pub fn import(
        &self,
        label: String,
        pem: &str,
        passphrase: Option<String>,
        save_passphrase: bool,
    ) -> AppResult<KeyEntry> {
        let passphrase = passphrase.filter(|p| !p.is_empty());
        let material = self.tool.parse(pem, passphrase.as_deref())?;
        let label = match label.trim() {
            "" if !material.comment.trim().is_empty() => material.comment.trim().to_string(),
            "" => material.algorithm.clone(),
            l => l.to_string(),
        };
        if let Some(k) = self
            .keys
            .list()?
            .into_iter()
            .find(|k| k.fingerprint == material.fingerprint)
        {
            return Err(AppError::validation(crate::trf!(
                "Esta chave já está no chaveiro como \"{}\"",
                "This key is already in the keychain as \"{}\"",
                k.label
            )));
        }
        self.store(label, material, passphrase.filter(|_| save_passphrase))
    }

    fn store(
        &self,
        label: String,
        m: KeyMaterial,
        passphrase: Option<String>,
    ) -> AppResult<KeyEntry> {
        let id = uuid::Uuid::new_v4().to_string();
        self.secrets
            .set(&secret_key::private_key(&id), &m.private_pem)?;
        if let Some(p) = passphrase.filter(|_| m.encrypted) {
            self.secrets.set(&secret_key::passphrase(&id), &p)?;
        }
        let entry = KeyEntry {
            id,
            label,
            algorithm: m.algorithm,
            public_key: m.public_key,
            fingerprint: m.fingerprint,
            certificate: None,
            has_passphrase: m.encrypted,
            created_at: chrono::Utc::now().timestamp(),
        };
        self.keys.upsert(entry.clone())?;
        Ok(entry)
    }

    pub fn update_key(
        &self,
        id: &str,
        label: String,
        certificate: Option<String>,
    ) -> AppResult<KeyEntry> {
        let mut key = self.key(id)?;
        key.label = required_label(label)?;
        key.certificate = certificate
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        if let Some(c) = &key.certificate {
            self.tool.check_certificate(c, &key.public_key)?;
        }
        self.keys.upsert(key.clone())?;
        Ok(key)
    }

    pub fn delete_key(&self, id: &str) -> AppResult<()> {
        let auth = AuthMethod::StoredKey { key_id: id.into() };
        let mut users = self.users_of(&auth)?;
        users.extend(
            self.identities
                .list()?
                .into_iter()
                .filter(|i| i.key_id.as_deref() == Some(id))
                .map(|i| i.label),
        );
        ensure_unused(crate::i18n::tr("A chave", "The key"), &users)?;
        self.secrets.delete(&secret_key::private_key(id))?;
        self.secrets.delete(&secret_key::passphrase(id))?;
        self.keys.delete(id)
    }

    pub fn private_pem(&self, id: &str) -> AppResult<String> {
        self.secrets
            .get(&secret_key::private_key(id))?
            .ok_or_else(|| {
                AppError::secret(crate::i18n::tr(
                    "a parte privada desta chave não está no cofre",
                    "the private part of this key is not in the vault",
                ))
            })
    }

    pub fn identities(&self) -> AppResult<Vec<Identity>> {
        let mut list = self.identities.list()?;
        list.sort_by_key(|i| i.label.to_lowercase());
        Ok(list)
    }

    pub fn identity(&self, id: &str) -> AppResult<Identity> {
        self.identities.get(id)?.ok_or_else(|| {
            AppError::not_found(crate::i18n::tr(
                "a identidade escolhida (foi apagada)",
                "the chosen identity (it was deleted)",
            ))
        })
    }

    pub fn save_identity(
        &self,
        id: Option<String>,
        draft: IdentityDraft,
        password: SecretChange,
    ) -> AppResult<Identity> {
        let had = match &id {
            Some(id) => self.identity(id)?.has_password,
            None => false,
        };
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let username = draft.username.trim().to_string();
        if username.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Informe o usuário da identidade",
                "Enter the identity's username",
            )));
        }
        let has_password = password.apply(&*self.secrets, &secret_key::identity(&id), had)?;
        let identity = Identity {
            id,
            label: match draft.label.trim() {
                "" => username.clone(),
                l => l.to_string(),
            },
            username,
            key_id: draft.key_id.filter(|k| !k.is_empty()),
            has_password,
        };
        self.identities.upsert(identity.clone())?;
        Ok(identity)
    }

    pub fn delete_identity(&self, id: &str) -> AppResult<()> {
        let auth = AuthMethod::Identity {
            identity_id: id.into(),
        };
        ensure_unused(
            crate::i18n::tr("A identidade", "The identity"),
            &self.users_of(&auth)?,
        )?;
        if self.identity(id)?.has_password {
            self.secrets.delete(&secret_key::identity(id))?;
        }
        self.identities.delete(id)
    }

    /// Hosts e grupos que dependem desta autenticação.
    fn users_of(&self, auth: &AuthMethod) -> AppResult<Vec<String>> {
        let hosts = self.hosts.list()?.into_iter();
        let groups = self.groups.list()?.into_iter();
        Ok(hosts
            .filter(|h| &h.auth == auth)
            .map(|h| h.label)
            .chain(
                groups
                    .filter(|g| g.auth.as_ref() == Some(auth))
                    .map(|g| g.path),
            )
            .collect())
    }
}

fn required_label(label: String) -> AppResult<String> {
    match label.trim() {
        "" => Err(AppError::validation(crate::i18n::tr(
            "Dê um nome à chave",
            "Give the key a name",
        ))),
        l => Ok(l.to_string()),
    }
}

fn ensure_unused(what: &str, users: &[String]) -> AppResult<()> {
    if users.is_empty() {
        return Ok(());
    }
    Err(AppError::validation(crate::trf!(
        "{what} ainda é usada por: {}",
        "{what} is still used by: {}",
        users.join(", ")
    )))
}
