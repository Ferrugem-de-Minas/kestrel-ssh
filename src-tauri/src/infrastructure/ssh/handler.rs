use std::sync::{Arc, Mutex};

use russh::keys::{HashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{
    client::{self, ChannelOpenHandle, Msg, Session},
    Channel,
};

use super::{
    agent,
    forward::{serve_remote, RemoteForwards},
};
use crate::application::ports::KnownHostsStore;
use crate::domain::{
    known_host::{self, HostKey, HostKeyVerdict},
    AppError,
};

/// Converte a chave do russh para o tipo do domínio.
pub fn to_host_key(key: &PublicKey) -> HostKey {
    let algorithm = key.algorithm().as_str().to_string();
    let openssh = key.to_openssh().unwrap_or_default();
    // Compara só "algoritmo base64", sem comentário.
    let openssh = openssh
        .split_whitespace()
        .take(2)
        .collect::<Vec<_>>()
        .join(" ");
    HostKey {
        algorithm,
        openssh,
        fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
    }
}

/// Handler de cliente: decide se confia na chave do servidor.
/// Se recusar, deixa o motivo em `rejection` para virar um erro legível.
pub struct ClientHandler {
    pub host: String,
    pub port: u16,
    pub known_hosts: Arc<dyn KnownHostsStore>,
    pub accept_fingerprints: Vec<String>,
    pub rejection: Arc<Mutex<Option<AppError>>>,
    pub remote_forwards: RemoteForwards,
    pub agent_forwarding: bool,
}

impl ClientHandler {
    fn reject(&self, err: AppError) -> Result<bool, russh::Error> {
        *self.rejection.lock().unwrap() = Some(err);
        Ok(false)
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key,
            PublicKeyOrCertificate::Certificate(_) => {
                return self.reject(AppError::ssh(crate::i18n::tr(
                    "Certificados de host ainda não são suportados",
                    "Host certificates are not supported yet",
                )));
            }
        };
        let presented = to_host_key(key);

        let known = match self.known_hosts.list() {
            Ok(k) => k,
            Err(e) => return self.reject(e),
        };

        match known_host::verify(&known, &self.host, self.port, &presented) {
            HostKeyVerdict::Trusted => Ok(true),
            HostKeyVerdict::Unknown => {
                // Só grava se o usuário aprovou EXATAMENTE esta impressão digital.
                if self.accept_fingerprints.contains(&presented.fingerprint) {
                    let pattern = known_host::host_pattern(&self.host, self.port);
                    if let Err(e) = self.known_hosts.add(&pattern, &presented) {
                        return self.reject(e);
                    }
                    Ok(true)
                } else {
                    self.reject(AppError::HostKeyUnknown {
                        host: self.host.clone(),
                        port: self.port,
                        algorithm: presented.algorithm,
                        fingerprint: presented.fingerprint,
                    })
                }
            }
            HostKeyVerdict::Changed => self.reject(AppError::HostKeyChanged {
                host: self.host.clone(),
                port: self.port,
                algorithm: presented.algorithm,
                fingerprint: presented.fingerprint,
            }),
        }
    }

    /// Só aceita conexões de portas que nós pedimos para abrir.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        let target = self
            .remote_forwards
            .lock()
            .unwrap()
            .get(&connected_port)
            .cloned();
        if let Some(target) = target {
            reply.accept().await;
            serve_remote(target, channel);
        }
        Ok(())
    }

    /// O servidor quer falar com o ssh-agent deste computador.
    /// Sem a opção ligada no host, o pedido é recusado.
    async fn server_channel_open_agent_forward(
        &mut self,
        channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        if !self.agent_forwarding {
            return Ok(());
        }
        if let Ok(mut local) = agent::connect().await {
            reply.accept().await;
            tokio::spawn(async move {
                let mut remote = channel.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut local, &mut remote).await;
            });
        }
        Ok(())
    }
}
