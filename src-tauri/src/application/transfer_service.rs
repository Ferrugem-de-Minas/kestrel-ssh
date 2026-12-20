use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::{
    ports::FileSystem,
    session_service::{Endpoint, SessionService},
};
use crate::domain::{
    session::SessionId,
    sftp::{base_name, is_safe_name, join_remote, parent_of, RemoteEntry},
    AppError, AppResult,
};

const CHUNK: usize = 256 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);
/// Arquivos maiores não abrem no editor embutido.
const MAX_TEXT: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub file: String,
    pub transferred: u64,
    pub total: u64,
    pub files_done: usize,
    pub files_total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferSummary {
    pub files: usize,
    pub bytes: u64,
    /// Itens que não dá para copiar (links para pastas, nomes inválidos).
    pub skipped: usize,
}

pub trait TransferSink: Send + Sync {
    fn on_progress(&self, p: TransferProgress);
}

/// Um passo da cópia, já com os caminhos de origem e destino.
struct Step {
    from: String,
    to: String,
    is_dir: bool,
    size: u64,
    mode: Option<u32>,
}

/// Copia arquivos e pastas entre quaisquer dois lugares: este computador e servidores.
pub struct TransferService {
    sessions: Arc<SessionService>,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl TransferService {
    pub fn new(sessions: Arc<SessionService>) -> Self {
        Self {
            sessions,
            cancels: Mutex::default(),
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(flag) = self.cancels.lock().unwrap().get(id) {
            flag.store(true, Ordering::Relaxed);
        }
    }

    pub async fn copy(
        &self,
        id: &str,
        from: Option<&SessionId>,
        paths: &[String],
        to: Option<&SessionId>,
        dest_dir: &str,
        sink: &dyn TransferSink,
    ) -> AppResult<TransferSummary> {
        let src = self.sessions.endpoint(from).await?;
        let dst = self.sessions.endpoint(to).await?;
        let cancel = Arc::new(AtomicBool::new(false));
        self.cancels
            .lock()
            .unwrap()
            .insert(id.to_string(), cancel.clone());
        let result = copy_all(&src, paths, &dst, dest_dir, &cancel, sink).await;
        self.cancels.lock().unwrap().remove(id);
        result
    }
}

async fn copy_all(
    src: &Endpoint,
    paths: &[String],
    dst: &Endpoint,
    dest_dir: &str,
    cancel: &AtomicBool,
    sink: &dyn TransferSink,
) -> AppResult<TransferSummary> {
    let mut skipped = 0;
    let mut steps = Vec::new();
    for path in paths {
        let root = src.fs.stat(path).await?;
        if src.machine == dst.machine {
            // Abrir o destino para escrita zeraria a própria origem.
            if parent_of(path) == dest_dir.trim_end_matches('/')
                || join_remote(dest_dir, base_name(path)) == *path
            {
                return Err(AppError::validation(crate::i18n::tr(
                    "A origem e o destino são a mesma pasta",
                    "The source and destination are the same folder",
                )));
            }
            if root.is_dir && format!("{dest_dir}/").starts_with(&format!("{path}/")) {
                return Err(AppError::validation(crate::i18n::tr(
                    "Não dá para copiar uma pasta para dentro dela mesma",
                    "A folder can't be copied into itself",
                )));
            }
        }
        plan(
            &*src.fs,
            root,
            path,
            dest_dir,
            cancel,
            &mut steps,
            &mut skipped,
        )
        .await?;
    }

    let files_total = steps.iter().filter(|s| !s.is_dir).count();
    let mut progress = TransferProgress {
        file: String::new(),
        transferred: 0,
        total: steps.iter().map(|s| s.size).sum(),
        files_done: 0,
        files_total,
    };
    let mut last = Instant::now();

    for step in &steps {
        check(cancel)?;
        if step.is_dir {
            // Só cria se ainda não existe; copiar por cima de uma pasta junta os conteúdos.
            if !dst.fs.stat(&step.to).await.is_ok_and(|e| e.is_dir) {
                dst.fs.mkdir(&step.to).await?;
            }
            continue;
        }
        progress.file = base_name(&step.from).to_string();
        sink.on_progress(progress.clone());
        let copied = copy_file(src, dst, step, cancel, |n| {
            progress.transferred += n;
            if last.elapsed() >= PROGRESS_INTERVAL {
                last = Instant::now();
                sink.on_progress(progress.clone());
            }
        })
        .await;
        if let Err(e) = copied {
            // Não deixa um arquivo pela metade com cara de inteiro.
            let _ = dst.fs.remove_file(&step.to).await;
            return Err(e);
        }
        if let Some(mode) = step.mode {
            let _ = dst.fs.set_mode(&step.to, mode & 0o777).await;
        }
        progress.files_done += 1;
    }
    sink.on_progress(progress.clone());
    Ok(TransferSummary {
        files: progress.files_done,
        bytes: progress.transferred,
        skipped,
    })
}

fn check(cancel: &AtomicBool) -> AppResult<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    Ok(())
}

/// Percorre a origem e lista o que criar no destino, pastas antes do conteúdo.
async fn plan(
    fs: &dyn FileSystem,
    root: RemoteEntry,
    root_path: &str,
    dest_dir: &str,
    cancel: &AtomicBool,
    steps: &mut Vec<Step>,
    skipped: &mut usize,
) -> AppResult<()> {
    let name = base_name(root_path).to_string();
    let mut stack = vec![(
        root,
        root_path.to_string(),
        name,
        dest_dir.to_string(),
        true,
    )];
    while let Some((entry, from, name, dir, is_root)) = stack.pop() {
        check(cancel)?;
        // O nome vem do servidor: `../x` não pode escapar da pasta de destino.
        // Links para pastas não são seguidos, para não entrar em ciclos.
        if !is_safe_name(&name) || (entry.is_dir && entry.is_symlink && !is_root) {
            *skipped += 1;
            continue;
        }
        let to = join_remote(&dir, &name);
        if entry.is_dir {
            for child in fs.list_dir(&from).await? {
                let (path, name) = (child.path.clone(), child.name.clone());
                stack.push((child, path, name, to.clone(), false));
            }
        }
        steps.push(Step {
            from,
            to,
            is_dir: entry.is_dir,
            size: if entry.is_dir { 0 } else { entry.size },
            mode: entry.permissions,
        });
    }
    Ok(())
}

async fn copy_file(
    src: &Endpoint,
    dst: &Endpoint,
    step: &Step,
    cancel: &AtomicBool,
    mut on_bytes: impl FnMut(u64),
) -> AppResult<()> {
    let fail = |e: std::io::Error| AppError::sftp(format!("{}: {e}", base_name(&step.from)));
    let mut reader = src.fs.open_read(&step.from).await?;
    let mut writer = dst.fs.open_write(&step.to).await?;
    let mut buf = vec![0u8; CHUNK];
    loop {
        check(cancel)?;
        let n = reader.read(&mut buf).await.map_err(fail)?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n]).await.map_err(fail)?;
        on_bytes(n as u64);
    }
    writer.flush().await.map_err(fail)?;
    writer.shutdown().await.map_err(fail)
}

/// Apaga um arquivo ou uma pasta com tudo dentro. Links são apagados, não seguidos.
pub async fn remove_tree(fs: &dyn FileSystem, path: &str) -> AppResult<()> {
    let root = fs.stat(path).await;
    // `stat` segue links; um link quebrado falha aqui e é apagado como arquivo.
    let is_link = fs
        .list_dir(parent_of(path))
        .await
        .ok()
        .and_then(|l| l.into_iter().find(|e| e.name == base_name(path)))
        .is_some_and(|e| e.is_symlink);
    if is_link || !root.is_ok_and(|e| e.is_dir) {
        return fs.remove_file(path).await;
    }
    let mut pending = vec![path.to_string()];
    let mut dirs = Vec::new();
    while let Some(dir) = pending.pop() {
        for e in fs.list_dir(&dir).await? {
            if e.is_dir && !e.is_symlink {
                pending.push(e.path);
            } else {
                fs.remove_file(&e.path).await?;
            }
        }
        dirs.push(dir);
    }
    for dir in dirs.iter().rev() {
        fs.remove_dir(dir).await?;
    }
    Ok(())
}

pub async fn read_text(fs: &dyn FileSystem, path: &str) -> AppResult<String> {
    let too_big = || {
        AppError::validation(crate::i18n::tr(
            "O arquivo é grande demais para o editor (limite de 2 MB)",
            "The file is too large for the editor (2 MB limit)",
        ))
    };
    if fs.stat(path).await?.size > MAX_TEXT {
        return Err(too_big());
    }
    let mut bytes = Vec::new();
    // Arquivos de /proc dizem ter tamanho 0: o limite vale também na leitura.
    fs.open_read(path)
        .await?
        .take(MAX_TEXT + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(AppError::sftp)?;
    if bytes.len() as u64 > MAX_TEXT {
        return Err(too_big());
    }
    String::from_utf8(bytes).map_err(|_| {
        AppError::validation(crate::i18n::tr(
            "Este arquivo não é texto UTF-8",
            "This file is not UTF-8 text",
        ))
    })
}

pub async fn write_text(fs: &dyn FileSystem, path: &str, text: &str) -> AppResult<()> {
    let mut w = fs.open_write(path).await?;
    w.write_all(text.as_bytes()).await.map_err(AppError::sftp)?;
    w.flush().await.map_err(AppError::sftp)?;
    w.shutdown().await.map_err(AppError::sftp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infrastructure::local_fs::LocalFs;
    use std::fs;

    struct Quiet;
    impl TransferSink for Quiet {
        fn on_progress(&self, _: TransferProgress) {}
    }

    fn endpoint(machine: &str) -> Endpoint {
        Endpoint {
            fs: Arc::new(LocalFs),
            machine: machine.into(),
        }
    }

    #[tokio::test]
    async fn copia_pasta_inteira_e_apaga() {
        let dir = std::env::temp_dir().join(format!("kestrel-tr-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("a/sub")).unwrap();
        fs::create_dir_all(dir.join("b")).unwrap();
        fs::write(dir.join("a/um.txt"), "1").unwrap();
        fs::write(dir.join("a/sub/dois.txt"), "22").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("a"), dir.join("a/ciclo")).unwrap();
        let p = |s: &str| dir.join(s).to_string_lossy().into_owned();

        let go = AtomicBool::new(false);
        let (src, dst) = (endpoint("x"), endpoint("x"));
        let r = copy_all(&src, &[p("a")], &dst, &p("b"), &go, &Quiet)
            .await
            .unwrap();
        assert_eq!((r.files, r.bytes), (2, 3));
        assert_eq!(
            fs::read_to_string(dir.join("b/a/sub/dois.txt")).unwrap(),
            "22"
        );

        // Mesma pasta e pasta dentro dela mesma são recusadas, sem tocar na origem.
        assert!(copy_all(&src, &[p("a")], &dst, &p(""), &go, &Quiet)
            .await
            .is_err());
        assert!(copy_all(&src, &[p("a")], &dst, &p("a/sub"), &go, &Quiet)
            .await
            .is_err());
        assert_eq!(fs::read_to_string(dir.join("a/um.txt")).unwrap(), "1");

        let stop = AtomicBool::new(true);
        let r = copy_all(&src, &[p("a")], &dst, &p("b"), &stop, &Quiet).await;
        assert!(matches!(r, Err(AppError::Cancelled)));

        // Apagar a árvore não segue o link que aponta para fora dela.
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("a/sub"), dir.join("b/fora")).unwrap();
        remove_tree(&LocalFs, &p("b")).await.unwrap();
        assert!(!dir.join("b").exists());
        assert!(dir.join("a/sub/dois.txt").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
