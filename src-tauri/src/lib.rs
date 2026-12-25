//! Kestrel — cliente SSH em Tauri.
//!
//! Camadas (de dentro para fora):
//! - `domain`         regras e tipos puros
//! - `application`    casos de uso + ports (traits)
//! - `infrastructure` russh, keychain, arquivos
//! - `commands`       adaptadores IPC do Tauri
//! - `state`          composição de tudo

pub mod application;
pub mod commands;
pub mod domain;
pub mod i18n;
pub mod infrastructure;
pub mod mcp;
pub mod state;
pub mod updater;

use tauri::Manager;

use std::sync::Arc;

use commands::{
    files, hosts, keychain, known_hosts, logs, prompts, sessions, snippets, teams, tunnels, vault,
    workspaces,
};
use infrastructure::secrets::KeyringSecretStore;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let pending = Arc::new(prompts::PendingPrompts::default());
            let prompter = Arc::new(prompts::EventPrompter {
                app: app.handle().clone(),
                pending: pending.clone(),
            });
            let secrets = Arc::new(KeyringSecretStore::new(state::KEYCHAIN_SERVICE));
            app.manage(pending);
            app.manage(state::AppState::build(&data_dir, secrets, prompter)?);
            app.manage(mcp::McpState::default());
            mcp::start(app.handle());
            updater::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            hosts::hosts_list,
            hosts::host_create,
            hosts::host_update,
            hosts::host_delete,
            hosts::groups_list,
            hosts::group_save,
            hosts::group_delete,
            keychain::keys_list,
            keychain::key_generate,
            keychain::key_import,
            keychain::key_update,
            keychain::key_delete,
            keychain::key_save_to_disk,
            keychain::key_install,
            keychain::identities_list,
            keychain::identity_save,
            keychain::identity_delete,
            prompts::auth_prompt_answer,
            sessions::session_open,
            sessions::session_write,
            sessions::session_resize,
            sessions::session_close,
            sessions::session_send_password,
            sessions::session_detect_os,
            sessions::session_history,
            sessions::session_exec,
            sessions::serial_ports,
            files::fs_home,
            files::fs_list,
            files::fs_mkdir,
            files::fs_rename,
            files::fs_remove,
            files::fs_chmod,
            files::fs_read_text,
            files::fs_write_text,
            files::transfer_start,
            files::transfer_cancel,
            tunnels::tunnels_list,
            tunnels::tunnel_save,
            tunnels::tunnel_delete,
            tunnels::tunnel_start,
            tunnels::tunnel_stop,
            tunnels::tunnel_statuses,
            snippets::snippets_list,
            snippets::snippet_save,
            snippets::snippet_delete,
            workspaces::workspaces_list,
            workspaces::workspace_save,
            workspaces::workspace_delete,
            logs::logs_list,
            logs::log_bookmark,
            logs::log_delete,
            logs::logs_clear,
            logs::log_recording,
            teams::teams_list,
            teams::team_create,
            teams::team_join,
            teams::team_leave,
            teams::team_unlock,
            teams::team_change_password,
            teams::team_sync,
            vault::backup_export,
            vault::backup_import,
            vault::import_preview,
            vault::import_commit,
            known_hosts::known_hosts_list,
            known_hosts::known_host_forget,
            known_hosts::known_hosts_import,
            mcp::mcp_command,
            mcp::mcp_attention,
            mcp::mcp_ready,
            mcp::mcp_reply,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Kestrel")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                mcp::stop();
                updater::install_on_exit(app);
            }
        });
}
