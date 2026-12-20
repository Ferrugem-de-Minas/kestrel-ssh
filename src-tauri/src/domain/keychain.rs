use serde::{Deserialize, Serialize};

/// Chave SSH guardada no app. A parte privada e a passphrase ficam no cofre do sistema.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyEntry {
    pub id: String,
    pub label: String,
    pub algorithm: String,
    /// Chave pública no formato OpenSSH.
    pub public_key: String,
    pub fingerprint: String,
    /// Certificado OpenSSH assinado por uma CA, se houver.
    #[serde(default)]
    pub certificate: Option<String>,
    pub has_passphrase: bool,
    pub created_at: i64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyKind {
    Ed25519,
    EcdsaP256,
    EcdsaP384,
    EcdsaP521,
    Rsa2048,
    Rsa4096,
}

/// Resultado de gerar ou ler uma chave: o que é público mais o PEM privado.
pub struct KeyMaterial {
    pub algorithm: String,
    pub public_key: String,
    pub fingerprint: String,
    pub private_pem: String,
    pub encrypted: bool,
    pub comment: String,
}

/// Usuário com senha ou chave, reutilizável em vários hosts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub id: String,
    pub label: String,
    pub username: String,
    /// Chave do chaveiro; sem ela, a identidade usa senha.
    pub key_id: Option<String>,
    pub has_password: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityDraft {
    pub label: String,
    pub username: String,
    pub key_id: Option<String>,
}
