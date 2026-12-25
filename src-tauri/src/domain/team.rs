//! Cofre de equipe: um grupo de hosts compartilhado por uma pasta ou um repositório Git.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Onde fica o cofre. Quem guarda os arquivos nunca vê o conteúdo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TeamLocation {
    /// Pasta de rede, Syncthing, Dropbox…
    Folder { path: String },
    /// Repositório Git, com o login que o `git` deste computador já usa.
    Git { url: String },
}

/// Um cofre em que este computador participa. A chave fica no cofre do sistema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub id: String,
    pub name: String,
    pub location: TeamLocation,
    /// Grupo daqui que é compartilhado, com os subgrupos.
    pub group: String,
    /// Senhas e chaves privadas também vão.
    pub secrets: bool,
    pub key_id: String,
    pub last_sync: Option<i64>,
    /// Como cada item estava na última vez que os dois lados ficaram iguais.
    #[serde(default)]
    pub bases: BTreeMap<String, String>,
}

/// Marca, nas bases, de um item excluído do cofre.
pub const DELETED: &str = "deleted";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Remote<'a> {
    /// Sem arquivo: ninguém mandou ainda, ou a pasta voltou no tempo.
    Absent,
    /// Alguém excluiu.
    Deleted,
    Some(&'a str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Nothing,
    /// Os dois lados já estão iguais: só anota.
    Adopt,
    Send,
    SendDeletion,
    Receive,
    DeleteHere,
    /// Mudou nos dois lados: só uma pessoa sabe qual vale.
    Conflict,
}

/// O que fazer com um item. `base` é o estado da última sincronização.
/// Um arquivo que sumiu nunca vira exclusão: a pasta pode só estar fora do ar.
pub fn decide(base: Option<&str>, here: Option<&str>, there: Remote, elsewhere: bool) -> Step {
    match (here, there) {
        (Some(h), Remote::Some(t)) if h == t => Step::Adopt,
        (Some(h), Remote::Some(t)) => match base {
            Some(b) if b == t => Step::Send,
            Some(b) if b == h => Step::Receive,
            _ => Step::Conflict,
        },
        (Some(h), Remote::Deleted) => match base {
            Some(b) if b == h => Step::DeleteHere,
            // Excluí e pus de volta.
            Some(DELETED) => Step::Send,
            _ => Step::Conflict,
        },
        (Some(_), Remote::Absent) => Step::Send,
        (None, Remote::Some(t)) => match base {
            Some(b) if b == t => Step::SendDeletion,
            None | Some(DELETED) if !elsewhere => Step::Receive,
            _ => Step::Conflict,
        },
        (None, Remote::Deleted) => Step::Adopt,
        (None, Remote::Absent) => Step::Nothing,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decide_sem_perder_nada() {
        use Remote::{Absent, Deleted, Some as There};
        let d = |b, h, t| decide(b, h, t, false);
        assert_eq!(d(None, Some("a"), There("a")), Step::Adopt);
        assert_eq!(d(Some("a"), Some("b"), There("a")), Step::Send);
        assert_eq!(d(Some("a"), Some("a"), There("b")), Step::Receive);
        assert_eq!(d(Some("a"), Some("b"), There("c")), Step::Conflict);
        assert_eq!(d(None, Some("a"), There("b")), Step::Conflict);
        // Exclusões só valem para quem não mudou o item desde então.
        assert_eq!(d(Some("a"), Some("a"), Deleted), Step::DeleteHere);
        assert_eq!(d(Some("a"), Some("b"), Deleted), Step::Conflict);
        assert_eq!(d(None, Some("a"), Deleted), Step::Conflict);
        assert_eq!(d(Some(DELETED), Some("a"), Deleted), Step::Send);
        assert_eq!(d(Some("a"), None, There("a")), Step::SendDeletion);
        assert_eq!(d(Some("a"), None, There("b")), Step::Conflict);
        // Uma pasta vazia não apaga os hosts de ninguém.
        assert_eq!(d(Some("a"), Some("a"), Absent), Step::Send);
        assert_eq!(d(Some("a"), None, Absent), Step::Nothing);
        assert_eq!(d(None, None, There("a")), Step::Receive);
        // Um cofre não toma um host que está em outro grupo.
        assert_eq!(decide(None, None, There("a"), true), Step::Conflict);
    }
}
