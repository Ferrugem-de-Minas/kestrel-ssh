//! Perguntas do servidor durante o login (2FA, OTP). O backend emite um evento,
//! a interface mostra o diálogo e responde com `auth_prompt_answer`.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;

use crate::application::ports::{AuthPrompt, AuthPrompter};

const TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Default)]
pub struct PendingPrompts(Mutex<HashMap<String, oneshot::Sender<Option<Vec<String>>>>>);

pub struct EventPrompter {
    pub app: AppHandle,
    pub pending: Arc<PendingPrompts>,
}

#[derive(Clone, Serialize)]
struct PromptEvent {
    id: String,
    #[serde(flatten)]
    prompt: AuthPrompt,
}

#[async_trait]
impl AuthPrompter for EventPrompter {
    async fn ask(&self, prompt: AuthPrompt) -> Option<Vec<String>> {
        let id = uuid::Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.0.lock().unwrap().insert(id.clone(), tx);
        let event = PromptEvent {
            id: id.clone(),
            prompt,
        };
        let answer = match self.app.emit("auth-prompt", event) {
            Ok(()) => tokio::time::timeout(TIMEOUT, rx).await.ok(),
            Err(_) => None,
        };
        self.pending.0.lock().unwrap().remove(&id);
        answer.and_then(Result::ok).flatten()
    }
}

#[tauri::command]
pub fn auth_prompt_answer(
    pending: State<'_, Arc<PendingPrompts>>,
    id: String,
    answers: Option<Vec<String>>,
) {
    if let Some(tx) = pending.0.lock().unwrap().remove(&id) {
        let _ = tx.send(answers);
    }
}
