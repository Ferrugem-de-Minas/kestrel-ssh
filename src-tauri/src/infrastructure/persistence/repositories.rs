use std::path::Path;

use super::json_store::JsonCollection;
use crate::application::ports::{HostRepository, SnippetRepository};
use crate::domain::{
    host::{Host, HostId},
    snippet::Snippet,
    AppResult,
};

pub struct JsonHostRepository(JsonCollection<Host>);

impl JsonHostRepository {
    pub fn open(dir: &Path) -> AppResult<Self> {
        Ok(Self(JsonCollection::open(dir.join("hosts.json"))?))
    }
}

impl HostRepository for JsonHostRepository {
    fn list(&self) -> AppResult<Vec<Host>> {
        Ok(self.0.all())
    }
    fn get(&self, id: &HostId) -> AppResult<Option<Host>> {
        Ok(self.0.all().into_iter().find(|h| &h.id == id))
    }
    fn upsert(&self, host: Host) -> AppResult<()> {
        self.0
            .mutate(|v| match v.iter_mut().find(|h| h.id == host.id) {
                Some(slot) => *slot = host,
                None => v.push(host),
            })
    }
    fn delete(&self, id: &HostId) -> AppResult<()> {
        self.0.mutate(|v| v.retain(|h| &h.id != id))
    }
}

pub struct JsonSnippetRepository(JsonCollection<Snippet>);

impl JsonSnippetRepository {
    pub fn open(dir: &Path) -> AppResult<Self> {
        Ok(Self(JsonCollection::open(dir.join("snippets.json"))?))
    }
}

impl SnippetRepository for JsonSnippetRepository {
    fn list(&self) -> AppResult<Vec<Snippet>> {
        Ok(self.0.all())
    }
    fn upsert(&self, s: Snippet) -> AppResult<()> {
        self.0
            .mutate(|v| match v.iter_mut().find(|x| x.id == s.id) {
                Some(slot) => *slot = s,
                None => v.push(s),
            })
    }
    fn delete(&self, id: &str) -> AppResult<()> {
        self.0.mutate(|v| v.retain(|x| x.id != id))
    }
}
