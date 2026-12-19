//! Camada de aplicação: casos de uso que orquestram o domínio
//! através de *ports* (traits). As implementações concretas
//! (arquivo JSON, keychain, russh) ficam em `infrastructure`.

pub mod host_service;
pub mod known_hosts_service;
pub mod ports;
pub mod session_service;
pub mod snippet_service;

pub use host_service::HostService;
pub use known_hosts_service::KnownHostsService;
pub use session_service::SessionService;
pub use snippet_service::SnippetService;
