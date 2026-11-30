use crate::env::resolve_xdg_paths;
use anyhow::Result;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

const SERVICE_NAME: &str = "io.github.jemraider21.OllamaStudio";

/// Cross-platform OS keyring secret store backed by Linux Secret Service (`libsecret`),
/// with a mode-0600 local fallback file when headless/test environments lack a D-Bus keyring.
pub struct SecretStore {
    fallback_path: PathBuf,
    use_keyring: bool,
    cache: Mutex<HashMap<String, bool>>,
}

impl SecretStore {
    pub fn new(config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        let use_keyring = std::env::var("OLLAMA_STUDIO_DISABLE_KEYRING").is_err()
            && keyring::Entry::new(SERVICE_NAME, "__probe__").is_ok();
        Self {
            fallback_path: dir.join("secrets.rust.json"),
            use_keyring,
            cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn is_available(&self) -> bool {
        self.use_keyring
    }

    fn read_fallback(&self) -> HashMap<String, String> {
        fs::read_to_string(&self.fallback_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    fn write_fallback(&self, map: &HashMap<String, String>) -> Result<()> {
        if let Some(parent) = self.fallback_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(map)?;
        fs::write(&self.fallback_path, body)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.fallback_path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    pub fn has_secret(&self, key: &str) -> bool {
        if let Ok(guard) = self.cache.lock() {
            if let Some(&val) = guard.get(key) {
                return val;
            }
        }
        let found = self.get_secret(key).is_some();
        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(key.to_string(), found);
        }
        found
    }

    pub fn set_secret(&self, key: &str, plaintext: &str) -> Result<()> {
        let mut stored_in_keyring = false;
        if self.use_keyring {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
                if entry.set_password(plaintext).is_ok() {
                    stored_in_keyring = true;
                }
            }
        }
        if !stored_in_keyring {
            let mut map = self.read_fallback();
            map.insert(key.to_string(), plaintext.to_string());
            self.write_fallback(&map)?;
        }
        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(key.to_string(), true);
        }
        Ok(())
    }

    pub fn get_secret(&self, key: &str) -> Option<String> {
        if self.use_keyring {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
                if let Ok(secret) = entry.get_password() {
                    if !secret.is_empty() {
                        return Some(secret);
                    }
                }
            }
        }
        self.read_fallback().remove(key)
    }

    pub fn delete_secret(&self, key: &str) {
        if self.use_keyring {
            if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, key) {
                let _ = entry.delete_credential();
            }
        }
        let mut map = self.read_fallback();
        if map.remove(key).is_some() {
            let _ = self.write_fallback(&map);
        }
        if let Ok(mut guard) = self.cache.lock() {
            guard.insert(key.to_string(), false);
        }
    }
}
