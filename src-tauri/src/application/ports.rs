//! Contratos que a camada de aplicação espera da infraestrutura.
//! Trocar JSON por SQLite, ou russh por outra lib, é só implementar estes traits.

use async_trait::async_trait;
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncWrite};

use crate::domain::{
    host::{EnvVar, Proxy},
    keychain::{KeyKind, KeyMaterial},
    known_host::{HostKey, KnownHost},
    session::{PtySize, SessionEnded},
    sftp::RemoteEntry,
    team::TeamLocation,
    tunnel::Tunnel,
    AppResult, Entity,
};

/// Coleção de entidades. `T` é um host, um snippet, um túnel…
pub trait Repository<T: Entity>: Send + Sync {
    fn list(&self) -> AppResult<Vec<T>>;
    fn upsert(&self, item: T) -> AppResult<()>;
    fn delete(&self, id: &str) -> AppResult<()>;

    fn get(&self, id: &str) -> AppResult<Option<T>> {
        Ok(self.list()?.into_iter().find(|x| x.id() == id))
    }
}

/// Cofre de segredos (keychain do macOS, Credential Manager do Windows,
/// Secret Service no Linux). As chaves são `host:<id>`, `key:<id>`…
pub trait SecretStore: Send + Sync {
    fn get(&self, key: &str) -> AppResult<Option<String>>;
    fn set(&self, key: &str, secret: &str) -> AppResult<()>;
    fn delete(&self, key: &str) -> AppResult<()>;
}

/// Nomes dos segredos no cofre.
pub mod secret_key {
    pub fn host(id: &str) -> String {
        format!("host:{id}")
    }
    pub fn proxy(host_id: &str) -> String {
        format!("proxy:{host_id}")
    }
    pub fn private_key(id: &str) -> String {
        format!("key:{id}")
    }
    pub fn passphrase(key_id: &str) -> String {
        format!("keypass:{key_id}")
    }
    pub fn identity(id: &str) -> String {
        format!("identity:{id}")
    }
    pub fn team(id: &str) -> String {
        format!("team:{id}")
    }
}

pub trait KnownHostsStore: Send + Sync {
    fn list(&self) -> AppResult<Vec<KnownHost>>;
    fn add(&self, pattern: &str, key: &HostKey) -> AppResult<()>;
    fn remove(&self, pattern: &str, fingerprint: &str) -> AppResult<()>;
    /// Copia as entradas legíveis de um texto no formato OpenSSH. Devolve quantas entraram.
    fn import(&self, text: &str) -> AppResult<usize>;
}

/// Gera e interpreta chaves SSH.
pub trait KeyTool: Send + Sync {
    fn generate(
        &self,
        kind: KeyKind,
        comment: &str,
        passphrase: Option<&str>,
    ) -> AppResult<KeyMaterial>;
    fn parse(&self, pem: &str, passphrase: Option<&str>) -> AppResult<KeyMaterial>;
    fn check_certificate(&self, certificate: &str, public_key: &str) -> AppResult<()>;
}

/// Para onde vão os bytes que chegam do servidor.
/// A camada de comandos implementa isto com um `tauri::ipc::Channel`.
pub trait SessionSink: Send + Sync {
    fn on_data(&self, bytes: &[u8]);
    fn on_end(&self, ended: SessionEnded);
}

/// Pergunta feita pelo servidor durante a autenticação.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthPrompt {
    pub host: String,
    pub title: String,
    pub instructions: String,
    pub fields: Vec<AuthPromptField>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct AuthPromptField {
    pub label: String,
    pub echo: bool,
}

#[async_trait]
pub trait AuthPrompter: Send + Sync {
    /// `None` quando o usuário cancela.
    async fn ask(&self, prompt: AuthPrompt) -> Option<Vec<String>>;
}

/// Um servidor do caminho: os saltos e, por último, o destino.
#[derive(Debug, Clone)]
pub struct Hop {
    pub host_id: String,
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub credential: Credential,
}

/// O que é preciso para abrir uma conexão.
#[derive(Debug, Clone)]
pub struct ConnectParams {
    pub hops: Vec<Hop>,
    pub proxy: Option<(Proxy, Option<String>)>,
    /// Impressões digitais que o usuário acabou de aprovar (TOFU).
    /// Só são gravadas no known_hosts se forem exatamente a chave apresentada.
    pub accept_fingerprints: Vec<String>,
    /// Deixa o destino usar o ssh-agent deste computador.
    pub agent_forwarding: bool,
}

#[derive(Clone)]
pub enum Credential {
    Password(String),
    KeyFile {
        path: String,
        passphrase: Option<String>,
    },
    KeyData {
        pem: String,
        passphrase: Option<String>,
        certificate: Option<String>,
    },
    Agent,
    Interactive,
}

/// Nunca mostra o segredo, nem em log de depuração.
impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Credential::Password(_) => "Password(…)",
            Credential::KeyFile { .. } => "KeyFile(…)",
            Credential::KeyData { .. } => "KeyData(…)",
            Credential::Agent => "Agent",
            Credential::Interactive => "Interactive",
        })
    }
}

#[async_trait]
pub trait SshConnector: Send + Sync {
    async fn connect(&self, params: ConnectParams) -> AppResult<Arc<dyn SshConnection>>;
}

#[derive(Debug, Clone)]
pub struct ShellOptions {
    pub size: PtySize,
    pub env: Vec<EnvVar>,
    pub agent_forwarding: bool,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ExecOutput {
    pub stdout: String,
    pub stderr: String,
    pub status: Option<u32>,
}

/// Uma conexão SSH autenticada. Pode abrir vários canais.
#[async_trait]
pub trait SshConnection: Send + Sync {
    async fn open_shell(
        &self,
        options: ShellOptions,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>>;
    async fn open_sftp(&self) -> AppResult<Arc<dyn FileSystem>>;
    /// Roda um comando sem terminal e devolve a saída.
    async fn exec(&self, command: &str) -> AppResult<ExecOutput> {
        self.exec_for(command, std::time::Duration::from_secs(15))
            .await
    }
    /// Como `exec`, com o prazo escolhido por quem chama.
    async fn exec_for(&self, command: &str, limit: std::time::Duration) -> AppResult<ExecOutput>;
    /// Começa a encaminhar portas; para quando o `Forward` é descartado.
    async fn forward(&self, tunnel: &Tunnel) -> AppResult<Box<dyn Forward>>;
    fn is_closed(&self) -> bool;
    async fn disconnect(&self);
}

pub trait Forward: Send + Sync {
    /// Conexões passando pelo túnel agora.
    fn connections(&self) -> usize;
}

/// Terminal interativo de qualquer origem: SSH, local, Telnet ou serial.
#[async_trait]
pub trait ShellChannel: Send + Sync {
    async fn write(&self, data: Vec<u8>) -> AppResult<()>;
    async fn resize(&self, size: PtySize) -> AppResult<()>;
    async fn close(&self) -> AppResult<()>;
}

/// Terminais que não passam pelo cliente SSH.
#[async_trait]
pub trait TerminalLauncher: Send + Sync {
    /// `command` vazio abre o shell padrão do usuário.
    async fn local(
        &self,
        command: Vec<String>,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>>;
    async fn telnet(
        &self,
        host: &str,
        port: u16,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>>;
    async fn serial(
        &self,
        path: &str,
        baud_rate: u32,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>>;
    fn serial_ports(&self) -> AppResult<Vec<String>>;
}

pub type Reader = Box<dyn AsyncRead + Send + Unpin>;
pub type Writer = Box<dyn AsyncWrite + Send + Unpin>;

/// Sistema de arquivos, remoto (SFTP) ou deste computador.
/// Os caminhos usam sempre `/`.
#[async_trait]
pub trait FileSystem: Send + Sync {
    async fn home_dir(&self) -> AppResult<String>;
    /// Links simbólicos aparecem com `is_symlink` e o `is_dir` do destino.
    async fn list_dir(&self, path: &str) -> AppResult<Vec<RemoteEntry>>;
    async fn stat(&self, path: &str) -> AppResult<RemoteEntry>;
    async fn mkdir(&self, path: &str) -> AppResult<()>;
    async fn rename(&self, from: &str, to: &str) -> AppResult<()>;
    async fn remove_file(&self, path: &str) -> AppResult<()>;
    async fn remove_dir(&self, path: &str) -> AppResult<()>;
    async fn set_mode(&self, path: &str, mode: u32) -> AppResult<()>;
    async fn open_read(&self, path: &str) -> AppResult<Reader>;
    async fn open_write(&self, path: &str) -> AppResult<Writer>;
}

/// Onde ficam as gravações da saída dos terminais.
pub trait RecordingStore: Send + Sync {
    fn create(&self, id: &str) -> AppResult<Box<dyn std::io::Write + Send>>;
    fn read(&self, id: &str) -> AppResult<Vec<u8>>;
    fn delete(&self, id: &str) -> AppResult<()>;
}

/// Cifra o backup com uma senha escolhida pelo usuário, e o cofre de equipe com uma chave.
pub trait VaultCipher: Send + Sync {
    fn seal(&self, password: &str, plain: &[u8]) -> AppResult<String>;
    fn open(&self, password: &str, sealed: &str) -> AppResult<Vec<u8>>;

    fn new_key(&self) -> [u8; 32];
    /// `name` fica preso ao conteúdo: um arquivo trocado de nome não abre.
    fn seal_with(&self, key: &[u8; 32], name: &str, plain: &[u8]) -> AppResult<String>;
    /// `None` quando a chave não é esta ou o arquivo foi alterado.
    fn open_with(&self, key: &[u8; 32], name: &str, sealed: &str) -> Option<Vec<u8>>;
    /// Resumo que só quem tem a chave sabe calcular.
    fn digest(&self, key: &[u8; 32], data: &[u8]) -> String;
}

/// Arquivos de um cofre de equipe: caminho relativo e conteúdo.
pub type TeamFiles = std::collections::BTreeMap<String, String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pushed {
    Done,
    /// Alguém gravou no meio: leia de novo e refaça.
    Raced,
}

/// Leva e traz os arquivos de um cofre de equipe, já cifrados.
pub trait TeamStore: Send + Sync {
    /// O que há lá agora.
    fn pull(&self, team_id: &str, location: &TeamLocation) -> AppResult<TeamFiles>;
    /// Grava os arquivos de `changes`, se nada mudou desde o `pull` que devolveu `seen`.
    fn push(
        &self,
        team_id: &str,
        location: &TeamLocation,
        seen: &TeamFiles,
        changes: &TeamFiles,
    ) -> AppResult<Pushed>;
    /// Apaga a cópia de trabalho deste computador, e nada além dela.
    fn forget(&self, team_id: &str) -> AppResult<()>;
}
