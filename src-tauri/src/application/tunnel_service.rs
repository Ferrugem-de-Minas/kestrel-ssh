use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use super::{
    connection_service::ConnectAnswers,
    ports::{Forward, Repository, SshConnection},
    ConnectionService, HostService,
};
use crate::domain::{
    host::HostId,
    tunnel::{Tunnel, TunnelStatus},
    AppError, AppResult,
};

const WATCH_INTERVAL: Duration = Duration::from_secs(2);

struct Running {
    /// Distingue esta execução de outra iniciada depois com o mesmo id.
    run: uuid::Uuid,
    connection: Arc<dyn SshConnection>,
    forward: Box<dyn Forward>,
}

#[derive(Default)]
struct State {
    running: HashMap<String, Running>,
    errors: HashMap<String, String>,
}

/// Regras de encaminhamento de porta. Cada túnel ativo tem a sua própria conexão,
/// independente das abas abertas.
pub struct TunnelService {
    repo: Arc<dyn Repository<Tunnel>>,
    hosts: Arc<HostService>,
    connections: Arc<ConnectionService>,
    state: Arc<Mutex<State>>,
}

impl TunnelService {
    pub fn new(
        repo: Arc<dyn Repository<Tunnel>>,
        hosts: Arc<HostService>,
        connections: Arc<ConnectionService>,
    ) -> Self {
        Self {
            repo,
            hosts,
            connections,
            state: Arc::default(),
        }
    }

    pub fn list(&self) -> AppResult<Vec<Tunnel>> {
        let mut list = self.repo.list()?;
        list.sort_by_key(|t| t.label.to_lowercase());
        Ok(list)
    }

    pub async fn save(&self, tunnel: Tunnel) -> AppResult<Tunnel> {
        let mut tunnel = tunnel.validated()?;
        if tunnel.id.is_empty() {
            tunnel.id = uuid::Uuid::new_v4().to_string();
        }
        // Um túnel ativo continuaria com a regra antiga.
        self.stop(&tunnel.id).await;
        self.repo.upsert(tunnel.clone())?;
        Ok(tunnel)
    }

    pub async fn delete(&self, id: &str) -> AppResult<()> {
        self.stop(id).await;
        self.repo.delete(id)
    }

    pub async fn start(&self, id: &str, answers: &ConnectAnswers) -> AppResult<Option<String>> {
        if self.state.lock().unwrap().running.contains_key(id) {
            return Ok(None);
        }
        let tunnel = self
            .repo
            .get(id)?
            .ok_or_else(|| AppError::not_found(crate::i18n::tr("túnel", "tunnel")))?;
        let host = self.hosts.resolved(&HostId(tunnel.host_id.clone()))?;
        let connected = self.connections.connect(&host, answers).await?;
        let connection = connected.connection;
        let forward = match connection.forward(&tunnel).await {
            Ok(f) => f,
            Err(e) => {
                connection.disconnect().await;
                return Err(e);
            }
        };

        let run = uuid::Uuid::new_v4();
        {
            let mut state = self.state.lock().unwrap();
            state.errors.remove(id);
            state.running.insert(
                id.to_string(),
                Running {
                    run,
                    connection,
                    forward,
                },
            );
        }
        self.watch(id.to_string(), run);
        Ok(connected.warning)
    }

    /// Percebe quando o servidor derruba a conexão do túnel.
    fn watch(&self, id: String, run: uuid::Uuid) {
        let state = self.state.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(WATCH_INTERVAL).await;
                let mut s = state.lock().unwrap();
                match s.running.get(&id) {
                    Some(r) if r.run == run => {
                        if r.connection.is_closed() {
                            s.running.remove(&id);
                            s.errors.insert(
                                id,
                                crate::i18n::tr(
                                    "A conexão com o servidor caiu",
                                    "The connection to the server dropped",
                                )
                                .into(),
                            );
                            return;
                        }
                    }
                    _ => return,
                }
            }
        });
    }

    pub async fn stop(&self, id: &str) {
        let removed = {
            let mut s = self.state.lock().unwrap();
            s.errors.remove(id);
            s.running.remove(id)
        };
        if let Some(r) = removed {
            drop(r.forward);
            r.connection.disconnect().await;
        }
    }

    pub fn statuses(&self) -> Vec<TunnelStatus> {
        let s = self.state.lock().unwrap();
        let running = s.running.iter().map(|(id, r)| TunnelStatus {
            id: id.clone(),
            running: true,
            connections: r.forward.connections(),
            error: None,
        });
        let failed = s.errors.iter().map(|(id, e)| TunnelStatus {
            id: id.clone(),
            running: false,
            connections: 0,
            error: Some(e.clone()),
        });
        running.chain(failed).collect()
    }
}
