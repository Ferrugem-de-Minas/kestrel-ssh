use std::io::Write;

use tauri::State;

use super::error::CmdResult;
use crate::application::{
    connection_service::ConnectAnswers, host_service::SecretChange, session_service::shell_quote,
};
use crate::domain::{
    host::HostId,
    keychain::{Identity, IdentityDraft, KeyEntry, KeyKind},
    AppError,
};
use crate::infrastructure::recordings::create_private;
use crate::state::AppState;

#[tauri::command]
pub fn keys_list(state: State<'_, AppState>) -> CmdResult<Vec<KeyEntry>> {
    Ok(state.keychain.keys()?)
}

#[tauri::command(async)]
pub fn key_generate(
    state: State<'_, AppState>,
    label: String,
    kind: KeyKind,
    passphrase: Option<String>,
    save_passphrase: bool,
) -> CmdResult<KeyEntry> {
    Ok(state
        .keychain
        .generate(label, kind, passphrase, save_passphrase)?)
}

/// Importa de um arquivo (`path`) ou de texto colado (`pem`).
#[tauri::command(async)]
pub fn key_import(
    state: State<'_, AppState>,
    label: String,
    pem: Option<String>,
    path: Option<String>,
    passphrase: Option<String>,
    save_passphrase: bool,
) -> CmdResult<KeyEntry> {
    let pem = match (pem, path) {
        (_, Some(path)) => std::fs::read_to_string(&path).map_err(|e| {
            AppError::validation(crate::trf!(
                "Não consegui ler {path}: {e}",
                "Couldn't read {path}: {e}"
            ))
        })?,
        (Some(pem), None) => pem,
        (None, None) => {
            return Err(AppError::validation(crate::i18n::tr(
                "Escolha ou cole uma chave",
                "Choose or paste a key",
            ))
            .into())
        }
    };
    Ok(state
        .keychain
        .import(label, &pem, passphrase, save_passphrase)?)
}

#[tauri::command]
pub fn key_update(
    state: State<'_, AppState>,
    id: String,
    label: String,
    certificate: Option<String>,
) -> CmdResult<KeyEntry> {
    Ok(state.keychain.update_key(&id, label, certificate)?)
}

#[tauri::command(async)]
pub fn key_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.keychain.delete_key(&id)?)
}

/// Salva a chave privada em `path` (0600) e a pública em `path.pub`.
#[tauri::command(async)]
pub fn key_save_to_disk(state: State<'_, AppState>, id: String, path: String) -> CmdResult<()> {
    let key = state.keychain.key(&id)?;
    let pem = state.keychain.private_pem(&id)?;
    create_private(std::path::Path::new(&path))
        .and_then(|mut f| f.write_all(pem.as_bytes()))
        .map_err(AppError::storage)?;
    std::fs::write(format!("{path}.pub"), format!("{}\n", key.public_key))
        .map_err(AppError::storage)?;
    Ok(())
}

/// Acrescenta a chave pública ao `authorized_keys` do host, como o `ssh-copy-id`.
#[tauri::command]
pub async fn key_install(
    state: State<'_, AppState>,
    id: String,
    host_id: HostId,
    answers: ConnectAnswers,
) -> CmdResult<()> {
    let key = state.keychain.key(&id)?;
    let host = state.hosts.resolved(&host_id)?;
    let connected = state.connections.connect(&host, &answers).await?;
    let out = connected
        .connection
        .exec(&install_script(&key.public_key))
        .await;
    connected.connection.disconnect().await;
    let out = out?;
    if out.status != Some(0) {
        return Err(AppError::ssh(crate::trf!(
            "O servidor não aceitou a chave: {}",
            "The server didn't accept the key: {}",
            out.stderr.trim()
        ))
        .into());
    }
    Ok(())
}

fn install_script(public_key: &str) -> String {
    let key = shell_quote(public_key.trim());
    // Um arquivo sem quebra de linha no fim juntaria a chave nova com a última.
    format!(
        "umask 077; mkdir -p ~/.ssh && f=~/.ssh/authorized_keys && touch \"$f\" && \
         {{ grep -qxF {key} \"$f\" || \
         {{ [ -z \"$(tail -c1 \"$f\")\" ] || echo >> \"$f\"; printf '%s\\n' {key} >> \"$f\"; }}; }}"
    )
}

#[tauri::command]
pub fn identities_list(state: State<'_, AppState>) -> CmdResult<Vec<Identity>> {
    Ok(state.keychain.identities()?)
}

#[tauri::command(async)]
pub fn identity_save(
    state: State<'_, AppState>,
    id: Option<String>,
    draft: IdentityDraft,
    password: SecretChange,
) -> CmdResult<Identity> {
    Ok(state.keychain.save_identity(id, draft, password)?)
}

#[tauri::command(async)]
pub fn identity_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.keychain.delete_identity(&id)?)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn instala_chave_uma_vez_e_preserva_as_outras() {
        let home = std::env::temp_dir().join(format!("kestrel-ak-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(home.join(".ssh")).unwrap();
        let file = home.join(".ssh/authorized_keys");
        std::fs::write(&file, "ssh-ed25519 ANTIGA sem-quebra").unwrap();
        let script = install_script("ssh-ed25519 NOVA d'agua $(touch /tmp/x)");
        for _ in 0..2 {
            let ok = std::process::Command::new("sh")
                .args(["-c", &script])
                .env("HOME", &home)
                .status()
                .unwrap();
            assert!(ok.success());
        }
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "ssh-ed25519 ANTIGA sem-quebra\nssh-ed25519 NOVA d'agua $(touch /tmp/x)\n"
        );
        let _ = std::fs::remove_dir_all(home);
    }
}
