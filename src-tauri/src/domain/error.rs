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

    #[error("Não encontrado: {what}")]
    NotFound { what: String },

    #[error("Falha ao gravar ou ler dados: {message}")]
    Storage { message: String },

    #[error("Falha no cofre de credenciais do sistema: {message}")]
    Secret { message: String },

    #[error("Este host precisa de uma senha ou passphrase")]
    SecretRequired {
        host_id: String,
        label: String,
        /// Falta a passphrase da chave, e não a senha da conta.
        passphrase: bool,
    },

    #[error("Autenticação recusada pelo servidor")]
    AuthFailed {
        host_id: String,
        label: String,
        /// Digitar a senha de novo pode resolver.
        with_password: bool,
    },

    #[error("Cancelado")]
    Cancelled,

    #[error("Chave do servidor desconhecida: {fingerprint}")]
    HostKeyUnknown {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },

    #[error("A chave do servidor MUDOU ({fingerprint}). Possível ataque man-in-the-middle.")]
    HostKeyChanged {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },

    #[error("Erro de SSH: {message}")]
    Ssh { message: String },

    #[error("Erro de SFTP: {message}")]
    Sftp { message: String },

    #[error("Sessão não encontrada: {session_id}")]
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
