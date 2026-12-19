use serde::{Serialize, Serializer};

use crate::domain::AppError;

/// Erro como o frontend recebe: `{ kind, message, ...campos }`.
#[derive(Debug)]
pub struct CommandError(pub AppError);

impl From<AppError> for CommandError {
    fn from(e: AppError) -> Self {
        Self(e)
    }
}

impl Serialize for CommandError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut value = serde_json::to_value(&self.0).map_err(serde::ser::Error::custom)?;
        if let Some(obj) = value.as_object_mut() {
            obj.insert("message".into(), self.0.to_string().into());
        }
        value.serialize(s)
    }
}

pub type CmdResult<T> = Result<T, CommandError>;
