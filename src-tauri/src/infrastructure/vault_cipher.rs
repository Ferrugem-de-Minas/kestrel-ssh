use aes_gcm::{
    aead::{Aead, KeyInit, Payload},
    Aes256Gcm,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::application::ports::VaultCipher;
use crate::domain::{AppError, AppResult};

const FORMAT: &str = "kestrel-backup";
/// 64 MiB e 3 voltas: caro para quem tenta adivinhar a senha, rápido para quem a sabe.
const MEMORY_KIB: u32 = 64 * 1024;
const ROUNDS: u32 = 3;

/// Envelope JSON do backup. Só o `data` é secreto.
#[derive(Serialize, Deserialize)]
struct Envelope {
    format: String,
    version: u32,
    salt: String,
    nonce: String,
    data: String,
}

/// Argon2id para derivar a chave e AES-256-GCM para cifrar e autenticar.
pub struct PasswordCipher;

fn cipher(password: &str, salt: &[u8]) -> AppResult<Aes256Gcm> {
    let params = Params::new(MEMORY_KIB, ROUNDS, 1, Some(32)).map_err(AppError::secret)?;
    let mut key = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(AppError::secret)?;
    Aes256Gcm::new_from_slice(&key).map_err(AppError::secret)
}

impl VaultCipher for PasswordCipher {
    fn seal(&self, password: &str, plain: &[u8]) -> AppResult<String> {
        let salt: [u8; 16] = rand::random();
        let nonce: [u8; 12] = rand::random();
        let data = cipher(password, &salt)?
            .encrypt(
                &nonce.into(),
                Payload {
                    msg: plain,
                    aad: FORMAT.as_bytes(),
                },
            )
            .map_err(AppError::secret)?;
        serde_json::to_string_pretty(&Envelope {
            format: FORMAT.into(),
            version: 1,
            salt: B64.encode(salt),
            nonce: B64.encode(nonce),
            data: B64.encode(data),
        })
        .map_err(AppError::storage)
    }

    fn open(&self, password: &str, sealed: &str) -> AppResult<Vec<u8>> {
        let not_backup = || {
            AppError::validation(crate::i18n::tr(
                "Este arquivo não é um backup do Kestrel",
                "This file is not a Kestrel backup",
            ))
        };
        let e: Envelope = serde_json::from_str(sealed).map_err(|_| not_backup())?;
        if e.format != FORMAT || e.version != 1 {
            return Err(not_backup());
        }
        let decode = |s: &str| B64.decode(s).map_err(|_| not_backup());
        let nonce: [u8; 12] = decode(&e.nonce)?.try_into().map_err(|_| not_backup())?;
        cipher(password, &decode(&e.salt)?)?
            .decrypt(
                &nonce.into(),
                Payload {
                    msg: &decode(&e.data)?,
                    aad: FORMAT.as_bytes(),
                },
            )
            .map_err(|_| {
                AppError::validation(crate::i18n::tr(
                    "Senha do backup incorreta ou arquivo alterado",
                    "Wrong backup password or modified file",
                ))
            })
    }

    fn new_key(&self) -> [u8; 32] {
        rand::random()
    }

    fn seal_with(&self, key: &[u8; 32], name: &str, plain: &[u8]) -> AppResult<String> {
        let nonce: [u8; 12] = rand::random();
        let data = Aes256Gcm::new_from_slice(key)
            .map_err(encoded)?
            .encrypt(
                &nonce.into(),
                Payload {
                    msg: plain,
                    aad: name.as_bytes(),
                },
            )
            .map_err(encoded)?;
        let sealed = Sealed {
            nonce: B64.encode(nonce),
            data: B64.encode(data),
        };
        serde_json::to_string(&sealed)
            .map(|s| s + "\n")
            .map_err(AppError::storage)
    }

    fn open_with(&self, key: &[u8; 32], name: &str, sealed: &str) -> Option<Vec<u8>> {
        let s: Sealed = serde_json::from_str(sealed).ok()?;
        let nonce: [u8; 12] = B64.decode(s.nonce).ok()?.try_into().ok()?;
        Aes256Gcm::new_from_slice(key)
            .ok()?
            .decrypt(
                &nonce.into(),
                Payload {
                    msg: &B64.decode(s.data).ok()?,
                    aad: name.as_bytes(),
                },
            )
            .ok()
    }

    fn digest(&self, key: &[u8; 32], data: &[u8]) -> String {
        let hash = Sha256::new()
            .chain_update(b"kestrel-team")
            .chain_update(key)
            .chain_update(data)
            .finalize();
        hash.iter().map(|b| format!("{b:02x}")).collect()
    }
}

fn encoded(e: impl ToString) -> AppError {
    AppError::secret(e)
}

/// Um item do cofre de equipe: nonce e conteúdo cifrado, numa linha.
#[derive(Serialize, Deserialize)]
struct Sealed {
    nonce: String,
    data: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cifra_e_recusa_senha_errada() {
        let sealed = PasswordCipher.seal("senha longa", b"dados").unwrap();
        assert!(!sealed.contains("dados"));
        assert_eq!(
            PasswordCipher.open("senha longa", &sealed).unwrap(),
            b"dados"
        );
        assert!(PasswordCipher.open("outra", &sealed).is_err());
        assert!(PasswordCipher.open("x", "{}").is_err());
    }
}
