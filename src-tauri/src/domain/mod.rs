//! Camada de domínio: tipos e regras de negócio puras.
//! Não depende de Tauri, de rede, de disco nem do keychain.

pub mod activity;
pub mod error;
pub mod host;
pub mod keychain;
pub mod known_host;
pub mod session;
pub mod sftp;
pub mod snippet;
pub mod team;
pub mod tunnel;

pub use error::{AppError, AppResult};

/// Algo guardado numa coleção e encontrado pelo id.
pub trait Entity: Clone + Send + Sync + 'static {
    fn id(&self) -> &str;
}

macro_rules! entity {
    ($($ty:ty => $($field:tt).+),+ $(,)?) => {
        $(impl Entity for $ty {
            fn id(&self) -> &str {
                &self.$($field).+
            }
        })+
    };
}

entity! {
    host::Host => id.0,
    host::Group => path,
    snippet::Snippet => id,
    keychain::KeyEntry => id,
    keychain::Identity => id,
    team::Team => id,
    tunnel::Tunnel => id,
    activity::LogEntry => id,
    activity::WorkspaceTemplate => id,
}
