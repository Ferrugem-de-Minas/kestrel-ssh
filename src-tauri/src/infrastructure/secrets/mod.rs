mod keyring_store;
pub use keyring_store::KeyringSecretStore;

#[cfg(test)]
mod memory;
#[cfg(test)]
pub use memory::MemorySecretStore;
