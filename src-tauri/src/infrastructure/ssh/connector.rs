use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use russh::{
    client::{self, AuthResult, KeyboardInteractiveAuthResponse},
    keys::{Algorithm, Certificate, HashAlg, PrivateKey, PrivateKeyWithHashAlg},
    ChannelMsg, Disconnect, MethodKind, MethodSet,
};
use tokio::net::TcpStream;

use super::{
    agent,
    forward::{self, RemoteForwards},
    handler::ClientHandler,
    proxy,
    sftp::RusshSftp,
    shell::RusshShell,
};
use crate::application::ports::{
    AuthPrompt, AuthPromptField, AuthPrompter, ConnectParams, Credential, ExecOutput, FileSystem,
    Forward, Hop, KnownHostsStore, SessionSink, ShellChannel, ShellOptions, SshConnection,
    SshConnector,
};
use crate::domain::{
    tunnel::{Tunnel, TunnelKind},
    AppError, AppResult,
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const EXEC_TIMEOUT: Duration = Duration::from_secs(15);
const EXEC_MAX_OUTPUT: usize = 1024 * 1024;

pub type SshHandle = client::Handle<ClientHandler>;

pub struct RusshConnector {
    known_hosts: Arc<dyn KnownHostsStore>,
    prompter: Arc<dyn AuthPrompter>,
}

impl RusshConnector {
    pub fn new(known_hosts: Arc<dyn KnownHostsStore>, prompter: Arc<dyn AuthPrompter>) -> Self {
        Self {
            known_hosts,
            prompter,
        }
    }

    /// Troca chaves e autentica um servidor do caminho, por dentro do anterior se houver.
    async fn connect_hop(
        &self,
        hop: &Hop,
        previous: Option<&SshHandle>,
        p: &ConnectParams,
        remote_forwards: RemoteForwards,
        agent_forwarding: bool,
    ) -> AppResult<SshHandle> {
        let config = Arc::new(client::Config {
            inactivity_timeout: None,
            keepalive_interval: Some(Duration::from_secs(30)),
            keepalive_max: 3,
            nodelay: true,
            ..Default::default()
        });
        let rejection = Arc::new(Mutex::new(None));
        let handler = ClientHandler {
            host: hop.hostname.clone(),
            port: hop.port,
            known_hosts: self.known_hosts.clone(),
            accept_fingerprints: p.accept_fingerprints.clone(),
            rejection: rejection.clone(),
            remote_forwards,
            agent_forwarding,
        };

        let connecting = async {
            if let Some(prev) = previous {
                let channel = prev
                    .channel_open_direct_tcpip(&hop.hostname, hop.port as u32, "127.0.0.1", 0)
                    .await?;
                return client::connect_stream(config, channel.into_stream(), handler).await;
            }
            let stream = match &p.proxy {
                Some((proxy, password)) => {
                    proxy::connect(proxy, password.as_deref(), &hop.hostname, hop.port).await?
                }
                None => TcpStream::connect((hop.hostname.as_str(), hop.port)).await?,
            };
            let _ = stream.set_nodelay(true);
            client::connect_stream(config, stream, handler).await
        };

        let mut handle = match tokio::time::timeout(CONNECT_TIMEOUT, connecting).await {
            Err(_) => {
                return Err(AppError::ssh(crate::trf!(
                    "Tempo esgotado ao conectar em {}:{}",
                    "Timed out connecting to {}:{}",
                    hop.hostname,
                    hop.port
                )))
            }
            Ok(Err(e)) => {
                // Se foi o nosso handler que recusou a chave, devolve o motivo real.
                let reason = rejection.lock().unwrap().take();
                return Err(reason.unwrap_or_else(|| {
                    AppError::ssh(format!("{}:{}: {e}", hop.hostname, hop.port))
                }));
            }
            Ok(Ok(h)) => h,
        };

        let accepted = self.authenticate(&mut handle, hop).await;
        if !matches!(accepted, Ok(true)) {
            let _ = handle
                .disconnect(Disconnect::ByApplication, "", "pt-BR")
                .await;
            accepted?;
            return Err(AppError::AuthFailed {
                host_id: hop.host_id.clone(),
                label: hop.label.clone(),
                with_password: matches!(hop.credential, Credential::Password(_)),
            });
        }
        Ok(handle)
    }

    async fn authenticate(&self, handle: &mut SshHandle, hop: &Hop) -> AppResult<bool> {
        let user = hop.username.clone();
        let mut password = None;
        let first = match &hop.credential {
            Credential::Password(pw) => {
                password = Some(pw.clone());
                handle
                    .authenticate_password(user, pw.clone())
                    .await
                    .map_err(AppError::ssh)?
            }
            Credential::KeyFile { path, passphrase } => {
                let pem = std::fs::read_to_string(path).map_err(|e| {
                    AppError::validation(crate::trf!(
                        "Não consegui ler a chave {path}: {e}",
                        "Couldn't read the key {path}: {e}"
                    ))
                })?;
                let key = decode_key(&pem, passphrase.as_deref(), hop)?;
                publickey(handle, user, key, None).await?
            }
            Credential::KeyData {
                pem,
                passphrase,
                certificate,
            } => {
                let key = decode_key(pem, passphrase.as_deref(), hop)?;
                let certificate = certificate
                    .as_deref()
                    .map(Certificate::from_openssh)
                    .transpose()
                    .map_err(|e| {
                        AppError::validation(crate::trf!(
                            "Certificado inválido: {e}",
                            "Invalid certificate: {e}"
                        ))
                    })?;
                publickey(handle, user, key, certificate).await?
            }
            Credential::Agent => agent::authenticate(handle, &user).await?,
            Credential::Interactive => AuthResult::Failure {
                remaining_methods: MethodSet::from(
                    &[MethodKind::KeyboardInteractive, MethodKind::Password][..],
                ),
                partial_success: true,
            },
        };

        let (remaining, partial) = match first {
            AuthResult::Success => return Ok(true),
            AuthResult::Failure {
                remaining_methods,
                partial_success,
            } => (remaining_methods, partial_success),
        };
        // Segundo fator, ou servidor que só aceita senha pelo modo interativo.
        // Uma senha simplesmente errada não passa daqui: gastaria outra tentativa à toa.
        let password_unsupported = password.is_some() && !remaining.contains(&MethodKind::Password);
        if !partial && !password_unsupported {
            return Ok(false);
        }
        let mut can_password = remaining.contains(&MethodKind::Password);
        if remaining.contains(&MethodKind::KeyboardInteractive) {
            // Se a senha já foi aceita, a próxima pergunta é outra coisa.
            let answer = password.filter(|_| !partial);
            match self.interactive(handle, hop, answer).await? {
                Interactive::Accepted => return Ok(true),
                Interactive::Refused => return Ok(false),
                Interactive::Unsupported(methods) => {
                    can_password &= methods.contains(&MethodKind::Password)
                }
            }
        }
        if can_password {
            let answers = self
                .ask(
                    hop,
                    String::new(),
                    String::new(),
                    vec![(crate::i18n::tr("Senha", "Password").into(), false)],
                )
                .await?;
            let pw = answers.into_iter().next().unwrap_or_default();
            let r = handle
                .authenticate_password(hop.username.clone(), pw)
                .await
                .map_err(AppError::ssh)?;
            return Ok(r.success());
        }
        Ok(false)
    }

    async fn interactive(
        &self,
        handle: &mut SshHandle,
        hop: &Hop,
        mut password: Option<String>,
    ) -> AppResult<Interactive> {
        let mut asked = false;
        let mut response = handle
            .authenticate_keyboard_interactive_start(hop.username.clone(), None)
            .await
            .map_err(AppError::ssh)?;
        loop {
            let (name, instructions, prompts) = match response {
                KeyboardInteractiveAuthResponse::Success => return Ok(Interactive::Accepted),
                KeyboardInteractiveAuthResponse::Failure {
                    remaining_methods, ..
                } => {
                    return Ok(if asked {
                        Interactive::Refused
                    } else {
                        Interactive::Unsupported(remaining_methods)
                    })
                }
                KeyboardInteractiveAuthResponse::InfoRequest {
                    name,
                    instructions,
                    prompts,
                } => (name, instructions, prompts),
            };
            asked = true;
            let answers = if prompts.is_empty() {
                Vec::new()
            } else if prompts.len() == 1 && !prompts[0].echo && password.is_some() {
                // A senha já digitada responde à primeira pergunta secreta.
                vec![password.take().unwrap_or_default()]
            } else {
                let fields = prompts.into_iter().map(|p| (p.prompt, p.echo)).collect();
                self.ask(hop, name, instructions, fields).await?
            };
            response = handle
                .authenticate_keyboard_interactive_respond(answers)
                .await
                .map_err(AppError::ssh)?;
        }
    }

    async fn ask(
        &self,
        hop: &Hop,
        title: String,
        instructions: String,
        fields: Vec<(String, bool)>,
    ) -> AppResult<Vec<String>> {
        let total = fields.len();
        let mut answers = self
            .prompter
            .ask(AuthPrompt {
                host: format!("{}@{}", hop.username, hop.hostname),
                title,
                instructions,
                fields: fields
                    .into_iter()
                    .map(|(label, echo)| AuthPromptField { label, echo })
                    .collect(),
            })
            .await
            .ok_or(AppError::Cancelled)?;
        answers.resize(total, String::new());
        Ok(answers)
    }
}

enum Interactive {
    Accepted,
    Refused,
    Unsupported(MethodSet),
}

fn decode_key(pem: &str, passphrase: Option<&str>, hop: &Hop) -> AppResult<PrivateKey> {
    russh::keys::decode_secret_key(pem, passphrase).map_err(|e| match e {
        // Sem passphrase, ou com a errada: em ambos os casos é preciso perguntar.
        russh::keys::Error::KeyIsEncrypted => AppError::SecretRequired {
            host_id: hop.host_id.clone(),
            label: hop.label.clone(),
            passphrase: true,
        },
        _ if passphrase.is_some() => AppError::SecretRequired {
            host_id: hop.host_id.clone(),
            label: hop.label.clone(),
            passphrase: true,
        },
        other => AppError::validation(crate::trf!(
            "Chave inválida: {other}",
            "Invalid key: {other}"
        )),
    })
}

/// O hash só importa para RSA.
pub async fn rsa_hash(handle: &SshHandle, algorithm: &Algorithm) -> AppResult<Option<HashAlg>> {
    if !matches!(algorithm, Algorithm::Rsa { .. }) {
        return Ok(None);
    }
    Ok(handle
        .best_supported_rsa_hash()
        .await
        .map_err(AppError::ssh)?
        .flatten())
}

async fn publickey(
    handle: &mut SshHandle,
    user: String,
    key: PrivateKey,
    certificate: Option<Certificate>,
) -> AppResult<AuthResult> {
    let hash = rsa_hash(handle, &key.algorithm()).await?;
    let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
    match certificate {
        Some(cert) => handle.authenticate_openssh_cert(user, key, cert).await,
        None => handle.authenticate_publickey(user, key).await,
    }
    .map_err(AppError::ssh)
}

#[async_trait]
impl SshConnector for RusshConnector {
    async fn connect(&self, p: ConnectParams) -> AppResult<Arc<dyn SshConnection>> {
        let remote_forwards = RemoteForwards::default();
        let mut route: VecDeque<SshHandle> = VecDeque::new();
        for (i, hop) in p.hops.iter().enumerate() {
            let is_target = i + 1 == p.hops.len();
            // Só o destino ganha acesso ao agente; os saltos apenas repassam bytes.
            let next = self
                .connect_hop(
                    hop,
                    route.front(),
                    &p,
                    remote_forwards.clone(),
                    is_target && p.agent_forwarding,
                )
                .await?;
            route.push_front(next);
        }
        let handle = route.pop_front().ok_or_else(|| {
            AppError::ssh(crate::i18n::tr(
                "caminho de conexão vazio",
                "empty connection path",
            ))
        })?;
        Ok(Arc::new(RusshConnection {
            handle: Arc::new(handle),
            route,
            remote_forwards,
        }))
    }
}

/// Conexão autenticada. Terminal, SFTP e túneis abrem canais nela.
pub struct RusshConnection {
    handle: Arc<SshHandle>,
    /// Saltos atravessados, do mais próximo do destino ao primeiro. Precisam ficar vivos.
    route: VecDeque<SshHandle>,
    remote_forwards: RemoteForwards,
}

#[async_trait]
impl SshConnection for RusshConnection {
    async fn open_shell(
        &self,
        options: ShellOptions,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(AppError::ssh)?;
        Ok(Arc::new(RusshShell::start(channel, options, sink).await?))
    }

    async fn open_sftp(&self) -> AppResult<Arc<dyn FileSystem>> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(AppError::ssh)?;
        Ok(Arc::new(RusshSftp::start(channel).await?))
    }

    async fn exec(&self, command: &str) -> AppResult<ExecOutput> {
        let run = async {
            let mut channel = self.handle.channel_open_session().await?;
            channel.exec(true, command).await?;
            let (mut stdout, mut stderr, mut status) = (Vec::new(), Vec::new(), None);
            while let Some(msg) = channel.wait().await {
                match msg {
                    ChannelMsg::Data { data } => stdout.extend_from_slice(&data),
                    ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status } => status = Some(exit_status),
                    _ => {}
                }
                if stdout.len() + stderr.len() > EXEC_MAX_OUTPUT {
                    break;
                }
            }
            Ok::<_, russh::Error>(ExecOutput {
                stdout: String::from_utf8_lossy(&stdout).into_owned(),
                stderr: String::from_utf8_lossy(&stderr).into_owned(),
                status,
            })
        };
        tokio::time::timeout(EXEC_TIMEOUT, run)
            .await
            .map_err(|_| {
                AppError::ssh(crate::i18n::tr(
                    "O comando demorou demais",
                    "The command took too long",
                ))
            })?
            .map_err(AppError::ssh)
    }

    async fn forward(&self, t: &Tunnel) -> AppResult<Box<dyn Forward>> {
        Ok(match t.kind {
            TunnelKind::Local => Box::new(
                forward::local(
                    self.handle.clone(),
                    &t.bind_address,
                    t.bind_port,
                    Some((t.target_host.clone(), t.target_port)),
                )
                .await?,
            ),
            TunnelKind::Dynamic => Box::new(
                forward::local(self.handle.clone(), &t.bind_address, t.bind_port, None).await?,
            ),
            TunnelKind::Remote => Box::new(
                forward::remote(
                    &self.handle,
                    &self.remote_forwards,
                    &t.bind_address,
                    t.bind_port,
                    (t.target_host.clone(), t.target_port),
                )
                .await?,
            ),
        })
    }

    fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    async fn disconnect(&self) {
        for handle in std::iter::once(&*self.handle).chain(&self.route) {
            let _ = handle
                .disconnect(Disconnect::ByApplication, "", "pt-BR")
                .await;
        }
    }
}
