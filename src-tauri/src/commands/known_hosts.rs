use tauri::State;

use super::error::CmdResult;
use crate::domain::known_host::KnownHost;
use crate::state::AppState;

#[tauri::command]
pub fn known_hosts_list(state: State<'_, AppState>) -> CmdResult<Vec<KnownHost>> {
    Ok(state.known_hosts.list()?)
}

#[tauri::command]
pub fn known_host_forget(
    state: State<'_, AppState>,
    pattern: String,
    fingerprint: String,
) -> CmdResult<()> {
    Ok(state.known_hosts.forget(&pattern, &fingerprint)?)
}
