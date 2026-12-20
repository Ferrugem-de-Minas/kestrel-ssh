use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::Serialize;
use std::sync::Arc;
use tauri::{ipc::Channel, State};

use super::error::CmdResult;
use crate::application::{
    ports::{ExecOutput, SessionSink, TerminalLauncher},
    session_service::{OpenSessionRequest, OpenedSession},
};
use crate::domain::session::{PtySize, SessionEnded, SessionId};
use crate::infrastructure::terminal::SystemTerminals;
use crate::state::AppState;

/// Evento enviado ao terminal pelo canal IPC da sessão.
/// Os bytes vão em base64 para não quebrar caracteres UTF-8 divididos entre pacotes.
#[derive(Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SessionEvent {
    Data {
        data: String,
    },
    Ended {
        exit_status: Option<u32>,
        reason: Option<String>,
    },
}

/// Implementação do port `SessionSink` usando um `Channel` do Tauri.
struct ChannelSink(Channel<SessionEvent>);

impl SessionSink for ChannelSink {
    fn on_data(&self, bytes: &[u8]) {
        let _ = self.0.send(SessionEvent::Data {
            data: B64.encode(bytes),
        });
    }

    fn on_end(&self, ended: SessionEnded) {
        let _ = self.0.send(SessionEvent::Ended {
            exit_status: ended.exit_status,
            reason: ended.reason,
        });
    }
}

#[tauri::command]
pub async fn session_open(
    state: State<'_, AppState>,
    request: OpenSessionRequest,
    on_event: Channel<SessionEvent>,
) -> CmdResult<OpenedSession> {
    let sink = Arc::new(ChannelSink(on_event));
    Ok(state.sessions.open(request, sink).await?)
}

#[tauri::command]
pub async fn session_write(
    state: State<'_, AppState>,
    session_id: SessionId,
    data: String,
) -> CmdResult<()> {
    Ok(state.sessions.write(&session_id, data.into_bytes()).await?)
}

#[tauri::command]
pub async fn session_resize(
    state: State<'_, AppState>,
    session_id: SessionId,
    size: PtySize,
) -> CmdResult<()> {
    Ok(state.sessions.resize(&session_id, size).await?)
}

#[tauri::command]
pub async fn session_close(state: State<'_, AppState>, session_id: SessionId) -> CmdResult<()> {
    Ok(state.sessions.close(&session_id).await?)
}

#[tauri::command]
pub async fn session_send_password(
    state: State<'_, AppState>,
    session_id: SessionId,
) -> CmdResult<bool> {
    Ok(state.sessions.write_saved_password(&session_id).await?)
}

#[tauri::command]
pub async fn session_detect_os(
    state: State<'_, AppState>,
    session_id: SessionId,
) -> CmdResult<Option<String>> {
    Ok(state.sessions.detect_os(&session_id).await?)
}

#[tauri::command]
pub async fn session_history(
    state: State<'_, AppState>,
    session_id: SessionId,
) -> CmdResult<Vec<String>> {
    Ok(state.sessions.shell_history(&session_id).await?)
}

/// Usado pelo MCP: o comando roda sem terminal, e a saída volta inteira.
#[tauri::command]
pub async fn session_exec(
    state: State<'_, AppState>,
    session_id: SessionId,
    command: String,
    seconds: u64,
) -> CmdResult<ExecOutput> {
    let limit = std::time::Duration::from_secs(seconds);
    Ok(state.sessions.exec(&session_id, &command, limit).await?)
}

#[tauri::command]
pub fn serial_ports() -> CmdResult<Vec<String>> {
    Ok(SystemTerminals.serial_ports()?)
}
