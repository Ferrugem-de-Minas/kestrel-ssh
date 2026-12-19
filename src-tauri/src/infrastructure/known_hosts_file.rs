//! known_hosts no formato do OpenSSH (`padrão algoritmo base64`),
//! num arquivo próprio do app, para não mexer no ~/.ssh do usuário.

use std::{fs, io::Write, path::PathBuf, sync::Mutex};

use crate::application::ports::KnownHostsStore;
use crate::domain::{
    known_host::{HostKey, KnownHost},
    AppError, AppResult,
};

pub struct KnownHostsFile {
    path: PathBuf,
    lock: Mutex<()>,
}

impl KnownHostsFile {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            lock: Mutex::new(()),
        }
    }

    fn read(&self) -> AppResult<Vec<KnownHost>> {
        if !self.path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&self.path).map_err(AppError::storage)?;
        Ok(raw.lines().filter_map(parse_line).collect())
    }
}

/// Converte uma linha em entrada. Ignora comentários, linhas com hash (`|1|`)
/// e chaves que não conseguimos ler.
fn parse_line(line: &str) -> Option<KnownHost> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') || line.starts_with('|') || line.starts_with('@') {
        return None;
    }
    let mut parts = line.split_whitespace();
    let pattern = parts.next()?.to_string();
    let algorithm = parts.next()?.to_string();
    let data = parts.next()?;
    let openssh = format!("{algorithm} {data}");
    let key = russh::keys::PublicKey::from_openssh(&openssh).ok()?;
    Some(KnownHost {
        pattern,
        key: HostKey {
            algorithm,
            openssh,
            fingerprint: key.fingerprint(russh::keys::HashAlg::Sha256).to_string(),
        },
    })
}

impl KnownHostsStore for KnownHostsFile {
    fn list(&self) -> AppResult<Vec<KnownHost>> {
        let _g = self.lock.lock().unwrap();
        self.read()
    }

    fn add(&self, pattern: &str, key: &HostKey) -> AppResult<()> {
        let _g = self.lock.lock().unwrap();
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir).map_err(AppError::storage)?;
        }
        let mut f = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .map_err(AppError::storage)?;
        writeln!(f, "{pattern} {}", key.openssh).map_err(AppError::storage)
    }

    fn remove(&self, pattern: &str, fingerprint: &str) -> AppResult<()> {
        let _g = self.lock.lock().unwrap();
        if !self.path.exists() {
            return Ok(());
        }
        let raw = fs::read_to_string(&self.path).map_err(AppError::storage)?;
        let kept: Vec<&str> = raw
            .lines()
            .filter(|l| match parse_line(l) {
                Some(k) => !(k.pattern == pattern && k.key.fingerprint == fingerprint),
                None => true,
            })
            .collect();
        let mut out = kept.join("\n");
        if !out.is_empty() {
            out.push('\n');
        }
        fs::write(&self.path, out).map_err(AppError::storage)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Chave ed25519 pública de exemplo.
    const KEY: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGti2hCc1W+OGaTalIb0CgWDY+rKvou+FYSado7Z6jSR";

    #[test]
    fn adiciona_lista_e_remove() {
        let path = std::env::temp_dir().join(format!("kh-{}", uuid::Uuid::new_v4()));
        let store = KnownHostsFile::new(&path);
        let parsed = parse_line(&format!("x {KEY}")).unwrap();
        store.add("[a.com]:2222", &parsed.key).unwrap();
        let list = store.list().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].pattern, "[a.com]:2222");
        assert!(list[0].key.fingerprint.starts_with("SHA256:"));
        store
            .remove("[a.com]:2222", &list[0].key.fingerprint)
            .unwrap();
        assert!(store.list().unwrap().is_empty());
        let _ = fs::remove_file(path);
    }
}
