//! Contratos que a camada de aplicação espera da infraestrutura.
//! Trocar JSON por SQLite, ou russh por outra lib, é só implementar estes traits.

use async_trait::async_trait;
use std::sync::Arc;

use crate::domain::{
    host::{Host, HostId},
    known_host::{HostKey, KnownHost},
    session::{PtySize, SessionEnded},
    sftp::RemoteEntry,
    snippet::Snippet,
    AppResult,
};

pub trait HostRepository: Send + Sync {
    fn list(&self) -> AppResult<Vec<Host>>;
    fn get(&self, id: &HostId) -> AppResult<Option<Host>>;
    fn upsert(&self, host: Host) -> AppResult<()>;
    fn delete(&self, id: &HostId) -> AppResult<()>;
}

pub trait SnippetRepository: Send + Sync {
    fn list(&self) -> AppResult<Vec<Snippet>>;
    fn upsert(&self, snippet: Snippet) -> AppResult<()>;
    fn delete(&self, id: &str) -> AppResult<()>;
}

/// Cofre de segredos (keychain do macOS, Credential Manager do Windows,
/// Secret Service no Linux).
pub trait SecretStore: Send + Sync {
    fn get(&self, host: &HostId) -> AppResult<Option<String>>;
    fn set(&self, host: &HostId, secret: &str) -> AppResult<()>;
    fn delete(&self, host: &HostId) -> AppResult<()>;
}

pub trait KnownHostsStore: Send + Sync {
    fn list(&self) -> AppResult<Vec<KnownHost>>;
    fn add(&self, pattern: &str, key: &HostKey) -> AppResult<()>;
    fn remove(&self, pattern: &str, fingerprint: &str) -> AppResult<()>;
}

/// Para onde vão os bytes que chegam do servidor.
/// A camada de comandos implementa isto com um `tauri::ipc::Channel`.
pub trait SessionSink: Send + Sync {
    fn on_data(&self, bytes: &[u8]);
    fn on_end(&self, ended: SessionEnded);
}

/// O que é preciso para abrir uma conexão.
#[derive(Debug, Clone)]
pub struct ConnectParams {
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub credential: Credential,
    /// Impressão digital que o usuário acabou de aprovar (TOFU).
    /// Só é gravada no known_hosts se for exatamente a chave apresentada.
    pub accept_fingerprint: Option<String>,
}

#[derive(Debug, Clone)]
pub enum Credential {
    Password(String),
    PrivateKey {
        path: String,
        passphrase: Option<String>,
    },
}

#[async_trait]
pub trait SshConnector: Send + Sync {
    async fn connect(&self, params: ConnectParams) -> AppResult<Arc<dyn SshConnection>>;
}

/// Uma conexão SSH autenticada. Pode abrir vários canais.
#[async_trait]
pub trait SshConnection: Send + Sync {
    async fn open_shell(
        &self,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>>;
    async fn open_sftp(&self) -> AppResult<Arc<dyn SftpClient>>;
    async fn disconnect(&self);
}

#[async_trait]
pub trait ShellChannel: Send + Sync {
    async fn write(&self, data: Vec<u8>) -> AppResult<()>;
    async fn resize(&self, size: PtySize) -> AppResult<()>;
    async fn close(&self) -> AppResult<()>;
}

#[async_trait]
pub trait SftpClient: Send + Sync {
    async fn home_dir(&self) -> AppResult<String>;
    async fn list_dir(&self, path: &str) -> AppResult<Vec<RemoteEntry>>;
    async fn download(&self, remote: &str, local: &str) -> AppResult<u64>;
    async fn upload(&self, local: &str, remote: &str) -> AppResult<u64>;
    async fn mkdir(&self, path: &str) -> AppResult<()>;
    async fn remove(&self, path: &str, is_dir: bool) -> AppResult<()>;
}
