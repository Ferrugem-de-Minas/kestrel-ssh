use std::{collections::BTreeMap, sync::Arc};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;

use super::ports::{secret_key, KnownHostsStore, Repository, SecretStore, VaultCipher};
use crate::domain::{
    activity::WorkspaceTemplate,
    host::{Group, Host},
    keychain::{Identity, KeyEntry},
    snippet::Snippet,
    tunnel::Tunnel,
    AppError, AppResult, Entity,
};

const VERSION: u32 = 1;
const MIN_PASSWORD: usize = 8;

/// Tudo o que define o app, menos o histórico.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Vault {
    version: u32,
    hosts: Vec<Host>,
    groups: Vec<Group>,
    keys: Vec<KeyEntry>,
    identities: Vec<Identity>,
    snippets: Vec<Snippet>,
    tunnels: Vec<Tunnel>,
    workspaces: Vec<WorkspaceTemplate>,
    known_hosts: String,
    secrets: BTreeMap<String, String>,
    /// Preferências da interface, sem interpretação aqui.
    settings: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    pub hosts: usize,
    pub keys: usize,
    pub snippets: usize,
    pub tunnels: usize,
    pub settings: Value,
}

pub struct Repositories {
    pub hosts: Arc<dyn Repository<Host>>,
    pub groups: Arc<dyn Repository<Group>>,
    pub keys: Arc<dyn Repository<KeyEntry>>,
    pub identities: Arc<dyn Repository<Identity>>,
    pub snippets: Arc<dyn Repository<Snippet>>,
    pub tunnels: Arc<dyn Repository<Tunnel>>,
    pub workspaces: Arc<dyn Repository<WorkspaceTemplate>>,
}

/// Exporta e restaura o cofre inteiro num arquivo cifrado.
pub struct BackupService {
    repos: Repositories,
    known_hosts: Arc<dyn KnownHostsStore>,
    secrets: Arc<dyn SecretStore>,
    cipher: Arc<dyn VaultCipher>,
}

impl BackupService {
    pub fn new(
        repos: Repositories,
        known_hosts: Arc<dyn KnownHostsStore>,
        secrets: Arc<dyn SecretStore>,
        cipher: Arc<dyn VaultCipher>,
    ) -> Self {
        Self {
            repos,
            known_hosts,
            secrets,
            cipher,
        }
    }

    pub fn export(&self, password: &str, settings: Value) -> AppResult<String> {
        if password.chars().count() < MIN_PASSWORD {
            return Err(AppError::validation(crate::trf!(
                "Use uma senha de ao menos {MIN_PASSWORD} caracteres no backup",
                "Use a password of at least {MIN_PASSWORD} characters for the backup"
            )));
        }
        let r = &self.repos;
        let (hosts, keys, identities) = (r.hosts.list()?, r.keys.list()?, r.identities.list()?);

        let mut names = Vec::new();
        for h in &hosts {
            if h.has_saved_secret {
                names.push(secret_key::host(&h.id.0));
            }
            if h.options.proxy.is_some() {
                names.push(secret_key::proxy(&h.id.0));
            }
        }
        for k in &keys {
            names.push(secret_key::private_key(&k.id));
            names.push(secret_key::passphrase(&k.id));
        }
        for i in identities.iter().filter(|i| i.has_password) {
            names.push(secret_key::identity(&i.id));
        }
        let mut secrets = BTreeMap::new();
        for name in names {
            if let Some(s) = self.secrets.get(&name)? {
                secrets.insert(name, s);
            }
        }

        let known_hosts = self
            .known_hosts
            .list()?
            .iter()
            .map(|k| format!("{} {}\n", k.pattern, k.key.openssh))
            .collect();
        let vault = Vault {
            version: VERSION,
            hosts,
            groups: r.groups.list()?,
            keys,
            identities,
            snippets: r.snippets.list()?,
            tunnels: r.tunnels.list()?,
            workspaces: r.workspaces.list()?,
            known_hosts,
            secrets,
            settings,
        };
        let plain = serde_json::to_vec(&vault).map_err(AppError::storage)?;
        self.cipher.seal(password, &plain)
    }

    /// Junta o backup ao que já existe. Itens com o mesmo id são substituídos;
    /// os que só existem aqui ficam como estão.
    pub fn restore(&self, password: &str, sealed: &str) -> AppResult<Restored> {
        let plain = self.cipher.open(password, sealed)?;
        let vault: Vault = parse(&plain)?;
        if vault.version > VERSION {
            return Err(AppError::validation(crate::i18n::tr(
                "Este backup foi feito por uma versão mais nova do Kestrel. Atualize o app.",
                "This backup was made by a newer version of Kestrel. Update the app.",
            )));
        }
        // Segredos primeiro: se o cofre falhar, nada fica apontando para o vazio.
        for (name, value) in &vault.secrets {
            self.secrets.set(name, value)?;
        }
        let restored = Restored {
            hosts: vault.hosts.len(),
            keys: vault.keys.len(),
            snippets: vault.snippets.len(),
            tunnels: vault.tunnels.len(),
            settings: vault.settings,
        };
        let r = &self.repos;
        put_all(&r.groups, vault.groups)?;
        put_all(&r.keys, vault.keys)?;
        put_all(&r.identities, vault.identities)?;
        put_all(&r.hosts, vault.hosts)?;
        put_all(&r.snippets, vault.snippets)?;
        put_all(&r.tunnels, vault.tunnels)?;
        put_all(&r.workspaces, vault.workspaces)?;
        self.known_hosts.import(&vault.known_hosts)?;
        Ok(restored)
    }
}

fn parse<T: DeserializeOwned>(bytes: &[u8]) -> AppResult<T> {
    serde_json::from_slice(bytes).map_err(|e| {
        AppError::validation(crate::trf!(
            "Backup ilegível: {e}",
            "Unreadable backup: {e}"
        ))
    })
}

fn put_all<T: Entity>(repo: &Arc<dyn Repository<T>>, items: Vec<T>) -> AppResult<()> {
    items.into_iter().try_for_each(|i| repo.upsert(i))
}
