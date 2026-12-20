use std::{fs::Metadata, path::Path, time::UNIX_EPOCH};

use async_trait::async_trait;
use tokio::fs;

use crate::application::ports::{FileSystem, Reader, Writer};
use crate::domain::{
    sftp::{base_name, join_remote, sort_entries, RemoteEntry},
    AppError, AppResult,
};

/// Os arquivos deste computador, com a mesma interface do SFTP.
pub struct LocalFs;

fn entry(path: String, name: String, meta: &Metadata, is_symlink: bool) -> RemoteEntry {
    RemoteEntry {
        path,
        name,
        is_dir: meta.is_dir(),
        is_symlink,
        size: meta.len(),
        modified: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs()),
        permissions: mode(meta),
    }
}

#[cfg(unix)]
fn mode(meta: &Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(meta.permissions().mode())
}

#[cfg(not(unix))]
fn mode(_: &Metadata) -> Option<u32> {
    None
}

#[async_trait]
impl FileSystem for LocalFs {
    async fn home_dir(&self) -> AppResult<String> {
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_else(|_| "/".into());
        Ok(home.replace('\\', "/"))
    }

    async fn list_dir(&self, path: &str) -> AppResult<Vec<RemoteEntry>> {
        // No Windows, `C:` sozinho seria a pasta atual do disco.
        let dir = if path.ends_with(':') {
            format!("{path}/")
        } else {
            path.to_string()
        };
        let mut reader = fs::read_dir(&dir).await.map_err(AppError::storage)?;
        let mut entries = Vec::new();
        while let Some(e) = reader.next_entry().await.map_err(AppError::storage)? {
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(link) = e.metadata().await else {
                continue;
            };
            let is_symlink = link.file_type().is_symlink();
            let meta = match is_symlink {
                true => fs::metadata(e.path()).await.unwrap_or(link),
                false => link,
            };
            entries.push(entry(join_remote(path, &name), name, &meta, is_symlink));
        }
        sort_entries(&mut entries);
        Ok(entries)
    }

    async fn stat(&self, path: &str) -> AppResult<RemoteEntry> {
        let meta = fs::metadata(path).await.map_err(AppError::storage)?;
        Ok(entry(path.into(), base_name(path).into(), &meta, false))
    }

    async fn mkdir(&self, path: &str) -> AppResult<()> {
        fs::create_dir(path).await.map_err(AppError::storage)
    }

    async fn rename(&self, from: &str, to: &str) -> AppResult<()> {
        // O `rename` do sistema apagaria o destino sem avisar; o do SFTP recusa.
        if fs::symlink_metadata(Path::new(to)).await.is_ok() {
            return Err(AppError::validation(crate::i18n::tr(
                "Já existe um item com esse nome",
                "An item with this name already exists",
            )));
        }
        fs::rename(from, to).await.map_err(AppError::storage)
    }

    async fn remove_file(&self, path: &str) -> AppResult<()> {
        fs::remove_file(path).await.map_err(AppError::storage)
    }

    async fn remove_dir(&self, path: &str) -> AppResult<()> {
        fs::remove_dir(path).await.map_err(AppError::storage)
    }

    #[cfg(unix)]
    async fn set_mode(&self, path: &str, mode: u32) -> AppResult<()> {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
            .await
            .map_err(AppError::storage)
    }

    #[cfg(not(unix))]
    async fn set_mode(&self, _: &str, _: u32) -> AppResult<()> {
        Ok(())
    }

    async fn open_read(&self, path: &str) -> AppResult<Reader> {
        Ok(Box::new(
            fs::File::open(path).await.map_err(AppError::storage)?,
        ))
    }

    async fn open_write(&self, path: &str) -> AppResult<Writer> {
        Ok(Box::new(
            fs::File::create(path).await.map_err(AppError::storage)?,
        ))
    }
}
