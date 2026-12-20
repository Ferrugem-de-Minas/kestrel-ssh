//! Cliente de proxy SOCKS5 (RFC 1928/1929) e HTTP CONNECT.

use std::io::{Error, ErrorKind, Result};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    net::TcpStream,
};

use crate::domain::host::{Proxy, ProxyKind};

fn refused(msg: impl Into<String>) -> Error {
    Error::new(
        ErrorKind::ConnectionRefused,
        format!("proxy: {}", msg.into()),
    )
}

pub async fn connect(
    proxy: &Proxy,
    password: Option<&str>,
    host: &str,
    port: u16,
) -> Result<TcpStream> {
    let mut s = TcpStream::connect((proxy.host.as_str(), proxy.port))
        .await
        .map_err(|e| refused(e.to_string()))?;
    let login = proxy
        .username
        .as_deref()
        .map(|u| (u, password.unwrap_or("")));
    match proxy.kind {
        ProxyKind::Socks5 => socks5(&mut s, login, host, port).await?,
        ProxyKind::Http => http(&mut s, login, host, port).await?,
    }
    Ok(s)
}

async fn socks5<S: AsyncRead + AsyncWrite + Unpin>(
    s: &mut S,
    login: Option<(&str, &str)>,
    host: &str,
    port: u16,
) -> Result<()> {
    let short = |v: &str, what: &str| {
        u8::try_from(v.len())
            .map_err(|_| refused(crate::trf!("{what} longo demais", "{what} too long")))
    };
    let method = if login.is_some() { 2 } else { 0 };
    s.write_all(&[5, 1, method]).await?;
    let mut r = [0u8; 2];
    s.read_exact(&mut r).await?;
    if r != [5, method] {
        return Err(refused(crate::i18n::tr(
            "método de autenticação recusado",
            "authentication method refused",
        )));
    }
    if let Some((user, pass)) = login {
        let mut m = vec![1, short(user, crate::i18n::tr("usuário", "username"))?];
        m.extend(user.bytes());
        m.push(short(pass, crate::i18n::tr("senha", "password"))?);
        m.extend(pass.bytes());
        s.write_all(&m).await?;
        s.read_exact(&mut r).await?;
        if r[1] != 0 {
            return Err(refused(crate::i18n::tr(
                "usuário ou senha incorretos",
                "wrong username or password",
            )));
        }
    }
    // Manda o nome, e não o IP: quem resolve é o proxy.
    let mut m = vec![
        5,
        1,
        0,
        3,
        short(host, crate::i18n::tr("endereço", "address"))?,
    ];
    m.extend(host.bytes());
    m.extend(port.to_be_bytes());
    s.write_all(&m).await?;
    let mut head = [0u8; 4];
    s.read_exact(&mut head).await?;
    if head[1] != 0 {
        return Err(refused(crate::trf!(
            "destino recusado (código {})",
            "destination refused (code {})",
            head[1]
        )));
    }
    let len = match head[3] {
        1 => 4,
        4 => 16,
        3 => s.read_u8().await? as usize,
        _ => {
            return Err(refused(crate::i18n::tr(
                "resposta inválida",
                "invalid response",
            )))
        }
    };
    let mut bound = vec![0u8; len + 2];
    s.read_exact(&mut bound).await?;
    Ok(())
}

async fn http<S: AsyncRead + AsyncWrite + Unpin>(
    s: &mut S,
    login: Option<(&str, &str)>,
    host: &str,
    port: u16,
) -> Result<()> {
    let target = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let mut req = format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n");
    if let Some((user, pass)) = login {
        let token = B64.encode(format!("{user}:{pass}"));
        req.push_str(&format!("Proxy-Authorization: Basic {token}\r\n"));
    }
    req.push_str("\r\n");
    s.write_all(req.as_bytes()).await?;
    // Lê byte a byte: o que vem depois do cabeçalho já é do servidor SSH.
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        if head.len() > 16 * 1024 {
            return Err(refused(crate::i18n::tr(
                "resposta longa demais",
                "response too long",
            )));
        }
        head.push(s.read_u8().await?);
    }
    let head = String::from_utf8_lossy(&head);
    let status = head.lines().next().unwrap_or("");
    if status
        .split_whitespace()
        .nth(1)
        .is_some_and(|c| c.starts_with('2'))
    {
        Ok(())
    } else {
        Err(refused(status))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn http_para_no_fim_do_cabecalho() {
        let (mut a, mut b) = tokio::io::duplex(1024);
        b.write_all(b"HTTP/1.1 200 OK\r\nX: y\r\n\r\nSSH-2.0")
            .await
            .unwrap();
        http(&mut a, Some(("u", "p")), "h", 22).await.unwrap();
        let mut rest = [0u8; 7];
        a.read_exact(&mut rest).await.unwrap();
        assert_eq!(&rest, b"SSH-2.0");
    }

    #[tokio::test]
    async fn socks5_com_login() {
        let (mut a, mut b) = tokio::io::duplex(1024);
        b.write_all(&[5, 2, 1, 0, 5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
            .await
            .unwrap();
        socks5(&mut a, Some(("u", "p")), "h", 22).await.unwrap();
        let mut sent = vec![0u8; 3 + 5 + 8];
        b.read_exact(&mut sent).await.unwrap();
        assert_eq!(
            sent,
            [5, 1, 2, 1, 1, b'u', 1, b'p', 5, 1, 0, 3, 1, b'h', 0, 22]
        );
    }
}
