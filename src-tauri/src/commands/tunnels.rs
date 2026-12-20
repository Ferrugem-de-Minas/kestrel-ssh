use tauri::State;

use super::error::CmdResult;
use crate::application::connection_service::ConnectAnswers;
use crate::domain::tunnel::{Tunnel, TunnelStatus};
use crate::state::AppState;

#[tauri::command]
pub fn tunnels_list(state: State<'_, AppState>) -> CmdResult<Vec<Tunnel>> {
    Ok(state.tunnels.list()?)
}

#[tauri::command]
pub async fn tunnel_save(state: State<'_, AppState>, tunnel: Tunnel) -> CmdResult<Tunnel> {
    Ok(state.tunnels.save(tunnel).await?)
}

#[tauri::command]
pub async fn tunnel_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.tunnels.delete(&id).await?)
}

/// Devolve um aviso opcional, como em `session_open`.
#[tauri::command]
pub async fn tunnel_start(
    state: State<'_, AppState>,
    id: String,
    answers: ConnectAnswers,
) -> CmdResult<Option<String>> {
    Ok(state.tunnels.start(&id, &answers).await?)
}

#[tauri::command]
pub async fn tunnel_stop(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    state.tunnels.stop(&id).await;
    Ok(())
}

#[tauri::command]
pub fn tunnel_statuses(state: State<'_, AppState>) -> Vec<TunnelStatus> {
    state.tunnels.statuses()
}
