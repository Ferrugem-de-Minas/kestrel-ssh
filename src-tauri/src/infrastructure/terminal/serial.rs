use std::{
    io::ErrorKind,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use async_trait::async_trait;
use serial2::SerialPort;

use crate::application::ports::{SessionSink, ShellChannel};
use crate::domain::{
    session::{PtySize, SessionEnded},
    AppError, AppResult,
};

pub fn ports() -> AppResult<Vec<String>> {
    let mut list: Vec<String> = SerialPort::available_ports()
        .map_err(AppError::ssh)?
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    list.sort();
    Ok(list)
}

/// Porta serial (8N1, sem controle de fluxo), como roteadores e placas usam.
pub struct SerialShell {
    port: Arc<SerialPort>,
    closed: Arc<AtomicBool>,
}

impl SerialShell {
    pub fn start(path: &str, baud_rate: u32, sink: Arc<dyn SessionSink>) -> AppResult<Self> {
        let mut port = SerialPort::open(path, baud_rate).map_err(|e| {
            AppError::validation(match e.kind() {
                ErrorKind::PermissionDenied => crate::trf!(
                    "Sem permissão para usar {path}. No Linux, entre no grupo \"dialout\" e faça login de novo.", "No permission to use {path}. On Linux, join the \"dialout\" group and log in again."
                ),
                _ => crate::trf!("Não consegui abrir {path}: {e}", "Couldn't open {path}: {e}"),
            })
        })?;
        port.set_read_timeout(Duration::from_millis(200))
            .map_err(AppError::ssh)?;
        let port = Arc::new(port);
        let closed = Arc::new(AtomicBool::new(false));
        let (reader, stop) = (port.clone(), closed.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut reason = None;
            while !stop.load(Ordering::Relaxed) {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => sink.on_data(&buf[..n]),
                    Err(e)
                        if matches!(
                            e.kind(),
                            ErrorKind::TimedOut | ErrorKind::WouldBlock | ErrorKind::Interrupted
                        ) => {}
                    Err(e) => {
                        reason = Some(e.to_string());
                        break;
                    }
                }
            }
            sink.on_end(SessionEnded {
                exit_status: None,
                reason,
            });
        });
        Ok(Self { port, closed })
    }
}

#[async_trait]
impl ShellChannel for SerialShell {
    async fn write(&self, data: Vec<u8>) -> AppResult<()> {
        let port = self.port.clone();
        tokio::task::spawn_blocking(move || port.write_all(&data))
            .await
            .map_err(AppError::ssh)?
            .map_err(AppError::ssh)
    }

    async fn resize(&self, _: PtySize) -> AppResult<()> {
        Ok(())
    }

    async fn close(&self) -> AppResult<()> {
        self.closed.store(true, Ordering::Relaxed);
        Ok(())
    }
}
