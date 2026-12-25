//! Onde os cofres de equipe ficam: uma pasta qualquer ou um repositório Git.

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::application::{
    connection_service::expand_home,
    ports::{Pushed, TeamFiles, TeamStore},
};
use crate::domain::{team::TeamLocation, AppError, AppResult};

/// Subpasta do cofre, para ele poder morar junto de outras coisas.
const FOLDER: &str = "kestrel-team";
const ITEMS: &str = "items";
/// Um item cifrado tem poucos KB; nada aqui chega perto disto.
const MAX_FILE: u64 = 4 * 1024 * 1024;

pub struct TeamDirs {
    /// Clones dos repositórios. São só do Kestrel, então podem ser refeitos.
    clones: PathBuf,
}

impl TeamDirs {
    pub fn new(clones: impl Into<PathBuf>) -> Self {
        Self {
            clones: clones.into(),
        }
    }

    fn clone_dir(&self, team_id: &str) -> AppResult<PathBuf> {
        if !is_name(team_id) {
            return Err(AppError::validation(crate::i18n::tr(
                "Identificador inválido",
                "Invalid identifier",
            )));
        }
        Ok(self.clones.join(team_id))
    }

    /// Deixa o clone igual ao servidor.
    fn refresh(&self, team_id: &str, url: &str) -> AppResult<PathBuf> {
        let dir = self.clone_dir(team_id)?;
        if !dir.join(".git").is_dir() {
            fs::create_dir_all(&self.clones).map_err(AppError::storage)?;
            let _ = fs::remove_dir_all(&dir);
            let to = dir.to_string_lossy().into_owned();
            git(
                &self.clones,
                &["clone", "-q", "--depth", "1", "--", url, &to],
            )?;
        } else {
            // O clone de um repositório vazio não sabe que branches acompanhar.
            let all = "+refs/heads/*:refs/remotes/origin/*";
            git(&dir, &["fetch", "-q", "--depth", "1", "origin", all])?;
        }
        let branch = git(&dir, &["symbolic-ref", "--short", "HEAD"])?;
        let theirs = format!("refs/remotes/origin/{}", branch.trim());
        // Um repositório recém-criado ainda não tem nenhum commit.
        if git(&dir, &["rev-parse", "-q", "--verify", &theirs]).is_ok() {
            git(&dir, &["reset", "-q", "--hard", &theirs])?;
        }
        git(&dir, &["clean", "-q", "-fdx"])?;
        Ok(dir)
    }
}

impl TeamStore for TeamDirs {
    fn pull(&self, team_id: &str, location: &TeamLocation) -> AppResult<TeamFiles> {
        match location {
            TeamLocation::Folder { path } => read(&folder(path)?),
            TeamLocation::Git { url } => read(&self.refresh(team_id, url)?),
        }
    }

    fn push(
        &self,
        team_id: &str,
        location: &TeamLocation,
        seen: &TeamFiles,
        changes: &TeamFiles,
    ) -> AppResult<Pushed> {
        match location {
            TeamLocation::Folder { path } => {
                let root = folder(path)?;
                let now = read(&root)?;
                if changes.keys().any(|k| now.get(k) != seen.get(k)) {
                    return Ok(Pushed::Raced);
                }
                write(&root, changes)?;
            }
            TeamLocation::Git { .. } => {
                let dir = self.clone_dir(team_id)?;
                write(&dir, changes)?;
                git(&dir, &["add", "-A", "--", FOLDER])?;
                let mut commit = vec!["-c", "commit.gpgsign=false"];
                // Sem nome configurado no Git, o commit nem aconteceria.
                if git(&dir, &["config", "user.email"]).is_err() {
                    commit.extend([
                        "-c",
                        "user.name=Kestrel",
                        "-c",
                        "user.email=kestrel@localhost",
                    ]);
                }
                commit.extend(["commit", "-q", "-m", "chore: update the Kestrel vault"]);
                git(&dir, &commit)?;
                if let Err(e) = git(&dir, &["push", "-q", "origin", "HEAD"]) {
                    let text = e.to_string();
                    let raced = [
                        "[rejected]",
                        "fetch first",
                        "non-fast-forward",
                        "cannot lock ref",
                    ];
                    if raced.iter().any(|r| text.contains(r)) {
                        return Ok(Pushed::Raced);
                    }
                    return Err(e);
                }
            }
        }
        Ok(Pushed::Done)
    }

    fn forget(&self, team_id: &str) -> AppResult<()> {
        let dir = self.clone_dir(team_id)?;
        if dir.exists() {
            fs::remove_dir_all(dir).map_err(AppError::storage)?;
        }
        Ok(())
    }
}

/// Uma pasta que não existe é um disco fora do ar, e não um cofre vazio.
fn folder(path: &str) -> AppResult<PathBuf> {
    let dir = PathBuf::from(expand_home(path));
    if dir.is_absolute() && dir.is_dir() {
        return Ok(dir);
    }
    Err(AppError::validation(crate::trf!(
        "A pasta {path} não está acessível",
        "The folder {path} is not accessible"
    )))
}

fn is_name(s: &str) -> bool {
    (1..=80).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Só arquivos comuns com nome de item: links e cópias de conflito ficam de fora.
fn read(root: &Path) -> AppResult<TeamFiles> {
    let base = root.join(FOLDER);
    let mut files = TeamFiles::new();
    let mut add = |name: String, path: &Path| -> AppResult<()> {
        let Ok(meta) = fs::symlink_metadata(path) else {
            return Ok(());
        };
        if meta.is_file() && meta.len() <= MAX_FILE {
            files.insert(name, fs::read_to_string(path).map_err(AppError::storage)?);
        }
        Ok(())
    };
    add("vault.json".into(), &base.join("vault.json"))?;
    let items = match fs::read_dir(base.join(ITEMS)) {
        Ok(list) => list,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(files),
        Err(e) => return Err(AppError::storage(e)),
    };
    for entry in items {
        let entry = entry.map_err(AppError::storage)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.strip_suffix(".json").is_some_and(is_name) {
            add(format!("{ITEMS}/{name}"), &entry.path())?;
        }
    }
    Ok(files)
}

fn write(root: &Path, changes: &TeamFiles) -> AppResult<()> {
    let base = root.join(FOLDER);
    fs::create_dir_all(base.join(ITEMS)).map_err(AppError::storage)?;
    // O cofre primeiro: ele guarda também as chaves antigas, então parar no meio
    // de uma troca de senha não deixa nenhum arquivo sem chave.
    let mut order: Vec<_> = changes.iter().collect();
    order.sort_by_key(|(name, _)| *name != "vault.json");
    for (name, text) in order {
        let path = base.join(name);
        // Quem lê no meio encontra o arquivo antigo inteiro, nunca metade do novo.
        let tmp = path.with_extension("tmp");
        fs::write(&tmp, text).map_err(AppError::storage)?;
        fs::rename(&tmp, &path).map_err(AppError::storage)?;
    }
    Ok(())
}

fn git(dir: &Path, args: &[&str]) -> AppResult<String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir)
        .args(args)
        .env("LC_ALL", "C")
        // O app não tem terminal onde responder: sem login salvo, é erro.
        .env("GIT_TERMINAL_PROMPT", "0")
        // Uma conexão parada desiste, em vez de segurar a sincronização.
        .env("GIT_HTTP_LOW_SPEED_LIMIT", "100")
        .env("GIT_HTTP_LOW_SPEED_TIME", "30")
        .stdin(Stdio::null());
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        cmd.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=15",
        );
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let out = cmd.output().map_err(|e| {
        AppError::validation(crate::trf!(
            "Não consegui rodar o git: {e}",
            "Couldn't run git: {e}"
        ))
    })?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let text = String::from_utf8_lossy(&out.stderr);
    Err(AppError::validation(format!(
        "git: {}",
        hide_login(text.trim())
    )))
}

/// `https://user:token@host` aparece nas mensagens do git.
fn hide_login(text: &str) -> String {
    text.split_inclusive(char::is_whitespace)
        .map(|word| match (word.find("://"), word.rfind('@')) {
            (Some(a), Some(b)) if b > a => format!("{}…{}", &word[..a + 3], &word[b..]),
            _ => word.to_string(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kestrel-team-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn files(list: &[(&str, &str)]) -> TeamFiles {
        list.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect()
    }

    fn two_people(here: &TeamLocation, a: &TeamDirs, b: &TeamDirs) {
        let none = a.pull("t", here).unwrap();
        assert!(none.is_empty());
        let first = files(&[("vault.json", "v"), ("items/h-1.json", "um")]);
        assert_eq!(a.push("t", here, &none, &first).unwrap(), Pushed::Done);
        let seen = b.pull("t", here).unwrap();
        assert_eq!(seen, first);
        // Os dois leram a mesma versão; só o primeiro grava.
        let two = files(&[("items/h-1.json", "dois")]);
        assert_eq!(a.pull("t", here).unwrap(), first);
        assert_eq!(a.push("t", here, &first, &two).unwrap(), Pushed::Done);
        let three = files(&[("items/h-1.json", "três")]);
        assert_eq!(b.push("t", here, &seen, &three).unwrap(), Pushed::Raced);
        assert_eq!(b.pull("t", here).unwrap()["items/h-1.json"], "dois");
    }

    #[test]
    fn numa_pasta() {
        let dir = temp();
        let here = TeamLocation::Folder {
            path: dir.to_string_lossy().into_owned(),
        };
        let store = TeamDirs::new(dir.join("clones"));
        two_people(&here, &store, &store);
        // Cópias de conflito e links não são itens.
        fs::write(dir.join("kestrel-team/items/h-1 (conflict).json"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hostname", dir.join("kestrel-team/items/h-2.json"))
            .unwrap();
        assert_eq!(store.pull("t", &here).unwrap().len(), 2);
        fs::remove_dir_all(&dir).unwrap();
        assert!(store.pull("t", &here).is_err());
    }

    #[test]
    fn num_repositorio_git() {
        let dir = temp();
        git(&dir, &["init", "-q", "--bare", "repo.git"]).unwrap();
        let here = TeamLocation::Git {
            url: dir.join("repo.git").to_string_lossy().into_owned(),
        };
        let (a, b) = (TeamDirs::new(dir.join("a")), TeamDirs::new(dir.join("b")));
        two_people(&here, &a, &b);
        let seen = b.pull("t", &here).unwrap();
        let four = files(&[("items/h-1.json", "quatro")]);
        assert_eq!(b.push("t", &here, &seen, &four).unwrap(), Pushed::Done);
        assert_eq!(a.pull("t", &here).unwrap()["items/h-1.json"], "quatro");
        a.forget("t").unwrap();
        assert!(!dir.join("a/t").exists());
        assert!(a.forget("../b").is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn esconde_o_login_da_url() {
        assert_eq!(
            hide_login("fatal: 'https://ana:tok@git.example.com/x' not found"),
            "fatal: 'https://…@git.example.com/x' not found"
        );
    }
}
