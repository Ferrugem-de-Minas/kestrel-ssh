use russh::keys::{
    ssh_key::{private::RsaKeypair, LineEnding},
    Algorithm, Certificate, EcdsaCurve, HashAlg, PrivateKey, PublicKey,
};

use crate::application::ports::KeyTool;
use crate::domain::{
    keychain::{KeyKind, KeyMaterial},
    AppError, AppResult,
};

pub struct SshKeyTool;

fn invalid(e: impl std::fmt::Display) -> AppError {
    AppError::validation(crate::trf!("Chave inválida: {e}", "Invalid key: {e}"))
}

fn material(key: &PrivateKey, pem: String, encrypted: bool) -> AppResult<KeyMaterial> {
    let public = key.public_key();
    Ok(KeyMaterial {
        algorithm: public.algorithm().as_str().to_string(),
        public_key: public.to_openssh().map_err(invalid)?,
        fingerprint: public.fingerprint(HashAlg::Sha256).to_string(),
        private_pem: pem,
        encrypted,
        comment: public.comment().to_string(),
    })
}

impl KeyTool for SshKeyTool {
    fn generate(
        &self,
        kind: KeyKind,
        comment: &str,
        passphrase: Option<&str>,
    ) -> AppResult<KeyMaterial> {
        let mut rng = rand::rng();
        let ecdsa = |curve| Algorithm::Ecdsa { curve };
        let mut key = match kind {
            KeyKind::Ed25519 => PrivateKey::random(&mut rng, Algorithm::Ed25519),
            KeyKind::EcdsaP256 => PrivateKey::random(&mut rng, ecdsa(EcdsaCurve::NistP256)),
            KeyKind::EcdsaP384 => PrivateKey::random(&mut rng, ecdsa(EcdsaCurve::NistP384)),
            KeyKind::EcdsaP521 => PrivateKey::random(&mut rng, ecdsa(EcdsaCurve::NistP521)),
            KeyKind::Rsa2048 => RsaKeypair::random(&mut rng, 2048).map(PrivateKey::from),
            KeyKind::Rsa4096 => RsaKeypair::random(&mut rng, 4096).map(PrivateKey::from),
        }
        .map_err(invalid)?;
        key.set_comment(comment);
        let stored = match passphrase {
            Some(p) => key.encrypt(&mut rng, p).map_err(invalid)?,
            None => key.clone(),
        };
        let pem = stored.to_openssh(LineEnding::LF).map_err(invalid)?;
        material(&key, pem.to_string(), passphrase.is_some())
    }

    fn parse(&self, pem: &str, passphrase: Option<&str>) -> AppResult<KeyMaterial> {
        let pem = format!("{}\n", pem.trim().replace("\r\n", "\n"));
        if pem.starts_with("ssh-") || pem.starts_with("ecdsa-") {
            return Err(AppError::validation(crate::i18n::tr(
                "Esta é a chave pública. Escolha o arquivo da chave privada (sem .pub).",
                "This is the public key. Choose the private key file (without .pub).",
            )));
        }
        // Se abre sem passphrase, ela não é necessária, mesmo que tenha sido digitada.
        if let Ok(key) = russh::keys::decode_secret_key(&pem, None) {
            return material(&key, pem, false);
        }
        match (russh::keys::decode_secret_key(&pem, passphrase), passphrase) {
            (Ok(key), _) => material(&key, pem, true),
            (Err(_), Some(_)) => Err(AppError::validation(crate::i18n::tr(
                "Passphrase incorreta ou chave inválida",
                "Wrong passphrase or invalid key",
            ))),
            (Err(russh::keys::Error::KeyIsEncrypted), None) => {
                Err(AppError::validation(crate::i18n::tr(
                    "Esta chave tem passphrase. Digite-a para importar.",
                    "This key has a passphrase. Enter it to import the key.",
                )))
            }
            (Err(e), None) => Err(invalid(e)),
        }
    }

    fn check_certificate(&self, certificate: &str, public_key: &str) -> AppResult<()> {
        let cert = Certificate::from_openssh(certificate).map_err(|e| {
            AppError::validation(crate::trf!(
                "Certificado inválido: {e}",
                "Invalid certificate: {e}"
            ))
        })?;
        let key = PublicKey::from_openssh(public_key).map_err(invalid)?;
        if cert.public_key() != key.key_data() {
            return Err(AppError::validation(crate::i18n::tr(
                "Este certificado é de outra chave",
                "This certificate belongs to another key",
            )));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gera_e_reabre_com_e_sem_passphrase() {
        for kind in [KeyKind::Ed25519, KeyKind::EcdsaP256, KeyKind::EcdsaP521] {
            for pass in [None, Some("segredo")] {
                let k = SshKeyTool.generate(kind, "eu@aqui", pass).unwrap();
                assert!(k.public_key.ends_with("eu@aqui"));
                let again = SshKeyTool.parse(&k.private_pem, pass).unwrap();
                assert_eq!(again.fingerprint, k.fingerprint);
                assert_eq!(again.encrypted, pass.is_some());
                if pass.is_some() {
                    assert!(SshKeyTool.parse(&k.private_pem, None).is_err());
                    assert!(SshKeyTool.parse(&k.private_pem, Some("errada")).is_err());
                }
            }
        }
    }
}
