use std::sync::Arc;

use async_trait::async_trait;
use russh::{client, Channel, ChannelMsg, ChannelWriteHalf};

use crate::application::ports::{SessionSink, ShellChannel};
use crate::domain::{
    session::{PtySize, SessionEnded},
    AppError, AppResult,
};

/// Canal de shell interativo com PTY.
/// Uma tarefa lê do servidor e entrega ao `SessionSink`; a escrita usa a outra metade do canal.
pub struct RusshShell {
    writer: ChannelWriteHalf<client::Msg>,
}

impl RusshShell {
    pub async fn start(
        channel: Channel<client::Msg>,
        size: PtySize,
        sink: Arc<dyn SessionSink>,
    ) -> AppResult<Self> {
        channel
            .request_pty(
                false,
                "xterm-256color",
                size.cols as u32,
                size.rows as u32,
                0,
                0,
                &[],
            )
            .await
            .map_err(AppError::ssh)?;
        channel.request_shell(false).await.map_err(AppError::ssh)?;

        let (mut reader, writer) = channel.split();

        tokio::spawn(async move {
            let mut exit_status = None;
            let mut reason = None;
            while let Some(msg) = reader.wait().await {
                match msg {
                    ChannelMsg::Data { data } => sink.on_data(&data),
                    // stderr também vai para o terminal, como num cliente comum.
                    ChannelMsg::ExtendedData { data, .. } => sink.on_data(&data),
                    ChannelMsg::ExitStatus { exit_status: s } => exit_status = Some(s),
                    ChannelMsg::ExitSignal {
                        signal_name,
                        error_message,
                        ..
                    } => {
                        reason = Some(
                            format!("sinal {signal_name:?} {error_message}")
                                .trim()
                                .to_string(),
                        );
                    }
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            sink.on_end(SessionEnded {
                exit_status,
                reason,
            });
        });

        Ok(Self { writer })
    }
}

#[async_trait]
impl ShellChannel for RusshShell {
    async fn write(&self, data: Vec<u8>) -> AppResult<()> {
        self.writer.data(&data[..]).await.map_err(AppError::ssh)
    }

    async fn resize(&self, size: PtySize) -> AppResult<()> {
        self.writer
            .window_change(size.cols as u32, size.rows as u32, 0, 0)
            .await
            .map_err(AppError::ssh)
    }

    async fn close(&self) -> AppResult<()> {
        let _ = self.writer.eof().await;
        self.writer.close().await.map_err(AppError::ssh)
    }
}
