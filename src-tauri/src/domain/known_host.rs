//! Regras de verificação da chave do servidor (known_hosts).
//! A lógica é pura: recebe as chaves já registradas e a chave apresentada,
//! e devolve um veredito. Ler e gravar o arquivo é papel da infraestrutura.

use serde::Serialize;

/// Chave pública de servidor, já reduzida ao que o domínio precisa.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKey {
    pub algorithm: String,
    /// Chave em formato OpenSSH (`ssh-ed25519 AAAA...`).
    pub openssh: String,
    /// Impressão digital SHA-256 (`SHA256:...`).
    pub fingerprint: String,
}

/// Uma linha do known_hosts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    /// `host` para a porta 22 ou `[host]:porta` para as outras, como no OpenSSH.
    pub pattern: String,
    pub key: HostKey,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostKeyVerdict {
    /// A chave já é conhecida e confere.
    Trusted,
    /// Nunca vimos este servidor (ou este tipo de chave).
    Unknown,
    /// Já existe uma chave do mesmo tipo para este host, e é outra.
    Changed,
}

/// Monta o padrão de host usado pelo OpenSSH.
pub fn host_pattern(host: &str, port: u16) -> String {
    if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    }
}

/// Decide se a chave apresentada pelo servidor é confiável.
pub fn verify(known: &[KnownHost], host: &str, port: u16, presented: &HostKey) -> HostKeyVerdict {
    let pattern = host_pattern(host, port);
    let mut same_algorithm_seen = false;
    for entry in known.iter().filter(|k| k.pattern == pattern) {
        if entry.key.algorithm == presented.algorithm {
            if entry.key.openssh == presented.openssh {
                return HostKeyVerdict::Trusted;
            }
            same_algorithm_seen = true;
        }
    }
    if same_algorithm_seen {
        HostKeyVerdict::Changed
    } else {
        HostKeyVerdict::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(alg: &str, data: &str) -> HostKey {
        HostKey {
            algorithm: alg.into(),
            openssh: format!("{alg} {data}"),
            fingerprint: format!("SHA256:{data}"),
        }
    }

    #[test]
    fn padrao_de_porta() {
        assert_eq!(host_pattern("a.com", 22), "a.com");
        assert_eq!(host_pattern("a.com", 2222), "[a.com]:2222");
    }

    #[test]
    fn vereditos() {
        let known = vec![KnownHost {
            pattern: "a.com".into(),
            key: key("ssh-ed25519", "AAA"),
        }];
        assert_eq!(
            verify(&known, "a.com", 22, &key("ssh-ed25519", "AAA")),
            HostKeyVerdict::Trusted
        );
        assert_eq!(
            verify(&known, "a.com", 22, &key("ssh-ed25519", "BBB")),
            HostKeyVerdict::Changed
        );
        assert_eq!(
            verify(&known, "a.com", 22, &key("rsa-sha2-512", "CCC")),
            HostKeyVerdict::Unknown
        );
        assert_eq!(
            verify(&known, "a.com", 2222, &key("ssh-ed25519", "AAA")),
            HostKeyVerdict::Unknown
        );
    }
}
