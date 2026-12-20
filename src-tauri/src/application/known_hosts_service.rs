use std::sync::Arc;

use super::ports::KnownHostsStore;
use crate::domain::{known_host::KnownHost, AppResult};

pub struct KnownHostsService {
    store: Arc<dyn KnownHostsStore>,
}

impl KnownHostsService {
    pub fn new(store: Arc<dyn KnownHostsStore>) -> Self {
        Self { store }
    }

    pub fn list(&self) -> AppResult<Vec<KnownHost>> {
        self.store.list()
    }

    pub fn forget(&self, pattern: &str, fingerprint: &str) -> AppResult<()> {
        self.store.remove(pattern, fingerprint)
    }

    pub fn import(&self, text: &str) -> AppResult<usize> {
        self.store.import(text)
    }
}
