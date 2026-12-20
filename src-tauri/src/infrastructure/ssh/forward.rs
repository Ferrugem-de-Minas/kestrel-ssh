//! Encaminhamento de portas: local (`-L`), remoto (`-R`) e dinâmico (`-D`).

use std::{
    collections::HashMap,
    io,
    net::{Ipv4Addr, Ipv6Addr},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
};

use russh::{client::Msg, Channel};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::AbortHandle,
};

use super::connector::SshHandle;
use crate::application::ports::Forward;
use crate::domain::{AppError, AppResult};

/// Para onde mandar as conexões que chegam em cada porta aberta no servidor.
pub type RemoteForwards = Arc<Mutex<HashMap<u32, RemoteTarget>>>;

#[derive(Clone)]
pub struct RemoteTarget {
    host: String,
    port: u16,
    count: Arc<AtomicUsize>,
}

/// Conta uma conexão enquanto existir.
struct Counted(Arc<AtomicUsize>);

impl Counted {
    fn new(count: &Arc<AtomicUsize>) -> Self {
        count.fetch_add(1, Ordering::Relaxed);
        Self(count.clone())
    }
}

impl Drop for Counted {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Porta aberta neste computador. Descartar fecha a porta.
pub struct LocalForward {
    accept: AbortHandle,
    count: Arc<AtomicUsize>,
}

impl Forward for LocalForward {
    fn connections(&self) -> usize {
        self.count.load(Ordering::Relaxed)
    }
}

impl Drop for LocalForward {
    fn drop(&mut self) {
        self.accept.abort();
    }
}

/// Sem `target`, cada conexão diz para onde vai, por SOCKS5.
pub async fn local(
    handle: Arc<SshHandle>,
    address: &str,
    port: u16,
    target: Option<(String, u16)>,
) -> AppResult<LocalForward> {
    let listener = TcpListener::bind((address, port)).await.map_err(|e| {
        AppError::ssh(match e.kind() {
            io::ErrorKind::AddrInUse => crate::trf!(
                "A porta {port} já está em uso neste computador",
                "Port {port} is already in use on this computer"
            ),
            io::ErrorKind::PermissionDenied => {
                crate::trf!(
                    "Sem permissão para abrir a porta {port}. Use uma acima de 1023.",
                    "No permission to open port {port}. Use one above 1023."
                )
            }
            _ => crate::trf!(
                "Não consegui abrir {address}:{port}: {e}",
                "Couldn't open {address}:{port}: {e}"
            ),
        })
    })?;
    let count = Arc::new(AtomicUsize::new(0));
    let counter = count.clone();
    let task = tokio::spawn(async move {
        loop {
            let Ok((stream, peer)) = listener.accept().await else {
                // Falta momentânea de descritores: espera em vez de girar em falso.
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                continue;
            };
            let counted = Counted::new(&counter);
            let (handle, target) = (handle.clone(), target.clone());
            tokio::spawn(async move {
                let _counted = counted;
                let mut stream = stream;
                let _ = stream.set_nodelay(true);
                let origin = (peer.ip().to_string(), peer.port() as u32);
                let is_socks = target.is_none();
                let (host, port) = match target {
                    Some(t) => t,
                    None => match socks5_request(&mut stream).await {
                        Ok(t) => t,
                        Err(_) => return,
                    },
                };
                let opened = handle
                    .channel_open_direct_tcpip(host, port as u32, origin.0, origin.1)
                    .await;
                if is_socks {
                    let code = if opened.is_ok() { 0 } else { 5 };
                    let reply = [5, code, 0, 1, 0, 0, 0, 0, 0, 0];
                    if stream.write_all(&reply).await.is_err() {
                        return;
                    }
                }
                if let Ok(channel) = opened {
                    let mut remote = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut stream, &mut remote).await;
                }
            });
        }
    });
    Ok(LocalForward {
        accept: task.abort_handle(),
        count,
    })
}

/// Lado servidor do SOCKS5: sem login e só CONNECT.
async fn socks5_request<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S) -> io::Result<(String, u16)> {
    let invalid = || io::Error::from(io::ErrorKind::InvalidData);
    if s.read_u8().await? != 5 {
        return Err(invalid());
    }
    let mut methods = vec![0u8; s.read_u8().await? as usize];
    s.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        s.write_all(&[5, 0xFF]).await?;
        return Err(invalid());
    }
    s.write_all(&[5, 0]).await?;

    let mut head = [0u8; 4];
    s.read_exact(&mut head).await?;
    let host = match head[3] {
        1 => {
            let mut a = [0u8; 4];
            s.read_exact(&mut a).await?;
            Ipv4Addr::from(a).to_string()
        }
        4 => {
            let mut a = [0u8; 16];
            s.read_exact(&mut a).await?;
            Ipv6Addr::from(a).to_string()
        }
        3 => {
            let mut a = vec![0u8; s.read_u8().await? as usize];
            s.read_exact(&mut a).await?;
            String::from_utf8(a).map_err(|_| invalid())?
        }
        _ => return Err(invalid()),
    };
    let port = s.read_u16().await?;
    if head[1] != 1 {
        s.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
        return Err(invalid());
    }
    Ok((host, port))
}

/// Porta aberta no servidor. A conexão do túnel é exclusiva dele,
/// então encerrá-la já fecha a porta do outro lado.
pub struct RemoteForward {
    forwards: RemoteForwards,
    port: u32,
    count: Arc<AtomicUsize>,
}

impl Forward for RemoteForward {
    fn connections(&self) -> usize {
        self.count.load(Ordering::Relaxed)
    }
}

impl Drop for RemoteForward {
    fn drop(&mut self) {
        self.forwards.lock().unwrap().remove(&self.port);
    }
}

pub async fn remote(
    handle: &SshHandle,
    forwards: &RemoteForwards,
    address: &str,
    port: u16,
    (host, target_port): (String, u16),
) -> AppResult<RemoteForward> {
    let count = Arc::new(AtomicUsize::new(0));
    // Registra antes de pedir: uma conexão pode chegar logo em seguida à resposta.
    forwards.lock().unwrap().insert(
        port as u32,
        RemoteTarget {
            host,
            port: target_port,
            count: count.clone(),
        },
    );
    let guard = RemoteForward {
        forwards: forwards.clone(),
        port: port as u32,
        count,
    };
    handle.tcpip_forward(address, port as u32).await.map_err(|_| {
        AppError::ssh(crate::trf!(
            "O servidor recusou abrir a porta {port}. Ela pode estar em uso, ou o servidor não permite encaminhamento.", "The server refused to open port {port}. It may be in use, or the server may not allow forwarding."
        ))
    })?;
    Ok(guard)
}

/// Liga uma conexão vinda do servidor ao destino local.
pub fn serve_remote(target: RemoteTarget, channel: Channel<Msg>) {
    tokio::spawn(async move {
        let _counted = Counted::new(&target.count);
        let mut remote = channel.into_stream();
        if let Ok(mut local) = TcpStream::connect((target.host.as_str(), target.port)).await {
            let _ = tokio::io::copy_bidirectional(&mut local, &mut remote).await;
        }
        let _ = remote.shutdown().await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn entende_pedido_socks5_por_nome() {
        let (mut a, mut b) = tokio::io::duplex(256);
        let mut req = vec![5, 1, 0, 5, 1, 0, 3, 4];
        req.extend(b"host");
        req.extend(443u16.to_be_bytes());
        a.write_all(&req).await.unwrap();
        assert_eq!(socks5_request(&mut b).await.unwrap(), ("host".into(), 443));
    }
}
