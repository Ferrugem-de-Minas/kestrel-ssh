use serde::Serialize;

/// Erro único da aplicação. É serializado com um campo `kind`
/// para que o frontend consiga reagir a cada caso (ex.: pedir senha,
/// confirmar a chave do servidor).
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AppError {
    #[error("{message}")]
    Validation { message: String },

    #[error("{}: {what}", crate::i18n::tr("Não encontrado", "Not found"))]
    NotFound { what: String },

    #[error(
        "{}: {message}",
        crate::i18n::tr("Falha ao gravar ou ler dados", "Couldn't save or read data")
    )]
    Storage { message: String },

    #[error(
        "{}: {message}",
        crate::i18n::tr(
            "Falha no cofre de credenciais do sistema",
            "System credential vault error"
        )
    )]
    Secret { message: String },

    #[error(
        "{}",
        crate::i18n::tr(
            "Este host precisa de uma senha ou passphrase",
            "This host needs a password or passphrase"
        )
    )]
    SecretRequired {
        host_id: String,
        label: String,
        /// Falta a passphrase da chave, e não a senha da conta.
        passphrase: bool,
    },

    #[error(
        "{}",
        crate::i18n::tr(
            "Autenticação recusada pelo servidor",
            "Authentication refused by the server"
        )
    )]
    AuthFailed {
        host_id: String,
        label: String,
        /// Digitar a senha de novo pode resolver.
        with_password: bool,
    },

    /// A senha do cofre de equipe mudou: a chave guardada aqui não serve mais.
    #[error(
        "{} \"{name}\"",
        crate::i18n::tr(
            "Digite a senha nova do cofre de equipe",
            "Enter the new password of the team vault"
        )
    )]
    TeamLocked { team_id: String, name: String },

    #[error("{}", crate::i18n::tr("Cancelado", "Canceled"))]
    Cancelled,

    #[error(
        "{}: {fingerprint}",
        crate::i18n::tr("Chave do servidor desconhecida", "Unknown server key")
    )]
    HostKeyUnknown {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },

    #[error(
        "{} ({fingerprint}). {}",
        crate::i18n::tr("A chave do servidor MUDOU", "The server key HAS CHANGED"),
        crate::i18n::tr(
            "Possível ataque man-in-the-middle.",
            "Possible man-in-the-middle attack."
        )
    )]
    HostKeyChanged {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },

    #[error("{}: {message}", crate::i18n::tr("Erro de SSH", "SSH error"))]
    Ssh { message: String },

    #[error("{}: {message}", crate::i18n::tr("Erro de SFTP", "SFTP error"))]
    Sftp { message: String },

    #[error(
        "{}: {session_id}",
        crate::i18n::tr("Sessão não encontrada", "Session not found")
    )]
    SessionNotFound { session_id: String },
}

impl AppError {
    pub fn validation(msg: impl Into<String>) -> Self {
        Self::Validation {
            message: msg.into(),
        }
    }
    pub fn not_found(what: impl Into<String>) -> Self {
        Self::NotFound { what: what.into() }
    }
    pub fn storage(msg: impl ToString) -> Self {
        Self::Storage {
            message: msg.to_string(),
        }
    }
    pub fn secret(msg: impl ToString) -> Self {
        Self::Secret {
            message: msg.to_string(),
        }
    }
    pub fn ssh(msg: impl ToString) -> Self {
        Self::Ssh {
            message: msg.to_string(),
        }
    }
    pub fn sftp(msg: impl ToString) -> Self {
        Self::Sftp {
            message: msg.to_string(),
        }
    }
}

pub type AppResult<T> = Result<T, AppError>;
