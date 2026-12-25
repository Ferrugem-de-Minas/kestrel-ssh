//! Cofres de equipe.

use std::collections::BTreeMap;

use tauri::State;

use super::error::CmdResult;
use crate::application::team_service::{Choice, NewTeam, SyncReport, TeamView};
use crate::domain::team::TeamLocation;
use crate::state::AppState;

#[tauri::command]
pub fn teams_list(state: State<'_, AppState>) -> CmdResult<Vec<TeamView>> {
    Ok(state.teams.list()?)
}

#[tauri::command(async)]
pub fn team_create(
    state: State<'_, AppState>,
    team: NewTeam,
    password: String,
) -> CmdResult<SyncReport> {
    Ok(state.teams.create(team, &password)?)
}

#[tauri::command(async)]
pub fn team_join(
    state: State<'_, AppState>,
    location: TeamLocation,
    password: String,
    group: Option<String>,
) -> CmdResult<SyncReport> {
    Ok(state.teams.join(location, &password, group)?)
}

#[tauri::command(async)]
pub fn team_leave(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.teams.leave(&id)?)
}

#[tauri::command(async)]
pub fn team_unlock(state: State<'_, AppState>, id: String, password: String) -> CmdResult<()> {
    Ok(state.teams.unlock(&id, &password)?)
}

#[tauri::command(async)]
pub fn team_change_password(
    state: State<'_, AppState>,
    id: String,
    password: String,
) -> CmdResult<()> {
    Ok(state.teams.change_password(&id, &password)?)
}

#[tauri::command(async)]
pub fn team_sync(
    state: State<'_, AppState>,
    id: String,
    choices: Option<BTreeMap<String, Choice>>,
    allow_deletions: bool,
) -> CmdResult<SyncReport> {
    Ok(state
        .teams
        .sync(&id, &choices.unwrap_or_default(), allow_deletions)?)
}
