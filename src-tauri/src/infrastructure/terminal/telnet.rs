//! Cliente Telnet (RFC 854) com o que os servidores pedem de um terminal:
//! eco, tipo do terminal e tamanho da janela.

use std::{sync::Arc, time::Duration};

use async_trait::async_trait;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{tcp::OwnedWriteHalf, TcpStream},
    sync::Mutex,
    task::AbortHandle,
};

use crate::application::ports::{SessionSink, ShellChannel};
use crate::domain::{
    session::{PtySize, SessionEnded},
    AppError, AppResult,
};

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;

const ECHO: u8 = 1;
const SUPPRESS_GO_AHEAD: u8 = 3;
const TERMINAL_TYPE: u8 = 24;
const WINDOW_SIZE: u8 = 31;

#[derive(Default)]
enum State {
    #[default]
    Data,
    Iac,
    Negotiate(u8),
    Sub(Vec<u8>),
    SubIac(Vec<u8>),
}

/// Separa o texto dos comandos do protocolo, mesmo partidos entre pacotes.
struct Parser {
    state: State,
    size: PtySize,
    naws: bool,
}

impl Parser {
    /// Devolve o que mostrar e o que responder.
    fn feed(&mut self, input: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (mut text, mut reply) = (Vec::new(), Vec::new());
        for &b in input {
            self.state = match std::mem::take(&mut self.state) {
                State::Data if b == IAC => State::Iac,
                State::Data => {
                    text.push(b);
                    State::Data
                }
                State::Iac => match b {
                    IAC => {
                        text.push(IAC);
                        State::Data
                    }
                    SB => State::Sub(Vec::new()),
                    DO | DONT | WILL | WONT => State::Negotiate(b),
                    _ => State::Data,
                },
                State::Negotiate(verb) => {
                    self.negotiate(verb, b, &mut reply);
                    State::Data
                }
                State::Sub(buf) if b == IAC => State::SubIac(buf),
                State::Sub(mut buf) => {
                    if buf.len() < 1024 {
                        buf.push(b);
                    }
                    State::Sub(buf)
                }
                State::SubIac(buf) if b == SE => {
                    // "Qual é o seu terminal?" (SEND)
                    if buf == [TERMINAL_TYPE, 1] {
                        reply.extend([IAC, SB, TERMINAL_TYPE, 0]);
                        reply.extend(b"xterm-256color");
                        reply.extend([IAC, SE]);
                    }
                    State::Data
                }
                State::SubIac(mut buf) => {
                    buf.push(b);
                    State::Sub(buf)
                }
            };
        }
        (text, reply)
    }

    fn negotiate(&mut self, verb: u8, option: u8, reply: &mut Vec<u8>) {
        match (verb, option) {
            (DO, WINDOW_SIZE) => {
                self.naws = true;
                reply.extend([IAC, WILL, option]);
                reply.extend(window_size(self.size));
            }
            (DO, TERMINAL_TYPE | SUPPRESS_GO_AHEAD) => reply.extend([IAC, WILL, option]),
            (DO, _) => reply.extend([IAC, WONT, option]),
            (WILL, ECHO | SUPPRESS_GO_AHEAD) => reply.extend([IAC, DO, option]),
            (WILL, _) => reply.extend([IAC, DONT, option]),
            // DONT e WONT só confirmam o que já é o nosso padrão.
            _ => {}
        }
    }
}

fn window_size(s: PtySize) -> Vec<u8> {
    let mut out = vec![IAC, SB, WINDOW_SIZE];
    for b in s.cols.to_be_bytes().into_iter().chain(s.rows.to_be_bytes()) {
        out.push(b);
        if b == IAC {
            out.push(IAC);
        }
    }
    out.extend([IAC, SE]);
    out
}

/// Telnet dobra o byte 255 e termina linha com CR LF.
fn escape(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 2);
    for &b in data {
        out.push(b);
        match b {
            IAC => out.push(IAC),
            b'\r' => out.push(b'\n'),
            _ => {}
        }
    }
    out
}

pub struct TelnetShell {
    writer: Arc<Mutex<OwnedWriteHalf>>,
    parser: Arc<std::sync::Mutex<Parser>>,
    reader: AbortHandle,
}

impl TelnetShell {
    pub async fn start(
        host: &str,
        port: u16,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Self> {
        let connecting = TcpStream::connect((host, port));
        let stream = tokio::time::timeout(Duration::from_secs(15), connecting)
            .await
            .map_err(|_| {
                AppError::ssh(crate::trf!(
                    "Tempo esgotado ao conectar em {host}:{port}",
                    "Timed out connecting to {host}:{port}"
                ))
            })?
            .map_err(|e| AppError::ssh(format!("{host}:{port}: {e}")))?;
        let _ = stream.set_nodelay(true);
        let (mut read, write) = stream.into_split();
        let writer = Arc::new(Mutex::new(write));
        let parser = Arc::new(std::sync::Mutex::new(Parser {
            state: State::Data,
            size,
            naws: false,
        }));

        let (out, p) = (writer.clone(), parser.clone());
        let task = tokio::spawn(async move {
            let mut buf = [0u8; 8192];
            let reason = loop {
                match read.read(&mut buf).await {
                    Ok(0) => break None,
                    Err(e) => break Some(e.to_string()),
                    Ok(n) => {
                        let (text, reply) = p.lock().unwrap().feed(&buf[..n]);
                        if !text.is_empty() {
                            sink.on_data(&text);
                        }
                        if !reply.is_empty() {
                            let _ = out.lock().await.write_all(&reply).await;
                        }
                    }
                }
            };
            sink.on_end(SessionEnded {
                exit_status: None,
                reason,
            });
        });
        Ok(Self {
            writer,
            parser,
            reader: task.abort_handle(),
        })
    }

    async fn send(&self, data: &[u8]) -> AppResult<()> {
        self.writer
            .lock()
            .await
            .write_all(data)
            .await
            .map_err(AppError::ssh)
    }
}

#[async_trait]
impl ShellChannel for TelnetShell {
    async fn write(&self, data: Vec<u8>) -> AppResult<()> {
        self.send(&escape(&data)).await
    }

    async fn resize(&self, size: PtySize) -> AppResult<()> {
        let accepted = {
            let mut p = self.parser.lock().unwrap();
            p.size = size;
            p.naws
        };
        if accepted {
            self.send(&window_size(size)).await?;
        }
        Ok(())
    }

    async fn close(&self) -> AppResult<()> {
        self.reader.abort();
        let _ = self.writer.lock().await.shutdown().await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separa_texto_de_negociacao_partida() {
        let mut p = Parser {
            state: State::Data,
            size: PtySize {
                cols: 255,
                rows: 24,
            },
            naws: false,
        };
        let (t, r) = p.feed(&[b'o', b'i', IAC]);
        assert_eq!((t.as_slice(), r.len()), (&b"oi"[..], 0));
        let (t, r) = p.feed(&[DO, WINDOW_SIZE, b'!']);
        assert_eq!(t, b"!");
        assert_eq!(r, [IAC, WILL, 31, IAC, SB, 31, 0, 255, 255, 0, 24, IAC, SE]);
        let (_, r) = p.feed(&[IAC, WILL, ECHO, IAC, DO, 99, IAC, SB, 24, 1, IAC, SE]);
        assert!(r.starts_with(&[IAC, DO, ECHO, IAC, WONT, 99, IAC, SB, 24, 0, b'x']));
        assert_eq!(p.feed(&[IAC, IAC]).0, [IAC]);
        assert_eq!(escape(&[b'a', b'\r', IAC]), [b'a', b'\r', b'\n', IAC, IAC]);
    }
}
