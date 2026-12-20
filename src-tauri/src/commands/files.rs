//! Arquivos locais e remotos. `endpoint` é o id da sessão, ou nulo para este computador.

use tauri::{ipc::Channel, State};

use super::error::CmdResult;
use crate::application::transfer_service::{
    read_text, remove_tree, write_text, TransferProgress, TransferSink, TransferSummary,
};
use crate::domain::{session::SessionId, sftp::RemoteEntry};
use crate::state::AppState;

type Endpoint = Option<SessionId>;

#[tauri::command]
pub async fn fs_home(state: State<'_, AppState>, endpoint: Endpoint) -> CmdResult<String> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(e.fs.home_dir().await?)
}

#[tauri::command]
pub async fn fs_list(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
) -> CmdResult<Vec<RemoteEntry>> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(e.fs.list_dir(&path).await?)
}

#[tauri::command]
pub async fn fs_mkdir(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
) -> CmdResult<()> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(e.fs.mkdir(&path).await?)
}

#[tauri::command]
pub async fn fs_rename(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    from: String,
    to: String,
) -> CmdResult<()> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(e.fs.rename(&from, &to).await?)
}

#[tauri::command]
pub async fn fs_remove(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
) -> CmdResult<()> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(remove_tree(&*e.fs, &path).await?)
}

#[tauri::command]
pub async fn fs_chmod(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
    mode: u32,
) -> CmdResult<()> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(e.fs.set_mode(&path, mode & 0o7777).await?)
}

#[tauri::command]
pub async fn fs_read_text(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
) -> CmdResult<String> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(read_text(&*e.fs, &path).await?)
}

#[tauri::command]
pub async fn fs_write_text(
    state: State<'_, AppState>,
    endpoint: Endpoint,
    path: String,
    text: String,
) -> CmdResult<()> {
    let e = state.sessions.endpoint(endpoint.as_ref()).await?;
    Ok(write_text(&*e.fs, &path, &text).await?)
}

struct ProgressChannel(Channel<TransferProgress>);

impl TransferSink for ProgressChannel {
    fn on_progress(&self, p: TransferProgress) {
        let _ = self.0.send(p);
    }
}

/// Termina quando a cópia termina; `transfer_cancel` com o mesmo id interrompe.
#[tauri::command]
pub async fn transfer_start(
    state: State<'_, AppState>,
    id: String,
    from: Endpoint,
    paths: Vec<String>,
    to: Endpoint,
    dest_dir: String,
    on_progress: Channel<TransferProgress>,
) -> CmdResult<TransferSummary> {
    Ok(state
        .transfers
        .copy(
            &id,
            from.as_ref(),
            &paths,
            to.as_ref(),
            &dest_dir,
            &ProgressChannel(on_progress),
        )
        .await?)
}

#[tauri::command]
pub fn transfer_cancel(state: State<'_, AppState>, id: String) {
    state.transfers.cancel(&id);
}
