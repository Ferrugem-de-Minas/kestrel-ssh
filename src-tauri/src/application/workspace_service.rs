use std::sync::Arc;

use super::ports::Repository;
use crate::domain::{activity::WorkspaceTemplate, AppError, AppResult};

/// Modelos de workspace: grupos de terminais que se abrem juntos.
pub struct WorkspaceService {
    repo: Arc<dyn Repository<WorkspaceTemplate>>,
}

impl WorkspaceService {
    pub fn new(repo: Arc<dyn Repository<WorkspaceTemplate>>) -> Self {
        Self { repo }
    }

    pub fn list(&self) -> AppResult<Vec<WorkspaceTemplate>> {
        let mut list = self.repo.list()?;
        list.sort_by_key(|w| w.name.to_lowercase());
        Ok(list)
    }

    pub fn save(&self, mut w: WorkspaceTemplate) -> AppResult<WorkspaceTemplate> {
        w.name = w.name.trim().to_string();
        if w.name.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Dê um nome ao workspace",
                "Give the workspace a name",
            )));
        }
        if w.panes.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "O workspace precisa de ao menos um terminal",
                "The workspace needs at least one terminal",
            )));
        }
        if w.id.is_empty() {
            w.id = uuid::Uuid::new_v4().to_string();
        }
        self.repo.upsert(w.clone())?;
        Ok(w)
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        self.repo.delete(id)
    }
}
