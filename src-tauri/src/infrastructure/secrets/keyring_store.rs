use crate::application::ports::SecretStore;
use crate::domain::{AppError, AppResult};

/// Guarda senhas e passphrases no cofre nativo do sistema operacional:
/// Keychain (macOS), Credential Manager (Windows) ou Secret Service (Linux).
/// Nada disso vai para o disco do app.
pub struct KeyringSecretStore {
    service: String,
}

impl KeyringSecretStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, key: &str) -> AppResult<keyring::Entry> {
        keyring::Entry::new(&self.service, key).map_err(friendly)
    }
}

impl SecretStore for KeyringSecretStore {
    fn get(&self, key: &str) -> AppResult<Option<String>> {
        match self.entry(key)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(friendly(e)),
        }
    }

    fn set(&self, key: &str, secret: &str) -> AppResult<()> {
        self.entry(key)?.set_password(secret).map_err(friendly)
    }

    fn delete(&self, key: &str) -> AppResult<()> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(friendly(e)),
        }
    }
}

/// Mensagem útil quando o sistema não tem cofre de senhas disponível.
fn friendly(e: keyring::Error) -> AppError {
    match e {
        keyring::Error::NoDefaultStore | keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            AppError::secret(crate::trf!(
                "nenhum cofre de senhas disponível ({e}). No Linux, ative o GNOME Keyring ou o KWallet; \
                 ou desmarque \"Guardar no cofre\" para digitar a senha a cada conexão.", "no password vault available ({e}). On Linux, enable GNOME Keyring or KWallet; \
                 or uncheck \"Save in the vault\" to type the password on each connection."
            ))
        }
        other => AppError::secret(other),
    }
}
