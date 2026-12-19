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
pub mod infrastructure;
pub mod state;
pub mod updater;

use tauri::Manager;

use commands::{hosts, known_hosts, sessions, sftp, snippets};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            app.manage(state::AppState::build(&data_dir)?);
            updater::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            hosts::hosts_list,
            hosts::host_create,
            hosts::host_update,
            hosts::host_delete,
            sessions::session_open,
            sessions::session_write,
            sessions::session_resize,
            sessions::session_close,
            sftp::sftp_home,
            sftp::sftp_list,
            sftp::sftp_download,
            sftp::sftp_upload,
            sftp::sftp_mkdir,
            sftp::sftp_remove,
            snippets::snippets_list,
            snippets::snippet_save,
            snippets::snippet_delete,
            known_hosts::known_hosts_list,
            known_hosts::known_host_forget,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Kestrel")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                updater::install_on_exit(app);
            }
        });
}
