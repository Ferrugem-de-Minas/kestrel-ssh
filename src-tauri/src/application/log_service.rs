use std::{
    io::Write,
    sync::{Arc, Mutex},
};

use super::ports::{RecordingStore, Repository, SessionSink};
use crate::domain::{
    activity::{LogEntry, LogStatus},
    session::SessionEnded,
    AppError, AppResult,
};

/// Quantas conexões o histórico guarda, sem contar as marcadas.
const MAX_ENTRIES: usize = 500;
/// Limite de cada gravação, para um `tail -f` esquecido não encher o disco.
const MAX_RECORDING: usize = 20 * 1024 * 1024;

/// Histórico de conexões e gravações da saída dos terminais.
pub struct LogService {
    repo: Arc<dyn Repository<LogEntry>>,
    recordings: Arc<dyn RecordingStore>,
}

pub struct NewLog {
    pub id: String,
    pub host_id: Option<String>,
    pub title: String,
    pub address: String,
    pub protocol: String,
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

impl LogService {
    pub fn new(
        repo: Arc<dyn Repository<LogEntry>>,
        recordings: Arc<dyn RecordingStore>,
    ) -> AppResult<Self> {
        // Se o app fechou no meio de uma sessão, ela não está mais ativa.
        for mut e in repo.list()? {
            if e.status == LogStatus::Active {
                e.status = LogStatus::Ended;
                repo.upsert(e)?;
            }
        }
        Ok(Self { repo, recordings })
    }

    /// Mais recentes primeiro.
    pub fn list(&self) -> AppResult<Vec<LogEntry>> {
        let mut list = self.repo.list()?;
        list.sort_by_key(|e| std::cmp::Reverse(e.started_at));
        Ok(list)
    }

    fn entry(new: NewLog, status: LogStatus) -> LogEntry {
        LogEntry {
            id: new.id,
            host_id: new.host_id,
            title: new.title,
            address: new.address,
            protocol: new.protocol,
            started_at: now(),
            ended_at: None,
            status,
            error: None,
            has_recording: false,
            bookmarked: false,
        }
    }

    pub fn started(&self, new: NewLog, recorded: bool) -> AppResult<()> {
        let mut e = Self::entry(new, LogStatus::Active);
        e.has_recording = recorded;
        self.repo.upsert(e)?;
        self.prune()
    }

    pub fn failed(&self, new: NewLog, error: &AppError) -> AppResult<()> {
        let mut e = Self::entry(new, LogStatus::Failed);
        e.ended_at = Some(e.started_at);
        e.error = Some(error.to_string());
        self.repo.upsert(e)?;
        self.prune()
    }

    pub fn ended(&self, id: &str) -> AppResult<()> {
        if let Some(mut e) = self.repo.get(id)?.filter(|e| e.status == LogStatus::Active) {
            e.status = LogStatus::Ended;
            e.ended_at = Some(now());
            self.repo.upsert(e)?;
        }
        Ok(())
    }

    pub fn bookmark(&self, id: &str, on: bool) -> AppResult<()> {
        let mut e = self.repo.get(id)?.ok_or_else(|| {
            AppError::not_found(crate::i18n::tr("registro do histórico", "history entry"))
        })?;
        e.bookmarked = on;
        self.repo.upsert(e)
    }

    pub fn delete(&self, id: &str) -> AppResult<()> {
        self.recordings.delete(id)?;
        self.repo.delete(id)
    }

    /// Limpa o histórico, menos o que está marcado ou em uso.
    pub fn clear(&self) -> AppResult<()> {
        for e in self.repo.list()? {
            if !e.bookmarked && e.status != LogStatus::Active {
                self.delete(&e.id)?;
            }
        }
        Ok(())
    }

    pub fn recording(&self, id: &str) -> AppResult<Vec<u8>> {
        // O id vira nome de arquivo: só vale se for de um registro existente.
        self.repo.get(id)?.ok_or_else(|| {
            AppError::not_found(crate::i18n::tr("registro do histórico", "history entry"))
        })?;
        self.recordings.read(id)
    }

    /// Envolve o destino dos bytes para também gravá-los em disco.
    pub fn record(&self, id: &str, inner: Arc<dyn SessionSink>) -> AppResult<Arc<dyn SessionSink>> {
        Ok(Arc::new(RecordingSink {
            inner,
            file: Mutex::new((self.recordings.create(id)?, 0)),
        }))
    }

    fn prune(&self) -> AppResult<()> {
        let old: Vec<String> = self
            .list()?
            .into_iter()
            .filter(|e| !e.bookmarked && e.status != LogStatus::Active)
            .skip(MAX_ENTRIES)
            .map(|e| e.id)
            .collect();
        for id in old {
            self.delete(&id)?;
        }
        Ok(())
    }
}

struct RecordingSink {
    inner: Arc<dyn SessionSink>,
    file: Mutex<(Box<dyn Write + Send>, usize)>,
}

impl SessionSink for RecordingSink {
    fn on_data(&self, bytes: &[u8]) {
        {
            let mut guard = self.file.lock().unwrap();
            if guard.1 < MAX_RECORDING {
                let _ = guard.0.write_all(bytes);
                guard.1 += bytes.len();
            }
        }
        self.inner.on_data(bytes);
    }

    fn on_end(&self, ended: SessionEnded) {
        let _ = self.file.lock().unwrap().0.flush();
        self.inner.on_end(ended);
    }
}
