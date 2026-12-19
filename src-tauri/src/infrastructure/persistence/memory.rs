//! Repositório em memória, usado nos testes da camada de aplicação.
use std::sync::Mutex;

use crate::application::ports::HostRepository;
use crate::domain::{
    host::{Host, HostId},
    AppResult,
};

#[derive(Default)]
pub struct MemoryHostRepository(Mutex<Vec<Host>>);

impl HostRepository for MemoryHostRepository {
    fn list(&self) -> AppResult<Vec<Host>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn get(&self, id: &HostId) -> AppResult<Option<Host>> {
        Ok(self.0.lock().unwrap().iter().find(|h| &h.id == id).cloned())
    }
    fn upsert(&self, host: Host) -> AppResult<()> {
        let mut v = self.0.lock().unwrap();
        v.retain(|h| h.id != host.id);
        v.push(host);
        Ok(())
    }
    fn delete(&self, id: &HostId) -> AppResult<()> {
        self.0.lock().unwrap().retain(|h| &h.id != id);
        Ok(())
    }
}
