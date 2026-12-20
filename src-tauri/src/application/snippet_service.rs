use std::sync::Arc;

use super::ports::Repository;
use crate::domain::{
    snippet::{Snippet, SnippetDraft},
    AppResult,
};

pub struct SnippetService {
    repo: Arc<dyn Repository<Snippet>>,
}

impl SnippetService {
    pub fn new(repo: Arc<dyn Repository<Snippet>>) -> Self {
        Self { repo }
    }

    pub fn list(&self) -> AppResult<Vec<Snippet>> {
        let mut list = self.repo.list()?;
        list.sort_by_key(|s| s.name.to_lowercase());
        Ok(list)
    }

    pub fn save(&self, id: Option<String>, draft: SnippetDraft) -> AppResult<Snippet> {
        let snippet = draft.into_snippet(id)?;
        self.repo.upsert(snippet.clone())?;
        Ok(snippet)
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        self.repo.delete(id)
    }
}
