use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use russh::{client, keys::PrivateKeyWithHashAlg, Disconnect};

use super::{handler::ClientHandler, sftp::RusshSftp, shell::RusshShell};
use crate::application::ports::{
    ConnectParams, Credential, KnownHostsStore, SessionSink, SftpClient, ShellChannel,
    SshConnection, SshConnector,
};
use crate::domain::{session::PtySize, AppError, AppResult};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

pub struct RusshConnector {
    known_hosts: Arc<dyn KnownHostsStore>,
}

impl RusshConnector {
    pub fn new(known_hosts: Arc<dyn KnownHostsStore>) -> Self {
        Self { known_hosts }
    }
}

#[async_trait]
impl SshConnector for RusshConnector {
    async fn connect(&self, p: ConnectParams) -> AppResult<Arc<dyn SshConnection>> {
        let config = Arc::new(client::Config {
            inactivity_timeout: None,
            keepalive_interval: Some(Duration::from_secs(30)),
            keepalive_max: 3,
            ..Default::default()
        });

        let rejection = Arc::new(Mutex::new(None));
        let handler = ClientHandler {
            host: p.hostname.clone(),
            port: p.port,
            known_hosts: self.known_hosts.clone(),
            accept_fingerprint: p.accept_fingerprint.clone(),
            rejection: rejection.clone(),
        };

        let connecting = client::connect(config, (p.hostname.as_str(), p.port), handler);
        let mut handle = match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
            Err(_) => {
                return Err(AppError::ssh(format!(
                    "Tempo esgotado ao conectar em {}:{}",
                    p.hostname, p.port
                )))
            }
            Ok(Err(e)) => {
                // Se foi o nosso handler que recusou a chave, devolve o motivo real.
                let reason = rejection.lock().unwrap().take();
                return Err(reason.unwrap_or_else(|| AppError::ssh(e)));
            }
            Ok(Ok(h)) => h,
        };

        let auth = match &p.credential {
            Credential::Password(pw) => handle
                .authenticate_password(p.username.clone(), pw.clone())
                .await
                .map_err(AppError::ssh)?,
            Credential::PrivateKey { path, passphrase } => {
                let key = russh::keys::load_secret_key(path, passphrase.as_deref()).map_err(
                    |e| match e {
                        russh::keys::Error::KeyIsEncrypted => AppError::SecretRequired {
                            host_id: String::new(),
                        },
                        russh::keys::Error::IO(io) => {
                            AppError::validation(format!("Não consegui ler a chave {path}: {io}"))
                        }
                        other if passphrase.is_some() => AppError::validation(format!(
                            "Passphrase incorreta ou chave inválida: {other}"
                        )),
                        other => AppError::validation(format!("Chave inválida: {other}")),
                    },
                )?;
                let hash = handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(AppError::ssh)?
                    .flatten();
                handle
                    .authenticate_publickey(
                        p.username.clone(),
                        PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                    )
                    .await
                    .map_err(AppError::ssh)?
            }
        };

        if !auth.success() {
            let _ = handle
                .disconnect(Disconnect::ByApplication, "", "pt-BR")
                .await;
            return Err(AppError::AuthFailed);
        }

        Ok(Arc::new(RusshConnection { handle }))
    }
}

/// Conexão autenticada; cada aba abre um canal de shell, e o SFTP abre outro.
pub struct RusshConnection {
    handle: client::Handle<ClientHandler>,
}

#[async_trait]
impl SshConnection for RusshConnection {
    async fn open_shell(
        &self,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(AppError::ssh)?;
        Ok(Arc::new(RusshShell::start(channel, size, sink).await?))
    }

    async fn open_sftp(&self) -> AppResult<Arc<dyn SftpClient>> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(AppError::ssh)?;
        Ok(Arc::new(RusshSftp::start(channel).await?))
    }

    async fn disconnect(&self) {
        let _ = self
            .handle
            .disconnect(Disconnect::ByApplication, "", "pt-BR")
            .await;
    }
}
