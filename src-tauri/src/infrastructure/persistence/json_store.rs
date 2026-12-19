use serde::{de::DeserializeOwned, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};

use crate::domain::{AppError, AppResult};

/// Coleção persistida num arquivo JSON, com escrita atômica
/// (grava num arquivo temporário e renomeia), para não corromper
/// os dados se o app fechar no meio da gravação.
pub struct JsonCollection<T> {
    path: PathBuf,
    items: Mutex<Vec<T>>,
}

impl<T: Serialize + DeserializeOwned + Clone> JsonCollection<T> {
    pub fn open(path: impl Into<PathBuf>) -> AppResult<Self> {
        let path = path.into();
        let items = if path.exists() {
            let raw = fs::read_to_string(&path).map_err(AppError::storage)?;
            if raw.trim().is_empty() {
                Vec::new()
            } else {
                serde_json::from_str(&raw).map_err(AppError::storage)?
            }
        } else {
            Vec::new()
        };
        Ok(Self {
            path,
            items: Mutex::new(items),
        })
    }

    pub fn all(&self) -> Vec<T> {
        self.items.lock().unwrap().clone()
    }

    /// Aplica uma alteração e grava. Se a gravação falhar, o estado em memória não muda.
    pub fn mutate(&self, f: impl FnOnce(&mut Vec<T>)) -> AppResult<()> {
        let mut guard = self.items.lock().unwrap();
        let mut next = guard.clone();
        f(&mut next);
        write_atomic(&self.path, &next)?;
        *guard = next;
        Ok(())
    }
}

fn write_atomic<T: Serialize>(path: &Path, value: &T) -> AppResult<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(AppError::storage)?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_vec_pretty(value).map_err(AppError::storage)?;
    {
        let mut f = fs::File::create(&tmp).map_err(AppError::storage)?;
        f.write_all(&json).map_err(AppError::storage)?;
        f.sync_all().map_err(AppError::storage)?;
    }
    fs::rename(&tmp, path).map_err(AppError::storage)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grava_e_reabre() {
        let dir = std::env::temp_dir().join(format!("kestrel-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("x.json");
        let c: JsonCollection<String> = JsonCollection::open(&path).unwrap();
        c.mutate(|v| v.push("a".into())).unwrap();
        let again: JsonCollection<String> = JsonCollection::open(&path).unwrap();
        assert_eq!(again.all(), vec!["a".to_string()]);
        let _ = fs::remove_dir_all(dir);
    }
}
