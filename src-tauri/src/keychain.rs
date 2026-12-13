use keyring::Entry;

const SERVICE_NAME: &str = "com.jafar.app";

fn entry_for(server_id: &str) -> Result<Entry, String> {
    let account = format!("server:{}", server_id);
    Entry::new(SERVICE_NAME, &account).map_err(|e| format!("Keychain init error: {}", e))
}

pub fn set_server_secret(server_id: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Ok(());
    }
    let entry = entry_for(server_id)?;
    entry
        .set_password(secret)
        .map_err(|e| format!("Failed to store credential in OS keychain: {}", e))
}

pub fn get_server_secret(server_id: &str) -> Result<Option<String>, String> {
    let entry = entry_for(server_id)?;
    match entry.get_password() {
        Ok(val) => Ok(Some(val)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Failed to read credential from OS keychain: {}", e)),
    }
}

pub fn has_server_secret(server_id: &str) -> bool {
    match entry_for(server_id) {
        Ok(entry) => entry.get_password().is_ok(),
        Err(_) => false,
    }
}

pub fn delete_server_secret(server_id: &str) -> Result<(), String> {
    let entry = entry_for(server_id)?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed to delete credential from OS keychain: {}", e)),
    }
}
