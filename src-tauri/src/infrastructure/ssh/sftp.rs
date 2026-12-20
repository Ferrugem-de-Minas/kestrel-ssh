use async_trait::async_trait;
use russh::{client, Channel};
use russh_sftp::{client::SftpSession, protocol::FileAttributes};

use crate::application::ports::{FileSystem, Reader, Writer};
use crate::domain::{
    sftp::{base_name, join_remote, sort_entries, RemoteEntry},
    AppError, AppResult,
};

pub struct RusshSftp {
    session: SftpSession,
}

impl RusshSftp {
    pub async fn start(channel: Channel<client::Msg>) -> AppResult<Self> {
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(AppError::sftp)?;
        let session = SftpSession::new(channel.into_stream())
            .await
            .map_err(AppError::sftp)?;
        Ok(Self { session })
    }
}

fn entry(path: String, name: String, meta: &FileAttributes) -> RemoteEntry {
    RemoteEntry {
        path,
        name,
        is_dir: meta.is_dir(),
        is_symlink: meta.is_symlink(),
        size: meta.size.unwrap_or(0),
        modified: meta.mtime.map(u64::from),
        permissions: meta.permissions,
    }
}

#[async_trait]
impl FileSystem for RusshSftp {
    async fn home_dir(&self) -> AppResult<String> {
        let p = self
            .session
            .canonicalize(".")
            .await
            .map_err(AppError::sftp)?;
        Ok(p.to_string())
    }

    async fn list_dir(&self, path: &str) -> AppResult<Vec<RemoteEntry>> {
        let dir = self.session.read_dir(path).await.map_err(AppError::sftp)?;
        let mut entries: Vec<RemoteEntry> = dir
            .filter_map(|e| {
                let name = e.file_name().to_string();
                if name == "." || name == ".." {
                    return None;
                }
                Some(entry(join_remote(path, &name), name, &e.metadata()))
            })
            .collect();
        // A listagem descreve o link; o que interessa é para onde ele aponta.
        for e in entries.iter_mut().filter(|e| e.is_symlink) {
            if let Ok(meta) = self.session.metadata(e.path.as_str()).await {
                e.is_dir = meta.is_dir();
                e.size = meta.size.unwrap_or(0);
            }
        }
        sort_entries(&mut entries);
        Ok(entries)
    }

    async fn stat(&self, path: &str) -> AppResult<RemoteEntry> {
        let meta = self.session.metadata(path).await.map_err(AppError::sftp)?;
        Ok(entry(path.to_string(), base_name(path).to_string(), &meta))
    }

    async fn mkdir(&self, path: &str) -> AppResult<()> {
        self.session.create_dir(path).await.map_err(AppError::sftp)
    }

    async fn rename(&self, from: &str, to: &str) -> AppResult<()> {
        self.session.rename(from, to).await.map_err(AppError::sftp)
    }

    async fn remove_file(&self, path: &str) -> AppResult<()> {
        self.session.remove_file(path).await.map_err(AppError::sftp)
    }

    async fn remove_dir(&self, path: &str) -> AppResult<()> {
        self.session.remove_dir(path).await.map_err(AppError::sftp)
    }

    async fn set_mode(&self, path: &str, mode: u32) -> AppResult<()> {
        // `empty` e não `default`: só a permissão pode mudar.
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(mode);
        self.session
            .set_metadata(path, attrs)
            .await
            .map_err(AppError::sftp)
    }

    async fn open_read(&self, path: &str) -> AppResult<Reader> {
        let f = self.session.open(path).await.map_err(AppError::sftp)?;
        Ok(Box::new(f))
    }

    async fn open_write(&self, path: &str) -> AppResult<Writer> {
        let f = self.session.create(path).await.map_err(AppError::sftp)?;
        Ok(Box::new(f))
    }
}
