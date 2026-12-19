//! Camada de domínio: tipos e regras de negócio puras.
//! Não depende de Tauri, de rede, de disco nem do keychain.

pub mod error;
pub mod host;
pub mod known_host;
pub mod session;
pub mod sftp;
pub mod snippet;

pub use error::{AppError, AppResult};
