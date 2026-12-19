use async_trait::async_trait;
use russh::{client, Channel};
use russh_sftp::client::SftpSession;
use tokio::io::AsyncWriteExt;

use crate::application::ports::SftpClient;
use crate::domain::{
    sftp::{join_remote, sort_entries, RemoteEntry},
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

#[async_trait]
impl SftpClient for RusshSftp {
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
                let meta = e.metadata();
                Some(RemoteEntry {
                    path: join_remote(path, &name),
                    name,
                    is_dir: meta.is_dir(),
                    is_symlink: meta.is_symlink(),
                    size: meta.size.unwrap_or(0),
                    modified: meta.mtime.map(u64::from),
                    permissions: meta.permissions,
                })
            })
            .collect();
        sort_entries(&mut entries);
        Ok(entries)
    }

    async fn download(&self, remote: &str, local: &str) -> AppResult<u64> {
        let mut src = self.session.open(remote).await.map_err(AppError::sftp)?;
        let mut dst = tokio::fs::File::create(local)
            .await
            .map_err(AppError::storage)?;
        let n = tokio::io::copy(&mut src, &mut dst)
            .await
            .map_err(AppError::sftp)?;
        dst.flush().await.map_err(AppError::storage)?;
        Ok(n)
    }

    async fn upload(&self, local: &str, remote: &str) -> AppResult<u64> {
        let mut src = tokio::fs::File::open(local)
            .await
            .map_err(AppError::storage)?;
        let mut dst = self.session.create(remote).await.map_err(AppError::sftp)?;
        let n = tokio::io::copy(&mut src, &mut dst)
            .await
            .map_err(AppError::sftp)?;
        dst.shutdown().await.map_err(AppError::sftp)?;
        Ok(n)
    }

    async fn mkdir(&self, path: &str) -> AppResult<()> {
        self.session.create_dir(path).await.map_err(AppError::sftp)
    }

    async fn remove(&self, path: &str, is_dir: bool) -> AppResult<()> {
        if is_dir {
            self.session.remove_dir(path).await.map_err(AppError::sftp)
        } else {
            self.session.remove_file(path).await.map_err(AppError::sftp)
        }
    }
}
