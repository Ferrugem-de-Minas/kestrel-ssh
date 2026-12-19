use tauri::State;

use super::error::CmdResult;
use crate::domain::snippet::{Snippet, SnippetDraft};
use crate::state::AppState;

#[tauri::command]
pub fn snippets_list(state: State<'_, AppState>) -> CmdResult<Vec<Snippet>> {
    Ok(state.snippets.list()?)
}

#[tauri::command]
pub fn snippet_save(
    state: State<'_, AppState>,
    id: Option<String>,
    draft: SnippetDraft,
) -> CmdResult<Snippet> {
    Ok(state.snippets.save(id, draft)?)
}

#[tauri::command]
pub fn snippet_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.snippets.delete(&id)?)
}
