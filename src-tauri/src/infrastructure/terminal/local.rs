use std::{
    ffi::OsString,
    io::{Read, Write},
    sync::{Arc, Mutex},
};

use async_trait::async_trait;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty};

use crate::application::ports::{SessionSink, ShellChannel};
use crate::domain::{
    session::{PtySize, SessionEnded},
    AppError, AppResult,
};

fn pty_size(s: PtySize) -> portable_pty::PtySize {
    portable_pty::PtySize {
        rows: s.rows,
        cols: s.cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// Shell (ou programa) rodando neste computador, num pseudoterminal.
pub struct LocalShell {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

impl LocalShell {
    pub fn start(command: &[String], size: PtySize, sink: Arc<dyn SessionSink>) -> AppResult<Self> {
        let pair = native_pty_system()
            .openpty(pty_size(size))
            .map_err(AppError::ssh)?;
        let mut cmd = match command.split_first() {
            Some((program, args)) => {
                let mut c = CommandBuilder::new(program);
                c.args(args);
                c
            }
            None => CommandBuilder::new_default_prog(),
        };
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        clean_appimage_env(&mut cmd);
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            cmd.cwd(home);
        }
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| {
            AppError::validation(match command.first() {
                Some(p) => crate::trf!(
                    "Não consegui executar o \"{p}\". Ele está instalado? ({e})",
                    "Couldn't run \"{p}\". Is it installed? ({e})"
                ),
                None => crate::trf!(
                    "Não consegui abrir o shell: {e}",
                    "Couldn't open the shell: {e}"
                ),
            })
        })?;
        // Sem isto a leitura nunca veria o fim do processo.
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(AppError::ssh)?;
        let writer = pair.master.take_writer().map_err(AppError::ssh)?;
        let killer = child.clone_killer();
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sink.on_data(&buf[..n]);
            }
            let status = child.wait().ok().map(|s| s.exit_code());
            sink.on_end(SessionEnded {
                exit_status: status,
                reason: None,
            });
        });
        Ok(Self {
            master: Mutex::new(pair.master),
            writer: Arc::new(Mutex::new(writer)),
            killer: Mutex::new(killer),
        })
    }
}

/// Dentro de um AppImage, o ambiente aponta para as bibliotecas empacotadas.
/// Se o shell herdasse isso, os programas do usuário quebrariam.
fn clean_appimage_env(cmd: &mut CommandBuilder) {
    let Ok(appdir) = std::env::var("APPDIR") else {
        return;
    };
    for (name, value) in std::env::vars_os() {
        let Some(text) = value.to_str().filter(|v| v.contains(&appdir)) else {
            continue;
        };
        let kept: Vec<&str> = text.split(':').filter(|p| !p.contains(&appdir)).collect();
        if kept.iter().all(|p| p.is_empty()) {
            cmd.env_remove(&name);
        } else {
            cmd.env(&name, OsString::from(kept.join(":")));
        }
    }
    for name in ["APPDIR", "APPIMAGE", "ARGV0", "OWD"] {
        cmd.env_remove(name);
    }
}

#[async_trait]
impl ShellChannel for LocalShell {
    async fn write(&self, data: Vec<u8>) -> AppResult<()> {
        // Colar muito texto pode encher o buffer do PTY e bloquear.
        let writer = self.writer.clone();
        tokio::task::spawn_blocking(move || writer.lock().unwrap().write_all(&data))
            .await
            .map_err(AppError::ssh)?
            .map_err(AppError::ssh)
    }

    async fn resize(&self, size: PtySize) -> AppResult<()> {
        self.master
            .lock()
            .unwrap()
            .resize(pty_size(size))
            .map_err(AppError::ssh)
    }

    async fn close(&self) -> AppResult<()> {
        self.killer.lock().unwrap().kill().map_err(AppError::ssh)
    }
}
