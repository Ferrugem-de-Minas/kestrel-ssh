mod json_store;
pub mod repositories;

#[cfg(test)]
pub mod memory;

pub use repositories::{JsonHostRepository, JsonSnippetRepository};
