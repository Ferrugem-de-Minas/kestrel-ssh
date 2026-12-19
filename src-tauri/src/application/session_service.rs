use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use serde::Deserialize;
use tokio::sync::Mutex as AsyncMutex;

use super::{
    ports::{
        ConnectParams, Credential, SessionSink, SftpClient, ShellChannel, SshConnection,
        SshConnector,
    },
    HostService,
};
use crate::domain::{
    host::{AuthMethod, HostId},
    session::{PtySize, SessionEnded, SessionId},
    sftp::RemoteEntry,
    AppError, AppResult,
};

/// Pedido de abertura de sessão vindo da interface.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSessionRequest {
    pub host_id: HostId,
    pub size: PtySize,
    /// Senha/passphrase digitada agora (quando não há uma salva).
    pub secret: Option<String>,
    /// Guardar o segredo digitado no keychain após conectar com sucesso.
    #[serde(default)]
    pub remember_secret: bool,
    /// Impressão digital aprovada pelo usuário no diálogo de confiança.
    pub accept_fingerprint: Option<String>,
}

/// Resultado da abertura: a sessão e, se for o caso, um aviso que não impede o uso.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSession {
    pub session_id: SessionId,
    pub warning: Option<String>,
}

struct LiveSession {
    host_id: HostId,
    connection: Arc<dyn SshConnection>,
    shell: Arc<dyn ShellChannel>,
    sftp: AsyncMutex<Option<Arc<dyn SftpClient>>>,
}

type SessionMap = Arc<Mutex<HashMap<SessionId, Arc<LiveSession>>>>;

/// Orquestra as sessões abertas: conexão, terminal e SFTP.
pub struct SessionService {
    hosts: Arc<HostService>,
    connector: Arc<dyn SshConnector>,
    sessions: SessionMap,
}

impl SessionService {
    pub fn new(hosts: Arc<HostService>, connector: Arc<dyn SshConnector>) -> Self {
        Self {
            hosts,
            connector,
            sessions: Arc::default(),
        }
    }

    pub async fn open(
        &self,
        req: OpenSessionRequest,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<OpenedSession> {
        let host = self.hosts.get(&req.host_id)?;

        let typed = req.secret.clone().filter(|s| !s.is_empty());
        let secret = match &typed {
            Some(s) => Some(s.clone()),
            None if host.has_saved_secret => self.hosts.saved_secret(&host.id)?,
            None => None,
        };

        let credential = match &host.auth {
            AuthMethod::Password => {
                Credential::Password(secret.ok_or_else(|| AppError::SecretRequired {
                    host_id: host.id.0.clone(),
                })?)
            }
            AuthMethod::PrivateKey { key_path } => Credential::PrivateKey {
                path: expand_home(key_path),
                passphrase: secret,
            },
        };

        let params = ConnectParams {
            hostname: host.hostname.clone(),
            port: host.port,
            username: host.username.clone(),
            credential,
            accept_fingerprint: req.accept_fingerprint.clone(),
        };

        let connection = self.connector.connect(params).await.map_err(|e| match e {
            // A infraestrutura não conhece o id do host; completamos aqui.
            AppError::SecretRequired { .. } => AppError::SecretRequired {
                host_id: host.id.0.clone(),
            },
            other => other,
        })?;

        // Falhar ao guardar a senha não deve derrubar uma conexão que já deu certo.
        let mut warning = None;
        if req.remember_secret {
            if let Some(s) = &typed {
                if let Err(e) = self.hosts.remember_secret(&host.id, s) {
                    warning = Some(format!("Conectado, mas a senha não foi guardada. {e}"));
                }
            }
        }

        let id = SessionId::new();
        let tracking: Arc<dyn SessionSink> = Arc::new(TrackingSink {
            inner: sink,
            id: id.clone(),
            sessions: self.sessions.clone(),
        });

        let shell = match connection.open_shell(req.size.clamped(), tracking).await {
            Ok(s) => s,
            Err(e) => {
                connection.disconnect().await;
                return Err(e);
            }
        };

        self.sessions.lock().unwrap().insert(
            id.clone(),
            Arc::new(LiveSession {
                host_id: host.id,
                connection,
                shell,
                sftp: AsyncMutex::new(None),
            }),
        );
        Ok(OpenedSession {
            session_id: id,
            warning,
        })
    }

    pub async fn write(&self, id: &SessionId, data: Vec<u8>) -> AppResult<()> {
        self.session(id)?.shell.write(data).await
    }

    pub async fn resize(&self, id: &SessionId, size: PtySize) -> AppResult<()> {
        self.session(id)?.shell.resize(size.clamped()).await
    }

    pub async fn close(&self, id: &SessionId) -> AppResult<()> {
        let removed = self.sessions.lock().unwrap().remove(id);
        if let Some(s) = removed {
            let _ = s.shell.close().await;
            s.connection.disconnect().await;
        }
        Ok(())
    }

    pub fn host_of(&self, id: &SessionId) -> AppResult<HostId> {
        Ok(self.session(id)?.host_id.clone())
    }

    // ---- SFTP, reaproveitando a mesma conexão da aba ----

    async fn sftp(&self, id: &SessionId) -> AppResult<Arc<dyn SftpClient>> {
        let session = self.session(id)?;
        let mut guard = session.sftp.lock().await;
        if let Some(c) = guard.as_ref() {
            return Ok(c.clone());
        }
        let client = session.connection.open_sftp().await?;
        *guard = Some(client.clone());
        Ok(client)
    }

    pub async fn sftp_home(&self, id: &SessionId) -> AppResult<String> {
        self.sftp(id).await?.home_dir().await
    }

    pub async fn sftp_list(&self, id: &SessionId, path: &str) -> AppResult<Vec<RemoteEntry>> {
        self.sftp(id).await?.list_dir(path).await
    }

    pub async fn sftp_download(&self, id: &SessionId, remote: &str, local: &str) -> AppResult<u64> {
        self.sftp(id).await?.download(remote, local).await
    }

    pub async fn sftp_upload(&self, id: &SessionId, local: &str, remote: &str) -> AppResult<u64> {
        self.sftp(id).await?.upload(local, remote).await
    }

    pub async fn sftp_mkdir(&self, id: &SessionId, path: &str) -> AppResult<()> {
        self.sftp(id).await?.mkdir(path).await
    }

    pub async fn sftp_remove(&self, id: &SessionId, path: &str, is_dir: bool) -> AppResult<()> {
        self.sftp(id).await?.remove(path, is_dir).await
    }

    fn session(&self, id: &SessionId) -> AppResult<Arc<LiveSession>> {
        self.sessions
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::SessionNotFound {
                session_id: id.0.clone(),
            })
    }
}

/// Repassa os eventos para a interface e limpa a sessão quando o shell termina.
struct TrackingSink {
    inner: Arc<dyn SessionSink>,
    id: SessionId,
    sessions: SessionMap,
}

impl SessionSink for TrackingSink {
    fn on_data(&self, bytes: &[u8]) {
        self.inner.on_data(bytes);
    }

    fn on_end(&self, ended: SessionEnded) {
        let removed = self.sessions.lock().unwrap().remove(&self.id);
        if let Some(s) = removed {
            tokio::spawn(async move { s.connection.disconnect().await });
        }
        self.inner.on_end(ended);
    }
}

/// Aceita `~/...` no caminho da chave.
fn expand_home(path: &str) -> String {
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
