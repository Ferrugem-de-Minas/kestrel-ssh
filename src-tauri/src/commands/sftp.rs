use tauri::State;

use super::error::CmdResult;
use crate::domain::{session::SessionId, sftp::RemoteEntry};
use crate::state::AppState;

#[tauri::command]
pub async fn sftp_home(state: State<'_, AppState>, session_id: SessionId) -> CmdResult<String> {
    Ok(state.sessions.sftp_home(&session_id).await?)
}

#[tauri::command]
pub async fn sftp_list(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> CmdResult<Vec<RemoteEntry>> {
    Ok(state.sessions.sftp_list(&session_id, &path).await?)
}

#[tauri::command]
pub async fn sftp_download(
    state: State<'_, AppState>,
    session_id: SessionId,
    remote: String,
    local: String,
) -> CmdResult<u64> {
    Ok(state
        .sessions
        .sftp_download(&session_id, &remote, &local)
        .await?)
}

#[tauri::command]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    session_id: SessionId,
    local: String,
    remote: String,
) -> CmdResult<u64> {
    Ok(state
        .sessions
        .sftp_upload(&session_id, &local, &remote)
        .await?)
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
) -> CmdResult<()> {
    Ok(state.sessions.sftp_mkdir(&session_id, &path).await?)
}

#[tauri::command]
pub async fn sftp_remove(
    state: State<'_, AppState>,
    session_id: SessionId,
    path: String,
    is_dir: bool,
) -> CmdResult<()> {
    Ok(state
        .sessions
        .sftp_remove(&session_id, &path, is_dir)
        .await?)
}
