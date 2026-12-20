use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    /// Segundos desde a época Unix.
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
}

/// Um nome vindo do servidor só pode ser usado para criar arquivos se for um
/// componente simples. Evita que `../../.bashrc` escape da pasta escolhida.
pub fn is_safe_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0'])
}

/// Último componente de um caminho remoto.
pub fn base_name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

/// Pasta que contém o caminho.
pub fn parent_of(path: &str) -> &str {
    match path.trim_end_matches('/').rsplit_once('/') {
        Some(("", _)) | None => "/",
        Some((dir, _)) => dir,
    }
}

/// Junta um diretório remoto e um nome usando sempre `/` (SFTP é POSIX).
pub fn join_remote(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// Ordena: diretórios primeiro, depois por nome sem diferenciar maiúsculas.
pub fn sort_entries(entries: &mut [RemoteEntry]) {
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn junta_caminhos() {
        assert_eq!(join_remote("/", "etc"), "/etc");
        assert_eq!(join_remote("/home/a", "x.txt"), "/home/a/x.txt");
    }

    #[test]
    fn nomes_perigosos_sao_recusados() {
        for bad in ["", ".", "..", "../x", "a/b", "a\\b"] {
            assert!(!is_safe_name(bad), "{bad}");
        }
        assert!(is_safe_name("..oculto"));
        assert_eq!(base_name("/a/b/"), "b");
        assert_eq!(parent_of("/a"), "/");
        assert_eq!(parent_of("/a/b"), "/a");
    }
}
