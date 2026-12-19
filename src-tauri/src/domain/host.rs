use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{AppError, AppResult};

/// Identificador estável de um host salvo.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct HostId(pub String);

impl HostId {
    pub fn new() -> Self {
        Self(Uuid::new_v4().to_string())
    }
}

impl Default for HostId {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Display for HostId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Como o usuário se autentica no host.
/// O segredo (senha ou passphrase da chave) NUNCA fica aqui:
/// ele mora no keychain do sistema, indexado pelo `HostId`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AuthMethod {
    Password,
    #[serde(rename_all = "camelCase")]
    PrivateKey {
        key_path: String,
    },
}

impl AuthMethod {
    /// Para chave privada a passphrase é opcional; para senha, é obrigatória.
    pub fn requires_secret(&self) -> bool {
        matches!(self, AuthMethod::Password)
    }
}

/// Um servidor salvo pelo usuário.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: HostId,
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthMethod,
    /// Nome do grupo (ex.: "Produção"). `None` = sem grupo.
    pub group: Option<String>,
    /// Indica se existe um segredo guardado no keychain para este host.
    pub has_saved_secret: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Dados que o usuário preenche no formulário (sem id nem datas).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDraft {
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthMethod,
    pub group: Option<String>,
}

impl HostDraft {
    /// Regras de validação de um host. Normaliza espaços e grupos vazios.
    pub fn validated(mut self) -> AppResult<Self> {
        self.label = self.label.trim().to_string();
        self.hostname = self.hostname.trim().to_string();
        self.username = self.username.trim().to_string();
        self.group = self
            .group
            .map(|g| g.trim().to_string())
            .filter(|g| !g.is_empty());

        if self.hostname.is_empty() {
            return Err(AppError::validation("Informe o endereço do host"));
        }
        if self.hostname.chars().any(char::is_whitespace) {
            return Err(AppError::validation("O endereço não pode ter espaços"));
        }
        if self.username.is_empty() {
            return Err(AppError::validation("Informe o usuário"));
        }
        if self.port == 0 {
            return Err(AppError::validation("Porta inválida"));
        }
        if let AuthMethod::PrivateKey { key_path } = &mut self.auth {
            *key_path = key_path.trim().to_string();
            if key_path.is_empty() {
                return Err(AppError::validation("Informe o caminho da chave privada"));
            }
        }
        if self.label.is_empty() {
            self.label = format!("{}@{}", self.username, self.hostname);
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> HostDraft {
        HostDraft {
            label: "  ".into(),
            hostname: " example.com ".into(),
            port: 22,
            username: "root".into(),
            auth: AuthMethod::Password,
            group: Some("   ".into()),
        }
    }

    #[test]
    fn normaliza_label_e_grupo() {
        let d = draft().validated().unwrap();
        assert_eq!(d.hostname, "example.com");
        assert_eq!(d.label, "root@example.com");
        assert_eq!(d.group, None);
    }

    #[test]
    fn rejeita_host_vazio_e_porta_zero() {
        let mut d = draft();
        d.hostname = "".into();
        assert!(d.validated().is_err());
        let mut d = draft();
        d.port = 0;
        assert!(d.validated().is_err());
    }

    #[test]
    fn exige_caminho_da_chave() {
        let mut d = draft();
        d.auth = AuthMethod::PrivateKey {
            key_path: " ".into(),
        };
        assert!(d.validated().is_err());
    }
}
