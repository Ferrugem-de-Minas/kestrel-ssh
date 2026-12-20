use super::{Candidate, Protocol};
use crate::domain::{AppError, AppResult};

/// Lê CSV com cabeçalho. Aceita os nomes de coluna do modelo do Termius e em português.
pub fn parse(text: &str) -> AppResult<Vec<Candidate>> {
    let first = text.lines().next().unwrap_or("");
    let sep = if first.matches(';').count() > first.matches(',').count() {
        ';'
    } else {
        ','
    };
    let mut rows = records(text, sep).into_iter();
    let header: Vec<String> = rows
        .next()
        .unwrap_or_default()
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect();
    let col = |names: &[&str]| header.iter().position(|h| names.contains(&h.as_str()));
    let host = col(&[
        "hostname/ip",
        "hostname",
        "host",
        "ip",
        "address",
        "endereço",
        "endereco",
    ])
    .ok_or_else(|| {
        AppError::validation(crate::i18n::tr(
            "O CSV precisa de um cabeçalho com a coluna \"Hostname/IP\" (ou \"hostname\")",
            "The CSV needs a header with the \"Hostname/IP\" (or \"hostname\") column",
        ))
    })?;
    let label = col(&["label", "name", "nome"]);
    let group = col(&["groups", "group", "grupo"]);
    let tags = col(&["tags"]);
    let protocol = col(&["protocol", "protocolo"]);
    let port = col(&["port", "porta"]);
    let user = col(&["username", "user", "usuário", "usuario"]);
    let password = col(&["password", "senha"]);

    Ok(rows
        .filter_map(|row| {
            let get = |i: Option<usize>| i.and_then(|i| row.get(i)).map_or("", |s| s.trim());
            let hostname = get(Some(host));
            if hostname.is_empty() {
                return None;
            }
            let telnet = get(protocol).eq_ignore_ascii_case("telnet");
            let port = get(port).parse().unwrap_or(if telnet { 23 } else { 22 });
            let mut c = Candidate::new(get(label), hostname, port, get(user));
            if telnet {
                c.draft.options.protocol = Protocol::Telnet;
            }
            c.draft.group = Some(get(group).to_string()).filter(|g| !g.is_empty());
            c.draft.options.tags = get(tags)
                .split([',', ';', '|'])
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
            c.password = Some(get(password).to_string()).filter(|p| !p.is_empty());
            Some(c)
        })
        .collect())
}

/// Divide em linhas e campos, com aspas no estilo RFC 4180.
fn records(text: &str, sep: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                chars.next();
                field.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if field.is_empty() => quoted = true,
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            c if c == sep && !quoted => row.push(std::mem::take(&mut field)),
            c => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_modelo_do_termius() {
        let list = parse(
            "Groups,Label,Tags,Hostname/IP,Protocol,Port,Username,Password\r\n\
             Prod/Web,\"Web, um\",\"a,b\",10.0.0.1,ssh,2222,root,\"x\"\"y\"\r\n\
             ,,,sw1,telnet,,,\r\n,vazio,,,,,,\r\n",
        )
        .unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].draft.label, "Web, um");
        assert_eq!(list[0].draft.group.as_deref(), Some("Prod/Web"));
        assert_eq!(list[0].draft.options.tags, ["a", "b"]);
        assert_eq!(list[0].password.as_deref(), Some("x\"y"));
        assert_eq!(list[1].draft.port, 23);
        assert!(parse("a,b\n1,2").is_err());
    }
}
