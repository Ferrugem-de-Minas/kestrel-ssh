use std::{path::Path, sync::Mutex};

use serde::{de::DeserializeOwned, Serialize};

use super::json_store::JsonCollection;
use crate::application::ports::Repository;
use crate::domain::{AppResult, Entity};

fn put<T: Entity>(items: &mut Vec<T>, item: T) {
    match items.iter_mut().find(|x| x.id() == item.id()) {
        Some(slot) => *slot = item,
        None => items.push(item),
    }
}

/// Uma coleção por arquivo JSON na pasta de dados.
pub struct JsonRepository<T>(JsonCollection<T>);

impl<T: Entity + Serialize + DeserializeOwned> JsonRepository<T> {
    pub fn open(dir: &Path, file: &str) -> AppResult<Self> {
        Ok(Self(JsonCollection::open(dir.join(file))?))
    }
}

impl<T: Entity + Serialize + DeserializeOwned> Repository<T> for JsonRepository<T> {
    fn list(&self) -> AppResult<Vec<T>> {
        Ok(self.0.all())
    }
    fn upsert(&self, item: T) -> AppResult<()> {
        self.0.mutate(|v| put(v, item))
    }
    fn delete(&self, id: &str) -> AppResult<()> {
        self.0.mutate(|v| v.retain(|x| x.id() != id))
    }
}

/// Coleção em memória, para os testes.
pub struct MemoryRepository<T>(Mutex<Vec<T>>);

impl<T> Default for MemoryRepository<T> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<T: Entity> Repository<T> for MemoryRepository<T> {
    fn list(&self) -> AppResult<Vec<T>> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn upsert(&self, item: T) -> AppResult<()> {
        put(&mut self.0.lock().unwrap(), item);
        Ok(())
    }
    fn delete(&self, id: &str) -> AppResult<()> {
        self.0.lock().unwrap().retain(|x| x.id() != id);
        Ok(())
    }
}
