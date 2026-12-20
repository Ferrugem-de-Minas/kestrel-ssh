use super::{Candidate, Protocol};

/// Lê as seções `[Bookmarks…]` do MobaXterm (`.ini`, `.mobaconf`, `.mxtsessions`).
/// Cada sessão é `Nome=#ícone#tipo%host%porta%usuário%…`; tipo 0 é SSH e 1 é Telnet.
pub fn parse(text: &str) -> Vec<Candidate> {
    let mut out = Vec::new();
    let mut in_bookmarks = false;
    let mut folder = None;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_bookmarks = line.starts_with("[Bookmarks");
            folder = None;
            continue;
        }
        let Some((name, value)) = line.split_once('=').filter(|_| in_bookmarks) else {
            continue;
        };
        if name == "SubRep" {
            folder = Some(value.replace('\\', "/")).filter(|f| !f.is_empty());
            continue;
        }
        let Some(session) = value.trim_start_matches(' ').strip_prefix('#') else {
            continue;
        };
        let Some((_, fields)) = session.split_once('#') else {
            continue;
        };
        let f: Vec<&str> = fields.split('%').collect();
        let (telnet, host) = match (f.first(), f.get(1)) {
            (Some(&"0"), Some(h)) if !h.is_empty() => (false, *h),
            (Some(&"1"), Some(h)) if !h.is_empty() => (true, *h),
            _ => continue,
        };
        let port = f
            .get(2)
            .and_then(|p| p.parse().ok())
            .unwrap_or(if telnet { 23 } else { 22 });
        // `<default>` e `[usuário salvo]` são marcadores, e não nomes.
        let user = f.get(3).copied().filter(|u| !u.starts_with(['<', '[']));
        let mut c = Candidate::new(name, host, port, user.unwrap_or(""));
        c.draft.group = folder.clone();
        if telnet {
            c.draft.options.protocol = Protocol::Telnet;
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_sessoes_e_pastas() {
        let list = parse(
            "[Bookmarks]\nSubRep=\nImgNum=42\nraiz= #109#0%10.0.0.1%22%root%%-1%-1\n\
             [Bookmarks_1]\nSubRep=Clientes\\ACME\nrdp=#91#4%10.0.0.9%3389%x\n\
             sw=#98#1%10.0.0.2%%<default>%\n[Misc]\na=#109#0%fora%22%x\n",
        );
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].draft.username, "root");
        assert_eq!(list[1].draft.group.as_deref(), Some("Clientes/ACME"));
        assert_eq!(
            (list[1].draft.port, list[1].draft.username.as_str()),
            (23, "")
        );
    }
}
