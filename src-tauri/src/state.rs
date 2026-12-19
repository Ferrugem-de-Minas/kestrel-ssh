//! Raiz de composição: o único lugar que conhece todas as implementações
//! concretas e as liga aos serviços.

use std::{path::Path, sync::Arc};

use crate::application::{HostService, KnownHostsService, SessionService, SnippetService};
use crate::domain::AppResult;
use crate::infrastructure::{
    known_hosts_file::KnownHostsFile,
    persistence::{JsonHostRepository, JsonSnippetRepository},
    secrets::KeyringSecretStore,
    ssh::RusshConnector,
};

/// Nome do serviço no keychain do sistema.
const KEYCHAIN_SERVICE: &str = "dev.kestrel.ssh";

pub struct AppState {
    pub hosts: Arc<HostService>,
    pub sessions: Arc<SessionService>,
    pub snippets: Arc<SnippetService>,
    pub known_hosts: Arc<KnownHostsService>,
}

impl AppState {
    pub fn build(data_dir: &Path) -> AppResult<Self> {
        let host_repo = Arc::new(JsonHostRepository::open(data_dir)?);
        let snippet_repo = Arc::new(JsonSnippetRepository::open(data_dir)?);
        let secrets = Arc::new(KeyringSecretStore::new(KEYCHAIN_SERVICE));
        let known_hosts = Arc::new(KnownHostsFile::new(data_dir.join("known_hosts")));
        let connector = Arc::new(RusshConnector::new(known_hosts.clone()));

        let hosts = Arc::new(HostService::new(host_repo, secrets));
        Ok(Self {
            sessions: Arc::new(SessionService::new(hosts.clone(), connector)),
            hosts,
            snippets: Arc::new(SnippetService::new(snippet_repo)),
            known_hosts: Arc::new(KnownHostsService::new(known_hosts)),
        })
    }
}
