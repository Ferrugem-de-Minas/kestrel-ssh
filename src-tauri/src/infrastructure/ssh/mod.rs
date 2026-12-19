//! Adaptador SSH baseado no crate `russh` (cliente SSH assíncrono em Rust puro).

mod connector;
mod handler;
mod sftp;
mod shell;

pub use connector::RusshConnector;
