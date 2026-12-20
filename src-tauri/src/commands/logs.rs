use base64::{engine::general_purpose::STANDARD as B64, Engine};
use tauri::State;

use super::error::CmdResult;
use crate::domain::activity::LogEntry;
use crate::state::AppState;

#[tauri::command]
pub fn logs_list(state: State<'_, AppState>) -> CmdResult<Vec<LogEntry>> {
    Ok(state.logs.list()?)
}

#[tauri::command]
pub fn log_bookmark(state: State<'_, AppState>, id: String, on: bool) -> CmdResult<()> {
    Ok(state.logs.bookmark(&id, on)?)
}

#[tauri::command]
pub fn log_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.logs.delete(&id)?)
}

#[tauri::command(async)]
pub fn logs_clear(state: State<'_, AppState>) -> CmdResult<()> {
    Ok(state.logs.clear()?)
}

/// A gravação em base64, como os bytes de uma sessão viva.
#[tauri::command(async)]
pub fn log_recording(state: State<'_, AppState>, id: String) -> CmdResult<String> {
    Ok(B64.encode(state.logs.recording(&id)?))
}
