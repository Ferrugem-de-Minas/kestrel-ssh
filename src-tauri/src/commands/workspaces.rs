use tauri::State;

use super::error::CmdResult;
use crate::domain::activity::WorkspaceTemplate;
use crate::state::AppState;

#[tauri::command]
pub fn workspaces_list(state: State<'_, AppState>) -> CmdResult<Vec<WorkspaceTemplate>> {
    Ok(state.workspaces.list()?)
}

#[tauri::command]
pub fn workspace_save(
    state: State<'_, AppState>,
    workspace: WorkspaceTemplate,
) -> CmdResult<WorkspaceTemplate> {
    Ok(state.workspaces.save(workspace)?)
}

#[tauri::command]
pub fn workspace_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.workspaces.delete(&id)?)
}
