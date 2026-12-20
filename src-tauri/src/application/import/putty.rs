use std::collections::HashMap;

use super::{split_user_host_port, Candidate, Protocol};
use crate::domain::host::{AuthMethod, Proxy, ProxyKind};

/// Lê o `.reg` exportado de `HKCU\Software\SimonTatham\PuTTY\Sessions`.
pub fn parse(text: &str) -> Vec<Candidate> {
    let mut out = Vec::new();
    let mut current: Option<(String, HashMap<String, String>)> = None;
    for line in text.lines().map(str::trim) {
        if let Some(path) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            out.extend(current.take().and_then(to_candidate));
            current = path
                .split_once("\\PuTTY\\Sessions\\")
                .map(|(_, name)| (percent_decode(name), HashMap::new()));
        } else if let Some((_, values)) = &mut current {
            let Some((k, v)) = line.split_once('=') else {
                continue;
            };
            let v = match v.strip_prefix("dword:") {
                Some(hex) => u32::from_str_radix(hex, 16).unwrap_or(0).to_string(),
                None => v.trim_matches('"').replace("\\\\", "\\"),
            };
            values.insert(k.trim_matches('"').to_string(), v);
        }
    }
    out.extend(current.and_then(to_candidate));
    out
}

fn to_candidate((name, v): (String, HashMap<String, String>)) -> Option<Candidate> {
    let get = |k: &str| v.get(k).map(String::as_str).filter(|s| !s.is_empty());
    let (user, host, _) = split_user_host_port(get("HostName")?);
    let telnet = match get("Protocol").unwrap_or("ssh") {
        "ssh" => false,
        "telnet" => true,
        _ => return None,
    };
    let port = get("PortNumber")
        .and_then(|p| p.parse().ok())
        .filter(|p| *p != 0)
        .unwrap_or(if telnet { 23 } else { 22 });
    let user = if user.is_empty() {
        get("UserName").unwrap_or("").into()
    } else {
        user
    };
    let mut c = Candidate::new(&name, &host, port, &user);
    if telnet {
        c.draft.options.protocol = Protocol::Telnet;
    }
    if let Some(path) = get("PublicKeyFile") {
        c.draft.auth = AuthMethod::PrivateKey {
            key_path: path.into(),
        };
    }
    c.draft.options.agent_forwarding = get("AgentFwd") == Some("1");
    // 2 = SOCKS5 e 3 = HTTP, na numeração do PuTTY.
    let kind = match get("ProxyMethod") {
        Some("2") => Some(ProxyKind::Socks5),
        Some("3") => Some(ProxyKind::Http),
        _ => None,
    };
    if let (Some(kind), Some(host)) = (kind, get("ProxyHost")) {
        c.draft.options.proxy = Some(Proxy {
            kind,
            host: host.into(),
            port: get("ProxyPort").and_then(|p| p.parse().ok()).unwrap_or(80),
            username: get("ProxyUsername").map(String::from),
        });
    }
    Some(c)
}

/// Nomes de sessão vêm com `%20` no lugar do espaço.
fn percent_decode(s: &str) -> String {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| b.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_registro_exportado() {
        let list = parse(
            "Windows Registry Editor Version 5.00\r\n\r\n\
             [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Meu%20Servidor]\r\n\
             \"HostName\"=\"root@10.0.0.5\"\r\n\"PortNumber\"=dword:000008ae\r\n\
             \"Protocol\"=\"ssh\"\r\n\"PublicKeyFile\"=\"C:\\\\k\\\\a.ppk\"\r\n\
             [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Serial]\r\n\
             \"HostName\"=\"x\"\r\n\"Protocol\"=\"serial\"\r\n",
        );
        assert_eq!(list.len(), 1);
        let d = &list[0].draft;
        assert_eq!((d.label.as_str(), d.port), ("Meu Servidor", 2222));
        assert_eq!(d.username, "root");
        assert_eq!(
            d.auth,
            AuthMethod::PrivateKey {
                key_path: "C:\\k\\a.ppk".into()
            }
        );
    }
}
