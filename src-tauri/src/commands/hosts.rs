use tauri::State;

use super::error::CmdResult;
use crate::application::host_service::SecretChange;
use crate::domain::host::{Host, HostDraft, HostId};
use crate::state::AppState;

#[tauri::command]
pub fn hosts_list(state: State<'_, AppState>) -> CmdResult<Vec<Host>> {
    Ok(state.hosts.list()?)
}

#[tauri::command]
pub fn host_create(
    state: State<'_, AppState>,
    draft: HostDraft,
    secret: SecretChange,
) -> CmdResult<Host> {
    Ok(state.hosts.create(draft, secret)?)
}

#[tauri::command]
pub fn host_update(
    state: State<'_, AppState>,
    id: HostId,
    draft: HostDraft,
    secret: SecretChange,
) -> CmdResult<Host> {
    Ok(state.hosts.update(&id, draft, secret)?)
}

#[tauri::command]
pub fn host_delete(state: State<'_, AppState>, id: HostId) -> CmdResult<()> {
    Ok(state.hosts.delete(&id)?)
}
