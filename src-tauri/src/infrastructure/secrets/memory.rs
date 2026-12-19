use std::{collections::HashMap, sync::Mutex};

use crate::application::ports::SecretStore;
use crate::domain::{host::HostId, AppResult};

#[derive(Default)]
pub struct MemorySecretStore(Mutex<HashMap<String, String>>);

impl SecretStore for MemorySecretStore {
    fn get(&self, host: &HostId) -> AppResult<Option<String>> {
        Ok(self.0.lock().unwrap().get(&host.0).cloned())
    }
    fn set(&self, host: &HostId, secret: &str) -> AppResult<()> {
        self.0
            .lock()
            .unwrap()
            .insert(host.0.clone(), secret.to_string());
        Ok(())
    }
    fn delete(&self, host: &HostId) -> AppResult<()> {
        self.0.lock().unwrap().remove(&host.0);
        Ok(())
    }
}
