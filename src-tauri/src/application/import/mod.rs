//! Importação de hosts de outros programas. Cada formato é um leitor puro:
//! recebe o texto e devolve candidatos, que o usuário revisa antes de gravar.

mod csv;
mod mobaxterm;
mod putty;
mod ssh_config;

use std::{collections::HashMap, sync::Arc};

use serde::{Deserialize, Serialize};

use super::{host_service::SecretChange, HostService};
use crate::domain::{
    host::{AuthMethod, HostDraft, HostId, HostOptions, Protocol},
    AppError, AppResult,
};

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportFormat {
    SshConfig,
    Csv,
    Putty,
    MobaXterm,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub draft: HostDraft,
    pub password: Option<String>,
    /// Saltos como escritos no arquivo: um apelido ou `usuario@host:porta`.
    pub jumps: Vec<String>,
    /// Já existe um host com este endereço, porta e usuário.
    pub duplicate: bool,
}

impl Candidate {
    fn new(label: &str, hostname: &str, port: u16, username: &str) -> Self {
        Self {
            draft: HostDraft {
                label: label.trim().into(),
                hostname: hostname.trim().into(),
                port,
                username: username.trim().into(),
                auth: AuthMethod::Password,
                group: None,
                options: HostOptions::default(),
            },
            password: None,
            jumps: Vec::new(),
            duplicate: false,
        }
    }
}

/// Decodifica o arquivo. O PuTTY exporta em UTF-16; o resto costuma ser UTF-8 ou Latin-1.
pub fn decode_text(bytes: &[u8]) -> String {
    match bytes {
        [0xFF, 0xFE, rest @ ..] => {
            let units: Vec<u16> = rest
                .chunks_exact(2)
                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                .collect();
            String::from_utf16_lossy(&units)
        }
        _ => {
            let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            match std::str::from_utf8(bytes) {
                Ok(s) => s.to_string(),
                Err(_) => bytes.iter().map(|&b| b as char).collect(),
            }
        }
    }
}

fn split_user_host_port(s: &str) -> (String, String, u16) {
    let s = s.trim().trim_start_matches("ssh://");
    let (user, rest) = s.rsplit_once('@').unwrap_or(("", s));
    // `[::1]:22` ou `host:22`; um IPv6 sem colchetes não tem porta.
    let (host, port) = if let Some((h, p)) = rest.strip_prefix('[').and_then(|r| r.split_once(']'))
    {
        (h, p.strip_prefix(':'))
    } else if rest.matches(':').count() == 1 {
        rest.split_once(':')
            .map_or((rest, None), |(h, p)| (h, Some(p)))
    } else {
        (rest, None)
    };
    let port = port.and_then(|p| p.parse().ok()).unwrap_or(22);
    (user.into(), host.into(), port)
}

pub struct ImportService {
    hosts: Arc<HostService>,
}

impl ImportService {
    pub fn new(hosts: Arc<HostService>) -> Self {
        Self { hosts }
    }

    pub fn preview(&self, format: ImportFormat, text: &str) -> AppResult<Vec<Candidate>> {
        let mut list = match format {
            ImportFormat::SshConfig => ssh_config::parse(text),
            ImportFormat::Csv => csv::parse(text)?,
            ImportFormat::Putty => putty::parse(text),
            ImportFormat::MobaXterm => mobaxterm::parse(text),
        };
        let existing = self.hosts.list()?;
        for c in &mut list {
            c.duplicate = existing.iter().any(|h| {
                h.hostname.eq_ignore_ascii_case(&c.draft.hostname)
                    && h.port == c.draft.port
                    && h.username == c.draft.username
            });
        }
        if list.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Nenhum host encontrado neste arquivo",
                "No hosts found in this file",
            )));
        }
        Ok(list)
    }

    /// Cria os hosts escolhidos e depois liga os saltos, que podem vir em qualquer ordem.
    pub fn commit(&self, candidates: Vec<Candidate>) -> AppResult<usize> {
        let mut by_name: HashMap<String, HostId> = self
            .hosts
            .list()?
            .into_iter()
            .map(|h| (h.label, h.id))
            .collect();
        let mut created = Vec::new();
        for mut c in candidates {
            // Sem usuário no arquivo, vale o mesmo que no ssh: o usuário atual.
            if c.draft.username.is_empty() && c.draft.options.protocol != Protocol::Telnet {
                c.draft.username = std::env::var("USER")
                    .or_else(|_| std::env::var("USERNAME"))
                    .unwrap_or_else(|_| "root".into());
            }
            let secret = c.password.map_or(SecretChange::Keep, SecretChange::Set);
            let host = self
                .hosts
                .create(c.draft.clone(), secret, SecretChange::Keep)?;
            by_name.insert(host.label.clone(), host.id.clone());
            created.push((host.id, c.draft, c.jumps));
        }
        let total = created.len();
        for (id, mut draft, jumps) in created {
            if jumps.is_empty() {
                continue;
            }
            for jump in jumps {
                let jump_id = match by_name.get(&jump) {
                    Some(id) => id.clone(),
                    None => {
                        let (user, host, port) = split_user_host_port(&jump);
                        let user = if user.is_empty() {
                            draft.username.clone()
                        } else {
                            user
                        };
                        let mut d = Candidate::new(&jump, &host, port, &user).draft;
                        d.auth = draft.auth.clone();
                        let h = self
                            .hosts
                            .create(d, SecretChange::Keep, SecretChange::Keep)?;
                        by_name.insert(jump, h.id.clone());
                        h.id
                    }
                };
                draft.options.jump_host_ids.push(jump_id);
            }
            self.hosts
                .update(&id, draft, SecretChange::Keep, SecretChange::Keep)?;
        }
        Ok(total)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separa_usuario_host_e_porta() {
        let t = |s| split_user_host_port(s);
        assert_eq!(t("a@b:2222"), ("a".into(), "b".into(), 2222));
        assert_eq!(t("b"), ("".into(), "b".into(), 22));
        assert_eq!(t("a@[::1]:23"), ("a".into(), "::1".into(), 23));
        assert_eq!(t("fe80::1"), ("".into(), "fe80::1".into(), 22));
    }

    #[test]
    fn decodifica_utf16() {
        assert_eq!(decode_text(&[0xFF, 0xFE, b'o', 0, b'i', 0]), "oi");
    }
}
