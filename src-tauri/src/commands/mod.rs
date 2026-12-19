//! Camada de comandos Tauri: adaptadores finos entre o IPC e os serviços.
//! Aqui não há regra de negócio, só conversão de tipos e erros.

mod error;
pub mod hosts;
pub mod known_hosts;
pub mod sessions;
pub mod sftp;
pub mod snippets;

pub use error::CommandError;
