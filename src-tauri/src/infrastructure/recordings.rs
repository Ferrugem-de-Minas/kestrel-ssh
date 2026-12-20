use std::{fs, io::Write, path::PathBuf};

use crate::application::ports::RecordingStore;
use crate::domain::{AppError, AppResult};

/// Uma gravação por arquivo, legível só pelo usuário.
pub struct RecordingDir {
    dir: PathBuf,
}

impl RecordingDir {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    fn path(&self, id: &str) -> AppResult<PathBuf> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(AppError::validation(crate::i18n::tr(
                "Identificador inválido",
                "Invalid identifier",
            )));
        }
        Ok(self.dir.join(format!("{id}.log")))
    }
}

impl RecordingStore for RecordingDir {
    fn create(&self, id: &str) -> AppResult<Box<dyn Write + Send>> {
        let path = self.path(id)?;
        fs::create_dir_all(&self.dir).map_err(AppError::storage)?;
        Ok(Box::new(create_private(&path).map_err(AppError::storage)?))
    }

    fn read(&self, id: &str) -> AppResult<Vec<u8>> {
        fs::read(self.path(id)?).map_err(AppError::storage)
    }

    fn delete(&self, id: &str) -> AppResult<()> {
        match fs::remove_file(self.path(id)?) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(AppError::storage(e)),
            _ => Ok(()),
        }
    }
}

/// Cria (ou zera) um arquivo com permissão 0600.
pub fn create_private(path: &std::path::Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
