use serde::{Deserialize, Serialize};

use super::{AppError, AppResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TunnelKind {
    /// Porta neste computador que sai pelo servidor (`ssh -L`).
    Local,
    /// Porta no servidor que chega neste computador (`ssh -R`).
    Remote,
    /// Proxy SOCKS5 neste computador (`ssh -D`).
    Dynamic,
}

/// Regra de encaminhamento de porta.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tunnel {
    #[serde(default)]
    pub id: String,
    pub label: String,
    pub kind: TunnelKind,
    pub host_id: String,
    pub bind_address: String,
    pub bind_port: u16,
    pub target_host: String,
    pub target_port: u16,
}

impl Tunnel {
    pub fn validated(mut self) -> AppResult<Self> {
        self.bind_address = self.bind_address.trim().to_string();
        self.target_host = self.target_host.trim().to_string();
        self.label = self.label.trim().to_string();
        if self.host_id.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Escolha o servidor do túnel",
                "Choose the tunnel's server",
            )));
        }
        if self.bind_address.is_empty() {
            self.bind_address = "127.0.0.1".into();
        }
        if self.bind_port == 0 {
            return Err(AppError::validation(crate::i18n::tr(
                "Informe a porta de entrada",
                "Enter the listening port",
            )));
        }
        if self.kind == TunnelKind::Dynamic {
            self.target_host = String::new();
            self.target_port = 0;
        } else if self.target_host.is_empty() || self.target_port == 0 {
            return Err(AppError::validation(crate::i18n::tr(
                "Informe o endereço e a porta de destino",
                "Enter the destination address and port",
            )));
        }
        if self.label.is_empty() {
            self.label = match self.kind {
                TunnelKind::Dynamic => format!("SOCKS {}", self.bind_port),
                _ => format!(
                    "{} → {}:{}",
                    self.bind_port, self.target_host, self.target_port
                ),
            };
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    pub id: String,
    pub running: bool,
    pub connections: usize,
    /// Por que caiu, quando não foi o usuário que parou.
    pub error: Option<String>,
}
