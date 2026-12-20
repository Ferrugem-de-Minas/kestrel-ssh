//! Backup cifrado e importação de outros programas.

use std::io::Write;

use serde_json::Value;
use tauri::State;

use super::error::CmdResult;
use crate::application::{
    backup_service::Restored,
    connection_service::expand_home,
    import::{decode_text, Candidate, ImportFormat},
};
use crate::domain::AppError;
use crate::infrastructure::recordings::create_private;
use crate::state::AppState;

fn read(path: &str) -> Result<Vec<u8>, AppError> {
    let path = expand_home(path);
    std::fs::read(&path).map_err(|e| {
        AppError::validation(crate::trf!(
            "Não consegui ler {path}: {e}",
            "Couldn't read {path}: {e}"
        ))
    })
}

#[tauri::command(async)]
pub fn backup_export(
    state: State<'_, AppState>,
    path: String,
    password: String,
    settings: Value,
) -> CmdResult<()> {
    let sealed = state.backup.export(&password, settings)?;
    create_private(std::path::Path::new(&path))
        .and_then(|mut f| f.write_all(sealed.as_bytes()))
        .map_err(AppError::storage)?;
    Ok(())
}

#[tauri::command(async)]
pub fn backup_import(
    state: State<'_, AppState>,
    path: String,
    password: String,
) -> CmdResult<Restored> {
    let sealed = String::from_utf8_lossy(&read(&path)?).into_owned();
    Ok(state.backup.restore(&password, &sealed)?)
}

#[tauri::command(async)]
pub fn import_preview(
    state: State<'_, AppState>,
    format: ImportFormat,
    path: String,
) -> CmdResult<Vec<Candidate>> {
    Ok(state.import.preview(format, &decode_text(&read(&path)?))?)
}

#[tauri::command(async)]
pub fn import_commit(state: State<'_, AppState>, candidates: Vec<Candidate>) -> CmdResult<usize> {
    Ok(state.import.commit(candidates)?)
}
