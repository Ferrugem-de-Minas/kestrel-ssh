use tauri::State;

use super::error::CmdResult;
use crate::application::connection_service::expand_home;
use crate::domain::{known_host::KnownHost, AppError};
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

/// Copia as chaves do `~/.ssh/known_hosts` do OpenSSH.
#[tauri::command(async)]
pub fn known_hosts_import(state: State<'_, AppState>) -> CmdResult<usize> {
    let path = expand_home("~/.ssh/known_hosts");
    let text = std::fs::read_to_string(&path).map_err(|e| {
        AppError::validation(crate::trf!(
            "Não consegui ler {path}: {e}",
            "Couldn't read {path}: {e}"
        ))
    })?;
    Ok(state.known_hosts.import(&text)?)
}
