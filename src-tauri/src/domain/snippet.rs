use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{AppError, AppResult};

/// Um comando salvo que pode ser enviado ao terminal ativo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    /// Pacote (pasta) do snippet.
    #[serde(default)]
    pub package: Option<String>,
    /// Hosts onde "Executar nos hosts" roda o comando.
    #[serde(default)]
    pub host_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetDraft {
    pub name: String,
    pub command: String,
    /// Pacote (pasta) do snippet.
    #[serde(default)]
    pub package: Option<String>,
    /// Hosts onde "Executar nos hosts" roda o comando.
    #[serde(default)]
    pub host_ids: Vec<String>,
}

impl SnippetDraft {
    pub fn into_snippet(self, id: Option<String>) -> AppResult<Snippet> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Dê um nome ao snippet",
                "Give the snippet a name",
            )));
        }
        if self.command.trim().is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "O comando não pode ficar vazio",
                "The command can't be empty",
            )));
        }
        Ok(Snippet {
            id: id.unwrap_or_else(|| Uuid::new_v4().to_string()),
            name,
            command: self.command,
            package: self
                .package
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty()),
            host_ids: self.host_ids,
        })
    }
}
