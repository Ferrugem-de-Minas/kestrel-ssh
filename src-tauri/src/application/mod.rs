//! Camada de aplicação: casos de uso que orquestram o domínio
//! através de *ports* (traits). As implementações concretas
//! (arquivo JSON, keychain, russh) ficam em `infrastructure`.

pub mod backup_service;
pub mod connection_service;
pub mod host_service;
pub mod import;
pub mod keychain_service;
pub mod known_hosts_service;
pub mod log_service;
pub mod ports;
pub mod session_service;
pub mod snippet_service;
pub mod team_service;
pub mod transfer_service;
pub mod tunnel_service;
pub mod workspace_service;

pub use backup_service::BackupService;
pub use connection_service::ConnectionService;
pub use host_service::HostService;
pub use import::ImportService;
pub use keychain_service::KeychainService;
pub use known_hosts_service::KnownHostsService;
pub use log_service::LogService;
pub use session_service::SessionService;
pub use snippet_service::SnippetService;
pub use team_service::TeamService;
pub use transfer_service::TransferService;
pub use tunnel_service::TunnelService;
pub use workspace_service::WorkspaceService;
