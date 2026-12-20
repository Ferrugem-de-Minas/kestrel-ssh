use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

use serde::Deserialize;
use tokio::{runtime::Handle, sync::Mutex as AsyncMutex};

use super::{
    connection_service::{expand_home, ConnectAnswers, Connected},
    log_service::NewLog,
    ports::{
        ExecOutput, FileSystem, SessionSink, ShellChannel, ShellOptions, SshConnection,
        TerminalLauncher,
    },
    ConnectionService, HostService, LogService, SnippetService,
};
use crate::domain::{
    host::{AuthMethod, Host, HostDraft, HostId, HostOptions, Protocol},
    session::{PtySize, SessionEnded, SessionId},
    AppError, AppResult,
};

/// Com o que a sessão fala.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SessionTarget {
    Host {
        host_id: HostId,
    },
    /// `usuario@servidor` digitado na busca, sem salvar.
    Quick {
        username: String,
        hostname: String,
        port: u16,
    },
    Local,
    Serial {
        path: String,
        baud_rate: u32,
    },
}

/// Pedido de abertura de sessão vindo da interface.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSessionRequest {
    pub target: SessionTarget,
    pub size: PtySize,
    #[serde(default)]
    pub answers: ConnectAnswers,
    /// `false` abre só a conexão, para usar o SFTP sem terminal.
    pub shell: bool,
    /// Comando a executar assim que o terminal abrir.
    #[serde(default)]
    pub command: Option<String>,
    /// Gravar a saída do terminal no histórico.
    #[serde(default)]
    pub record: bool,
}

/// Resultado da abertura: a sessão e, se for o caso, um aviso que não impede o uso.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSession {
    pub session_id: SessionId,
    pub warning: Option<String>,
}

struct LiveSession {
    host: Option<Host>,
    connection: Option<Arc<dyn SshConnection>>,
    shell: Option<Arc<dyn ShellChannel>>,
    sftp: AsyncMutex<Option<Arc<dyn FileSystem>>>,
}

type SessionMap = Arc<Mutex<HashMap<SessionId, Arc<LiveSession>>>>;

/// Sistema de arquivos e a identidade da máquina onde ele está.
pub struct Endpoint {
    pub fs: Arc<dyn FileSystem>,
    pub machine: String,
}

/// Orquestra as sessões abertas: terminais de qualquer tipo e arquivos.
pub struct SessionService {
    hosts: Arc<HostService>,
    connections: Arc<ConnectionService>,
    snippets: Arc<SnippetService>,
    logs: Arc<LogService>,
    launcher: Arc<dyn TerminalLauncher>,
    local_fs: Arc<dyn FileSystem>,
    sessions: SessionMap,
}

impl SessionService {
    pub fn new(
        hosts: Arc<HostService>,
        connections: Arc<ConnectionService>,
        snippets: Arc<SnippetService>,
        logs: Arc<LogService>,
        launcher: Arc<dyn TerminalLauncher>,
        local_fs: Arc<dyn FileSystem>,
    ) -> Self {
        Self {
            hosts,
            connections,
            snippets,
            logs,
            launcher,
            local_fs,
            sessions: Arc::default(),
        }
    }

    pub async fn open(
        &self,
        req: OpenSessionRequest,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<OpenedSession> {
        let host = match &req.target {
            SessionTarget::Host { host_id } => Some(self.hosts.resolved(host_id)?),
            SessionTarget::Quick {
                username,
                hostname,
                port,
            } => Some(quick_host(username, hostname, *port)?),
            SessionTarget::Local | SessionTarget::Serial { .. } => None,
        };

        let id = SessionId::new();
        let log = describe(&id, &req.target, host.as_ref());
        let opened = self.open_inner(&id, &req, host.clone(), sink).await;

        // O histórico não pode atrapalhar a conexão: falhas dele são ignoradas.
        if req.shell {
            match &opened {
                Ok(_) => {
                    let _ = self.logs.started(log, req.record);
                    // A sessão pode ter acabado antes de o registro existir.
                    if self.session(&id).is_err() {
                        let _ = self.logs.ended(&id.0);
                    }
                }
                // Estes erros são perguntas ao usuário, e não falhas.
                Err(
                    AppError::SecretRequired { .. }
                    | AppError::HostKeyUnknown { .. }
                    | AppError::Cancelled,
                ) => {}
                Err(e) => {
                    let _ = self.logs.failed(log, e);
                }
            }
        }
        let warning = opened?;
        if let SessionTarget::Host { host_id } = &req.target {
            let _ = self.hosts.touch(host_id, None);
        }
        Ok(OpenedSession {
            session_id: id,
            warning,
        })
    }

    async fn open_inner(
        &self,
        id: &SessionId,
        req: &OpenSessionRequest,
        host: Option<Host>,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Option<String>> {
        let size = req.size.clamped();
        let protocol = host.as_ref().map(|h| h.options.protocol);
        let sink = if req.record && req.shell {
            self.logs.record(&id.0, sink)?
        } else {
            sink
        };
        let ended = Arc::new(AtomicBool::new(false));
        let sink: Arc<dyn SessionSink> = Arc::new(TrackingSink {
            inner: sink,
            id: id.clone(),
            sessions: self.sessions.clone(),
            logs: self.logs.clone(),
            ended: ended.clone(),
            runtime: Handle::current(),
        });

        let mut connection = None;
        let mut warning = None;
        let shell = match (&req.target, &host, protocol) {
            (SessionTarget::Serial { path, baud_rate }, ..) => {
                Some(self.launcher.serial(path, *baud_rate, sink).await?)
            }
            (SessionTarget::Local, ..) | (_, None, _) => {
                Some(self.launcher.local(Vec::new(), size, sink).await?)
            }
            // Sem terminal (SFTP), um host "mosh" usa a conexão SSH comum.
            (_, Some(h), Some(Protocol::Mosh)) if req.shell => {
                Some(self.launcher.local(mosh_command(h)?, size, sink).await?)
            }
            (_, Some(h), Some(Protocol::Telnet)) => {
                if !req.shell {
                    return Err(AppError::validation(crate::i18n::tr(
                        "Telnet não tem transferência de arquivos",
                        "Telnet has no file transfer",
                    )));
                }
                Some(
                    self.launcher
                        .telnet(&h.hostname, h.port, size, sink)
                        .await?,
                )
            }
            (_, Some(h), _) => {
                let connected: Connected = self.connections.connect(h, &req.answers).await?;
                warning = connected.warning;
                let conn = connected.connection;
                let shell = if req.shell {
                    let options = ShellOptions {
                        size,
                        env: h.options.env.clone(),
                        agent_forwarding: h.options.agent_forwarding,
                    };
                    match conn.open_shell(options, sink).await {
                        Ok(s) => Some(s),
                        Err(e) => {
                            conn.disconnect().await;
                            return Err(e);
                        }
                    }
                } else {
                    None
                };
                connection = Some(conn);
                shell
            }
        };

        let startup = match &req.command {
            Some(c) => Some(c.clone()),
            None => self.startup_command(host.as_ref()),
        };

        let session = Arc::new(LiveSession {
            host,
            connection,
            shell: shell.clone(),
            sftp: AsyncMutex::new(None),
        });
        self.sessions.lock().unwrap().insert(id.clone(), session);
        // Se o terminal acabou antes do `insert`, o TrackingSink não achou o que remover.
        if ended.load(Ordering::SeqCst) {
            self.close(id).await?;
        } else if let (Some(shell), Some(cmd)) = (shell, startup) {
            shell
                .write(format!("{}\r", cmd.trim_end()).into_bytes())
                .await?;
        }
        Ok(warning)
    }

    fn startup_command(&self, host: Option<&Host>) -> Option<String> {
        let id = host?.options.startup_snippet_id.as_ref()?;
        let all = self.snippets.list().ok()?;
        all.into_iter().find(|s| &s.id == id).map(|s| s.command)
    }

    pub async fn write(&self, id: &SessionId, data: Vec<u8>) -> AppResult<()> {
        match &self.session(id)?.shell {
            Some(s) => s.write(data).await,
            None => Ok(()),
        }
    }

    /// Digita a senha guardada do host (para o `sudo`) sem que ela passe pela interface.
    pub async fn write_saved_password(&self, id: &SessionId) -> AppResult<bool> {
        let session = self.session(id)?;
        let (Some(host), Some(shell)) = (&session.host, &session.shell) else {
            return Ok(false);
        };
        let Some(password) = self.connections.saved_password(host)? else {
            return Ok(false);
        };
        shell.write(format!("{password}\r").into_bytes()).await?;
        Ok(true)
    }

    pub async fn resize(&self, id: &SessionId, size: PtySize) -> AppResult<()> {
        match &self.session(id)?.shell {
            Some(s) => s.resize(size.clamped()).await,
            None => Ok(()),
        }
    }

    pub async fn close(&self, id: &SessionId) -> AppResult<()> {
        let removed = self.sessions.lock().unwrap().remove(id);
        if let Some(s) = removed {
            let _ = self.logs.ended(&id.0);
            if let Some(shell) = &s.shell {
                let _ = shell.close().await;
            }
            if let Some(c) = &s.connection {
                c.disconnect().await;
            }
        }
        Ok(())
    }

    /// Descobre o sistema do servidor e o guarda no host.
    pub async fn detect_os(&self, id: &SessionId) -> AppResult<Option<String>> {
        let session = self.session(id)?;
        let (Some(conn), Some(host)) = (&session.connection, &session.host) else {
            return Ok(None);
        };
        let out = conn
            .exec("cat /etc/os-release 2>/dev/null || uname -s")
            .await?;
        let os = parse_os(&out.stdout);
        if os.is_some() && os != host.os {
            let _ = self.hosts.touch(&host.id, os.clone());
        }
        Ok(os)
    }

    /// Roda um comando na conexão da sessão, fora do terminal, e devolve a saída.
    pub async fn exec(
        &self,
        id: &SessionId,
        command: &str,
        limit: std::time::Duration,
    ) -> AppResult<ExecOutput> {
        let Some(conn) = self.session(id)?.connection.clone() else {
            return Err(AppError::validation(crate::i18n::tr(
                "Esta sessão não é SSH",
                "This session is not SSH",
            )));
        };
        conn.exec_for(command, limit).await
    }

    /// Últimos comandos do histórico do shell remoto, para o autocompletar.
    pub async fn shell_history(&self, id: &SessionId) -> AppResult<Vec<String>> {
        let session = self.session(id)?;
        let Some(conn) = &session.connection else {
            return Ok(Vec::new());
        };
        let out = conn
            .exec("tail -n 400 ~/.bash_history ~/.zsh_history 2>/dev/null")
            .await?;
        Ok(parse_history(&out.stdout))
    }

    /// `None` é este computador.
    pub async fn endpoint(&self, id: Option<&SessionId>) -> AppResult<Endpoint> {
        let Some(id) = id else {
            return Ok(Endpoint {
                fs: self.local_fs.clone(),
                machine: "local".into(),
            });
        };
        let session = self.session(id)?;
        let machine = match &session.host {
            Some(h) => format!("{}:{}", h.hostname, h.port),
            None => id.0.clone(),
        };
        let mut guard = session.sftp.lock().await;
        if let Some(fs) = guard.as_ref() {
            return Ok(Endpoint {
                fs: fs.clone(),
                machine,
            });
        }
        let fs = match &session.connection {
            Some(c) => c.open_sftp().await?,
            // Num terminal local, os arquivos são os deste computador.
            None if session.host.is_none() => self.local_fs.clone(),
            None => {
                return Err(AppError::validation(crate::i18n::tr(
                    "Esta sessão não tem transferência de arquivos",
                    "This session has no file transfer",
                )))
            }
        };
        *guard = Some(fs.clone());
        Ok(Endpoint { fs, machine })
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
    logs: Arc<LogService>,
    ended: Arc<AtomicBool>,
    /// O terminal local avisa de uma thread comum, fora do Tokio.
    runtime: Handle,
}

impl SessionSink for TrackingSink {
    fn on_data(&self, bytes: &[u8]) {
        self.inner.on_data(bytes);
    }

    fn on_end(&self, ended: SessionEnded) {
        self.ended.store(true, Ordering::SeqCst);
        let removed = self.sessions.lock().unwrap().remove(&self.id);
        if let Some(conn) = removed.and_then(|s| s.connection.clone()) {
            self.runtime.spawn(async move { conn.disconnect().await });
        }
        let _ = self.logs.ended(&self.id.0);
        self.inner.on_end(ended);
    }
}

fn quick_host(username: &str, hostname: &str, port: u16) -> AppResult<Host> {
    let d = HostDraft {
        label: String::new(),
        hostname: hostname.into(),
        port,
        username: username.into(),
        auth: AuthMethod::Interactive,
        group: None,
        options: HostOptions::default(),
    }
    .validated()?;
    Ok(Host {
        id: HostId(format!("quick:{}@{}:{}", d.username, d.hostname, d.port)),
        label: d.label,
        hostname: d.hostname,
        port: d.port,
        username: d.username,
        auth: d.auth,
        group: None,
        has_saved_secret: false,
        created_at: 0,
        updated_at: 0,
        last_connected_at: None,
        os: None,
        options: d.options,
    })
}

/// O mosh faz o login com o `ssh` do sistema, que pergunta o que precisar no próprio terminal.
fn mosh_command(h: &Host) -> AppResult<Vec<String>> {
    if h.username.is_empty() {
        return Err(AppError::validation(crate::i18n::tr(
            "Informe o usuário para conectar por mosh",
            "Enter the username to connect with mosh",
        )));
    }
    let mut ssh = format!("ssh -p {}", h.port);
    if let AuthMethod::PrivateKey { key_path } = &h.auth {
        ssh.push_str(&format!(" -i {}", shell_quote(&expand_home(key_path))));
    }
    Ok(vec![
        "mosh".into(),
        format!("--ssh={ssh}"),
        "--".into(),
        format!("{}@{}", h.username, h.hostname),
    ])
}

/// Protege um texto para o shell POSIX.
pub fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn describe(id: &SessionId, target: &SessionTarget, host: Option<&Host>) -> NewLog {
    let (title, address, protocol) = match (target, host) {
        (SessionTarget::Serial { path, baud_rate }, _) => {
            (path.clone(), format!("{path} · {baud_rate}"), "serial")
        }
        (_, Some(h)) => (
            h.label.clone(),
            match h.username.as_str() {
                "" => format!("{}:{}", h.hostname, h.port),
                u => format!("{u}@{}:{}", h.hostname, h.port),
            },
            match h.options.protocol {
                Protocol::Ssh => "ssh",
                Protocol::Mosh => "mosh",
                Protocol::Telnet => "telnet",
            },
        ),
        (_, None) => (
            crate::i18n::tr("Terminal local", "Local terminal").into(),
            crate::i18n::tr("Este computador", "This computer").into(),
            "local",
        ),
    };
    NewLog {
        id: id.0.clone(),
        host_id: match target {
            SessionTarget::Host { host_id } => Some(host_id.0.clone()),
            _ => None,
        },
        title,
        address,
        protocol: protocol.into(),
    }
}

/// Lê o `ID=` do os-release, ou a saída do `uname -s`.
fn parse_os(out: &str) -> Option<String> {
    let id = out
        .lines()
        .find_map(|l| l.strip_prefix("ID="))
        .or_else(|| out.lines().next().filter(|l| !l.contains('=')))?;
    let id: String = id
        .trim()
        .trim_matches('"')
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    (!id.is_empty()).then_some(id)
}

/// Junta bash e zsh, do mais recente para o mais antigo e sem repetir.
fn parse_history(out: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    out.lines()
        .rev()
        .filter(|l| !l.starts_with("==> ") && !l.starts_with('#'))
        // zsh estendido: `: 1700000000:0;comando`
        .map(
            |l| match l.strip_prefix(": ").and_then(|r| r.split_once(';')) {
                Some((_, cmd)) => cmd,
                None => l,
            },
        )
        .map(str::trim)
        .filter(|l| l.len() > 2 && l.len() < 400)
        .filter(|l| seen.insert(l.to_string()))
        .map(String::from)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reconhece_o_sistema() {
        assert_eq!(
            parse_os("NAME=\"Ubuntu\"\nVERSION_ID=\"24\"\nID=ubuntu\n").as_deref(),
            Some("ubuntu")
        );
        assert_eq!(parse_os("ID=\"rhel\"").as_deref(), Some("rhel"));
        assert_eq!(parse_os("Darwin\n").as_deref(), Some("darwin"));
        assert_eq!(parse_os(""), None);
    }

    #[test]
    fn le_historico_de_bash_e_zsh() {
        let out = "==> /root/.bash_history <==\nls -la\n#170\ngit status\nls -la\n\n==> z <==\n: 1:0;make up\n";
        assert_eq!(parse_history(out), ["make up", "ls -la", "git status"]);
    }

    #[test]
    fn protege_aspas() {
        assert_eq!(shell_quote("a'b"), r"'a'\''b'");
    }
}
