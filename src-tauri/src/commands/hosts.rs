use tauri::State;

use super::error::CmdResult;
use crate::application::host_service::SecretChange;
use crate::domain::host::{Group, Host, HostDraft, HostId};
use crate::state::AppState;

#[tauri::command]
pub fn hosts_list(state: State<'_, AppState>) -> CmdResult<Vec<Host>> {
    Ok(state.hosts.list()?)
}

#[tauri::command(async)]
pub fn host_create(
    state: State<'_, AppState>,
    draft: HostDraft,
    secret: SecretChange,
    proxy_secret: Option<SecretChange>,
) -> CmdResult<Host> {
    Ok(state
        .hosts
        .create(draft, secret, proxy_secret.unwrap_or_default())?)
}

#[tauri::command(async)]
pub fn host_update(
    state: State<'_, AppState>,
    id: HostId,
    draft: HostDraft,
    secret: SecretChange,
    proxy_secret: Option<SecretChange>,
) -> CmdResult<Host> {
    Ok(state
        .hosts
        .update(&id, draft, secret, proxy_secret.unwrap_or_default())?)
}

#[tauri::command(async)]
pub fn host_delete(state: State<'_, AppState>, id: HostId) -> CmdResult<()> {
    Ok(state.hosts.delete(&id)?)
}

#[tauri::command]
pub fn groups_list(state: State<'_, AppState>) -> CmdResult<Vec<Group>> {
    Ok(state.hosts.groups()?)
}

#[tauri::command]
pub fn group_save(
    state: State<'_, AppState>,
    previous: Option<String>,
    group: Group,
) -> CmdResult<Group> {
    Ok(state.hosts.save_group(previous, group)?)
}

#[tauri::command]
pub fn group_delete(state: State<'_, AppState>, path: String) -> CmdResult<()> {
    Ok(state.hosts.delete_group(&path)?)
}
