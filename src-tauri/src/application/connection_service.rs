use std::{collections::HashMap, sync::Arc};

use serde::Deserialize;

use super::{
    ports::{secret_key, ConnectParams, Credential, Hop, SecretStore, SshConnection, SshConnector},
    HostService, KeychainService,
};
use crate::domain::{
    host::{AuthMethod, Host},
    AppError, AppResult,
};

/// Respostas que o usuário já deu nesta tentativa de conexão.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConnectAnswers {
    /// Senha ou passphrase digitada, por id de host (o destino ou um salto).
    pub secrets: HashMap<String, TypedSecret>,
    /// Impressões digitais aprovadas no diálogo de confiança.
    pub accept_fingerprints: Vec<String>,
}

#[derive(Clone, Deserialize)]
pub struct TypedSecret {
    pub value: String,
    /// Guardar no cofre depois de conectar com sucesso.
    #[serde(default)]
    pub remember: bool,
}

impl std::fmt::Debug for TypedSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("TypedSecret(…)")
    }
}

pub struct Connected {
    pub connection: Arc<dyn SshConnection>,
    pub warning: Option<String>,
}

/// Transforma um host salvo numa conexão autenticada: resolve grupo, identidade,
/// chaves, proxy e saltos. Usado por terminais, SFTP e túneis.
pub struct ConnectionService {
    hosts: Arc<HostService>,
    keychain: Arc<KeychainService>,
    secrets: Arc<dyn SecretStore>,
    connector: Arc<dyn SshConnector>,
}

/// Onde mora o segredo que a autenticação do host usa.
struct Slot {
    key: String,
    passphrase: bool,
}

impl ConnectionService {
    pub fn new(
        hosts: Arc<HostService>,
        keychain: Arc<KeychainService>,
        secrets: Arc<dyn SecretStore>,
        connector: Arc<dyn SshConnector>,
    ) -> Self {
        Self {
            hosts,
            keychain,
            secrets,
            connector,
        }
    }

    /// `host` já deve vir com os valores do grupo (`HostService::resolved`).
    pub async fn connect(&self, host: &Host, answers: &ConnectAnswers) -> AppResult<Connected> {
        let mut route = Vec::new();
        for id in &host.options.jump_host_ids {
            let jump = self.hosts.resolved(id).map_err(|_| {
                AppError::validation(crate::trf!(
                    "Um servidor de salto de \"{}\" não existe mais. Edite o host.",
                    "A jump server used by \"{}\" no longer exists. Edit the host.",
                    host.label
                ))
            })?;
            route.push(jump);
        }
        route.push(host.clone());

        let mut hops = Vec::with_capacity(route.len());
        for h in &route {
            hops.push(self.hop(h, answers)?);
        }

        // O proxy vale para a primeira conexão TCP, seja um salto ou o destino.
        let proxy = match &host.options.proxy {
            Some(p) => {
                let password = match p.username {
                    Some(_) => self.secrets.get(&secret_key::proxy(&host.id.0))?,
                    None => None,
                };
                Some((p.clone(), password))
            }
            None => None,
        };

        let connection = self
            .connector
            .connect(ConnectParams {
                hops,
                proxy,
                accept_fingerprints: answers.accept_fingerprints.clone(),
                agent_forwarding: host.options.agent_forwarding,
            })
            .await?;

        // Falhar ao guardar a senha não deve derrubar uma conexão que já deu certo.
        let mut warning = None;
        for h in &route {
            let typed = answers.secrets.get(&h.id.0).filter(|s| s.remember);
            if let Some(s) = typed.filter(|s| !s.value.is_empty()) {
                if let Err(e) = self.remember(h, &s.value) {
                    warning = Some(crate::trf!(
                        "Conectado, mas a senha não foi guardada. {e}",
                        "Connected, but the password was not saved. {e}"
                    ));
                }
            }
        }
        Ok(Connected {
            connection,
            warning,
        })
    }

    /// Senha guardada do host, para responder a um pedido do `sudo`.
    pub fn saved_password(&self, host: &Host) -> AppResult<Option<String>> {
        match self.slot(host)? {
            Some(slot) if !slot.passphrase => self.secrets.get(&slot.key),
            _ => Ok(None),
        }
    }

    fn slot(&self, host: &Host) -> AppResult<Option<Slot>> {
        let slot = |key, passphrase| Some(Slot { key, passphrase });
        Ok(match &host.auth {
            AuthMethod::Password => slot(secret_key::host(&host.id.0), false),
            AuthMethod::PrivateKey { .. } => slot(secret_key::host(&host.id.0), true),
            AuthMethod::StoredKey { key_id } => slot(secret_key::passphrase(key_id), true),
            AuthMethod::Identity { identity_id } => {
                match self.keychain.identity(identity_id)?.key_id {
                    Some(key) => slot(secret_key::passphrase(&key), true),
                    None => slot(secret_key::identity(identity_id), false),
                }
            }
            AuthMethod::Agent | AuthMethod::Interactive | AuthMethod::Inherit => None,
        })
    }

    fn remember(&self, host: &Host, secret: &str) -> AppResult<()> {
        let Some(slot) = self.slot(host)? else {
            return Ok(());
        };
        self.secrets.set(&slot.key, secret)?;
        if slot.key == secret_key::host(&host.id.0) {
            self.hosts.mark_secret_saved(&host.id)?;
        }
        Ok(())
    }

    fn hop(&self, host: &Host, answers: &ConnectAnswers) -> AppResult<Hop> {
        let mut username = host.username.clone();
        let mut key_id = None;
        match &host.auth {
            AuthMethod::Identity { identity_id } => {
                let identity = self.keychain.identity(identity_id)?;
                key_id = identity.key_id;
                if username.is_empty() {
                    username = identity.username;
                }
            }
            AuthMethod::StoredKey { key_id: id } => key_id = Some(id.clone()),
            _ => {}
        }
        if username.is_empty() {
            return Err(AppError::validation(crate::trf!(
                "Informe o usuário de \"{}\" no host ou no grupo",
                "Set the username for \"{}\" on the host or the group",
                host.label
            )));
        }

        let typed = answers
            .secrets
            .get(&host.id.0)
            .map(|s| s.value.clone())
            .filter(|s| !s.is_empty());
        let secret = match (typed, self.slot(host)?) {
            (Some(s), _) => Some(s),
            // `has_saved_secret` evita tocar no cofre à toa quando não há nada guardado.
            (None, Some(slot))
                if host.has_saved_secret || slot.key != secret_key::host(&host.id.0) =>
            {
                self.secrets.get(&slot.key)?
            }
            _ => None,
        };

        let credential =
            if let Some(id) = key_id {
                let key = self.keychain.key(&id)?;
                Credential::KeyData {
                    pem: self.keychain.private_pem(&id)?,
                    passphrase: secret,
                    certificate: key.certificate,
                }
            } else {
                match &host.auth {
                    AuthMethod::PrivateKey { key_path } => Credential::KeyFile {
                        path: expand_home(key_path),
                        passphrase: secret,
                    },
                    AuthMethod::Agent => Credential::Agent,
                    AuthMethod::Interactive => Credential::Interactive,
                    AuthMethod::Inherit => return Err(AppError::validation(crate::trf!(
                        "\"{}\" usa a autenticação do grupo, mas o grupo não define nenhuma",
                        "\"{}\" uses the group's authentication, but the group doesn't define any",
                        host.label
                    ))),
                    _ => Credential::Password(secret.ok_or_else(|| AppError::SecretRequired {
                        host_id: host.id.0.clone(),
                        label: host.label.clone(),
                        passphrase: false,
                    })?),
                }
            };

        Ok(Hop {
            host_id: host.id.0.clone(),
            label: host.label.clone(),
            hostname: host.hostname.clone(),
            port: host.port,
            username,
            credential,
        })
    }
}

/// Aceita `~/...` no caminho da chave.
pub fn expand_home(path: &str) -> String {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return std::path::Path::new(&home)
                .join(rest)
                .to_string_lossy()
                .into_owned();
        }
    }
    path.to_string()
}
