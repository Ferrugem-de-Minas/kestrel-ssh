use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LogStatus {
    Active,
    Ended,
    Failed,
}

/// Uma linha do histórico de conexões.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: String,
    pub host_id: Option<String>,
    pub title: String,
    pub address: String,
    pub protocol: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub status: LogStatus,
    pub error: Option<String>,
    /// A saída do terminal foi gravada em disco.
    pub has_recording: bool,
    pub bookmarked: bool,
}

/// Conjunto de terminais que se abre de uma vez, lado a lado.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTemplate {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub panes: Vec<WorkspacePane>,
    /// `grid`, `columns`, `rows` ou `focus`; quem interpreta é a interface.
    pub layout: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePane {
    /// `None` abre um terminal local.
    pub host_id: Option<String>,
    pub title: Option<String>,
    /// Comando executado ao conectar.
    pub command: Option<String>,
}
