//! Raiz de composição: o único lugar que conhece todas as implementações
//! concretas e as liga aos serviços.

use std::{path::Path, sync::Arc};

use serde::{de::DeserializeOwned, Serialize};

use crate::application::{
    backup_service::Repositories,
    ports::{AuthPrompter, Repository, SecretStore},
    team_service::TeamRepositories,
    BackupService, ConnectionService, HostService, ImportService, KeychainService,
    KnownHostsService, LogService, SessionService, SnippetService, TeamService, TransferService,
    TunnelService, WorkspaceService,
};
use crate::domain::{AppResult, Entity};
use crate::infrastructure::{
    known_hosts_file::KnownHostsFile,
    local_fs::LocalFs,
    persistence::JsonRepository,
    recordings::RecordingDir,
    ssh::{RusshConnector, SshKeyTool},
    team_files::TeamDirs,
    terminal::SystemTerminals,
    vault_cipher::PasswordCipher,
};

/// Nome do serviço no keychain do sistema.
pub const KEYCHAIN_SERVICE: &str = "dev.kestrel.ssh";

pub struct AppState {
    pub hosts: Arc<HostService>,
    pub keychain: Arc<KeychainService>,
    pub connections: Arc<ConnectionService>,
    pub sessions: Arc<SessionService>,
    pub transfers: Arc<TransferService>,
    pub tunnels: Arc<TunnelService>,
    pub snippets: Arc<SnippetService>,
    pub workspaces: Arc<WorkspaceService>,
    pub known_hosts: Arc<KnownHostsService>,
    pub logs: Arc<LogService>,
    pub backup: Arc<BackupService>,
    pub import: Arc<ImportService>,
    pub teams: Arc<TeamService>,
}

fn open<T: Entity + Serialize + DeserializeOwned>(
    dir: &Path,
    file: &str,
) -> AppResult<Arc<dyn Repository<T>>> {
    Ok(Arc::new(JsonRepository::open(dir, file)?))
}

impl AppState {
    pub fn build(
        data_dir: &Path,
        secrets: Arc<dyn SecretStore>,
        prompter: Arc<dyn AuthPrompter>,
    ) -> AppResult<Self> {
        let repos = Repositories {
            hosts: open(data_dir, "hosts.json")?,
            groups: open(data_dir, "groups.json")?,
            keys: open(data_dir, "keys.json")?,
            identities: open(data_dir, "identities.json")?,
            snippets: open(data_dir, "snippets.json")?,
            tunnels: open(data_dir, "tunnels.json")?,
            workspaces: open(data_dir, "workspaces.json")?,
        };
        let known_hosts = Arc::new(KnownHostsFile::new(data_dir.join("known_hosts")));
        let connector = Arc::new(RusshConnector::new(known_hosts.clone(), prompter));

        let hosts = Arc::new(HostService::new(
            repos.hosts.clone(),
            repos.groups.clone(),
            secrets.clone(),
        ));
        let keychain = Arc::new(KeychainService::new(
            repos.keys.clone(),
            repos.identities.clone(),
            repos.hosts.clone(),
            repos.groups.clone(),
            secrets.clone(),
            Arc::new(SshKeyTool),
        ));
        let connections = Arc::new(ConnectionService::new(
            hosts.clone(),
            keychain.clone(),
            secrets.clone(),
            connector,
        ));
        let snippets = Arc::new(SnippetService::new(repos.snippets.clone()));
        let logs = Arc::new(LogService::new(
            open(data_dir, "history.json")?,
            Arc::new(RecordingDir::new(data_dir.join("recordings"))),
        )?);
        let sessions = Arc::new(SessionService::new(
            hosts.clone(),
            connections.clone(),
            snippets.clone(),
            logs.clone(),
            Arc::new(SystemTerminals),
            Arc::new(LocalFs),
        ));
        let teams = Arc::new(TeamService::new(
            TeamRepositories {
                teams: open(data_dir, "teams.json")?,
                hosts: repos.hosts.clone(),
                groups: repos.groups.clone(),
                keys: repos.keys.clone(),
                identities: repos.identities.clone(),
                snippets: repos.snippets.clone(),
            },
            secrets.clone(),
            Arc::new(PasswordCipher),
            Arc::new(TeamDirs::new(data_dir.join("teams"))),
        ));
        Ok(Self {
            teams,
            transfers: Arc::new(TransferService::new(sessions.clone())),
            tunnels: Arc::new(TunnelService::new(
                repos.tunnels.clone(),
                hosts.clone(),
                connections.clone(),
            )),
            workspaces: Arc::new(WorkspaceService::new(repos.workspaces.clone())),
            import: Arc::new(ImportService::new(hosts.clone())),
            backup: Arc::new(BackupService::new(
                repos,
                known_hosts.clone(),
                secrets,
                Arc::new(PasswordCipher),
            )),
            known_hosts: Arc::new(KnownHostsService::new(known_hosts)),
            hosts,
            keychain,
            connections,
            sessions,
            snippets,
            logs,
        })
    }
}
