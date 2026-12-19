use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SessionId(pub String);

impl SessionId {
    pub fn new() -> Self {
        Self(Uuid::new_v4().to_string())
    }
}

impl Default for SessionId {
    fn default() -> Self {
        Self::new()
    }
}

/// Tamanho do terminal em colunas e linhas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PtySize {
    pub cols: u16,
    pub rows: u16,
}

impl PtySize {
    /// Evita tamanhos absurdos vindos da interface.
    pub fn clamped(self) -> Self {
        Self {
            cols: self.cols.clamp(10, 1000),
            rows: self.rows.clamp(2, 500),
        }
    }
}

/// Por que uma sessão terminou.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEnded {
    pub exit_status: Option<u32>,
    pub reason: Option<String>,
}
