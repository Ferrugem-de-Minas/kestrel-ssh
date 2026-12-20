//! Terminais que não passam pelo cliente SSH: shell local, Telnet e porta serial.

mod local;
mod serial;
mod telnet;

use std::sync::Arc;

use async_trait::async_trait;

use crate::application::ports::{SessionSink, ShellChannel, TerminalLauncher};
use crate::domain::{session::PtySize, AppResult};

pub struct SystemTerminals;

#[async_trait]
impl TerminalLauncher for SystemTerminals {
    async fn local(
        &self,
        command: Vec<String>,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>> {
        Ok(Arc::new(local::LocalShell::start(&command, size, sink)?))
    }

    async fn telnet(
        &self,
        host: &str,
        port: u16,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>> {
        Ok(Arc::new(
            telnet::TelnetShell::start(host, port, size, sink).await?,
        ))
    }

    async fn serial(
        &self,
        path: &str,
        baud_rate: u32,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Arc<dyn ShellChannel>> {
        Ok(Arc::new(serial::SerialShell::start(path, baud_rate, sink)?))
    }

    fn serial_ports(&self) -> AppResult<Vec<String>> {
        serial::ports()
    }
}
