use super::{Candidate, HostDraft};
use crate::domain::host::AuthMethod;

#[derive(Default, Clone)]
struct Block {
    patterns: Vec<String>,
    options: Vec<(String, String)>,
}

/// Lê `~/.ssh/config`. Blocos com curinga não viram hosts, mas valem como padrão
/// para os que combinam, com a regra do OpenSSH: a primeira definição ganha.
pub fn parse(text: &str) -> Vec<Candidate> {
    // Opções antes do primeiro `Host` valem para todos.
    let mut blocks = vec![Block {
        patterns: vec!["*".into()],
        ..Default::default()
    }];
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let split = line
            .find(|c: char| c.is_whitespace() || c == '=')
            .unwrap_or(line.len());
        let key = line[..split].to_lowercase();
        let value = line[split..]
            .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
            .trim()
            .trim_matches('"')
            .to_string();
        match key.as_str() {
            "host" => blocks.push(Block {
                patterns: value.split_whitespace().map(String::from).collect(),
                ..Default::default()
            }),
            // `Match` depende de condições que não avaliamos: ignora o bloco.
            "match" => blocks.push(Block::default()),
            _ => blocks.last_mut().unwrap().options.push((key, value)),
        }
    }

    let mut out: Vec<Candidate> = Vec::new();
    for alias in blocks.iter().flat_map(|b| &b.patterns) {
        if alias.contains(['*', '?', '!']) || out.iter().any(|c| c.draft.label == *alias) {
            continue;
        }
        let find = |key: &str| {
            blocks
                .iter()
                .filter(|b| applies(&b.patterns, alias))
                .flat_map(|b| &b.options)
                .find(|(k, _)| k == key)
                .map(|(_, v)| v.as_str())
        };
        let hostname = find("hostname").unwrap_or(alias).replace("%h", alias);
        let port = find("port").and_then(|p| p.parse().ok()).unwrap_or(22);
        let mut c = Candidate::new(alias, &hostname, port, find("user").unwrap_or(""));
        let d: &mut HostDraft = &mut c.draft;
        d.auth = match find("identityfile") {
            Some(path) => AuthMethod::PrivateKey {
                key_path: path.replace("%d", "~"),
            },
            None => AuthMethod::Agent,
        };
        d.options.agent_forwarding = find("forwardagent").is_some_and(|v| v == "yes");
        if let Some(j) = find("proxyjump").filter(|j| *j != "none") {
            c.jumps = j.split(',').map(|s| s.trim().to_string()).collect();
        }
        out.push(c);
    }
    out
}

fn applies(patterns: &[String], alias: &str) -> bool {
    let negated = patterns
        .iter()
        .filter_map(|p| p.strip_prefix('!'))
        .any(|p| glob(p, alias));
    !negated && patterns.iter().any(|p| glob(p, alias))
}

/// Curingas do ssh_config: `*` e `?`.
fn glob(pattern: &str, text: &str) -> bool {
    fn go(p: &[char], t: &[char]) -> bool {
        match (p.first(), t.first()) {
            (None, None) => true,
            (Some('*'), _) => go(&p[1..], t) || (!t.is_empty() && go(p, &t[1..])),
            (Some('?'), Some(_)) => go(&p[1..], &t[1..]),
            (Some(a), Some(b)) if a == b => go(&p[1..], &t[1..]),
            _ => false,
        }
    }
    let chars = |s: &str| s.chars().collect::<Vec<_>>();
    go(&chars(pattern), &chars(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_blocos_curingas_e_saltos() {
        let list = parse(
            "Host bastion\n  HostName 1.2.3.4\n  User ops\n\
             Host web-* !web-9\n  User=deploy\n  ProxyJump bastion\n\
             Host web-1 web-9\n  HostName %h.lan\n  Port 2222\n  IdentityFile \"~/.ssh/k\"\n\
             Host *\n  User padrao\n  ForwardAgent yes\n",
        );
        let by = |l: &str| list.iter().find(|c| c.draft.label == l).unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(by("bastion").draft.username, "ops");
        assert_eq!(by("bastion").draft.auth, AuthMethod::Agent);
        let w = by("web-1");
        assert_eq!(
            (w.draft.hostname.as_str(), w.draft.port),
            ("web-1.lan", 2222)
        );
        assert_eq!(w.draft.username, "deploy");
        assert_eq!(w.jumps, ["bastion"]);
        assert!(w.draft.options.agent_forwarding);
        assert_eq!(by("web-9").draft.username, "padrao");
        assert!(by("web-9").jumps.is_empty());
    }
}
