//! Adaptador SSH baseado no crate `russh` (cliente SSH assíncrono em Rust puro).

mod agent;
mod connector;
mod forward;
mod handler;
mod keys;
mod proxy;
mod sftp;
mod shell;

pub use connector::RusshConnector;
pub use keys::SshKeyTool;
