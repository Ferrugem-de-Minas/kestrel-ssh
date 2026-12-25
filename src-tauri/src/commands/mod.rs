//! Camada de comandos Tauri: adaptadores finos entre o IPC e os serviços.
//! Aqui não há regra de negócio, só conversão de tipos e erros.

mod error;
pub mod files;
pub mod hosts;
pub mod keychain;
pub mod known_hosts;
pub mod logs;
pub mod prompts;
pub mod sessions;
pub mod snippets;
pub mod teams;
pub mod tunnels;
pub mod vault;
pub mod workspaces;

pub use error::CommandError;
