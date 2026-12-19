use crate::application::ports::SecretStore;
use crate::domain::{host::HostId, AppError, AppResult};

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

    fn entry(&self, host: &HostId) -> AppResult<keyring::Entry> {
        keyring::Entry::new(&self.service, &format!("host:{}", host.0)).map_err(friendly)
    }
}

impl SecretStore for KeyringSecretStore {
    fn get(&self, host: &HostId) -> AppResult<Option<String>> {
        match self.entry(host)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(friendly(e)),
        }
    }

    fn set(&self, host: &HostId, secret: &str) -> AppResult<()> {
        self.entry(host)?.set_password(secret).map_err(friendly)
    }

    fn delete(&self, host: &HostId) -> AppResult<()> {
        match self.entry(host)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(friendly(e)),
        }
    }
}

/// Mensagem útil quando o sistema não tem cofre de senhas disponível.
fn friendly(e: keyring::Error) -> AppError {
    match e {
        keyring::Error::NoDefaultStore | keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            AppError::secret(format!(
                "nenhum cofre de senhas disponível ({e}). No Linux, ative o GNOME Keyring ou o KWallet; \
                 ou desmarque \"Guardar no cofre\" para digitar a senha a cada conexão."
            ))
        }
        other => AppError::secret(other),
    }
}
