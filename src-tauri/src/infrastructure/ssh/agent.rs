//! Conversa com o ssh-agent deste computador: para autenticar e para encaminhar.

use russh::{
    client::AuthResult,
    keys::agent::{
        client::{AgentClient, AgentStream},
        AgentIdentity,
    },
    MethodSet,
};

use super::connector::{rsa_hash, SshHandle};
use crate::domain::{AppError, AppResult};

pub type LocalAgent = Box<dyn AgentStream + Send + Unpin>;

fn unavailable(e: impl std::fmt::Display) -> AppError {
    AppError::validation(crate::trf!(
        "Não encontrei um ssh-agent em execução ({e}). Inicie o agente ou escolha outra autenticação.", "Couldn't find a running ssh-agent ({e}). Start the agent or choose another authentication method."
    ))
}

#[cfg(unix)]
pub async fn connect() -> AppResult<LocalAgent> {
    Ok(AgentClient::connect_env()
        .await
        .map_err(unavailable)?
        .into_inner())
}

#[cfg(windows)]
pub async fn connect() -> AppResult<LocalAgent> {
    // Primeiro o agente do OpenSSH do Windows, depois o Pageant.
    if let Ok(c) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
        return Ok(c.into_inner());
    }
    Ok(AgentClient::connect_pageant()
        .await
        .map_err(unavailable)?
        .into_inner())
}

/// Oferece ao servidor cada identidade do agente, até uma ser aceita.
pub async fn authenticate(handle: &mut SshHandle, user: &str) -> AppResult<AuthResult> {
    let mut agent = AgentClient::connect(connect().await?);
    let identities = agent.request_identities().await.map_err(unavailable)?;
    if identities.is_empty() {
        return Err(AppError::validation(crate::i18n::tr(
            "O ssh-agent está vazio. Adicione uma chave com `ssh-add`.",
            "The ssh-agent is empty. Add a key with `ssh-add`.",
        )));
    }
    let mut last = AuthResult::Failure {
        remaining_methods: MethodSet::empty(),
        partial_success: false,
    };
    for identity in identities {
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                let hash = rsa_hash(handle, &key.algorithm()).await?;
                handle
                    .authenticate_publickey_with(user, key, hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                let hash = rsa_hash(handle, &certificate.algorithm()).await?;
                handle
                    .authenticate_certificate_with(user, certificate, hash, &mut agent)
                    .await
            }
        };
        match result {
            Ok(
                r @ (AuthResult::Success
                | AuthResult::Failure {
                    partial_success: true,
                    ..
                }),
            ) => return Ok(r),
            Ok(r) => last = r,
            // Uma chave que o agente não quis usar não impede as outras.
            Err(_) if !handle.is_closed() => {}
            Err(e) => return Err(AppError::ssh(format!("{e:?}"))),
        }
    }
    Ok(last)
}
