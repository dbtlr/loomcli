//! How a run knows that it is the application's system service: one variable the service's unit
//! sets, which `install`, the service itself, and `status` all read.

use std::path::PathBuf;

use loomcli_core::DirectoryFacts;
use serde_json::Value;

/// The account a system service runs as, as its unit's variable holds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct SystemService {
    pub(super) account: String,
    pub(super) uid: u32,
    pub(super) home: PathBuf,
}

/// The prefix of an application's variables: its name uppercased, `_` for the rest.
pub(super) fn variable_prefix(application: &str) -> String {
    application
        .chars()
        .flat_map(char::to_uppercase)
        .map(|character| match character {
            'A'..='Z' | '0'..='9' => character,
            _ => '_',
        })
        .collect()
}

/// The variable that tells a run it is the application's system service.
pub(crate) fn system_service_variable(application: &str) -> String {
    format!("{}_SYSTEM_SERVICE", variable_prefix(application))
}

/// The value a unit gives that variable.
#[cfg(feature = "service")]
pub(crate) fn system_service_value(account: &str, home: &str, uid: u32) -> String {
    serde_json::json!({ "account": account, "home": home, "uid": uid }).to_string()
}

/// The system service `host` says the run is, or none when the variable does not hold its three
/// facts.
pub(super) fn system_service_of(application: &str, host: &DirectoryFacts) -> Option<SystemService> {
    let value = host
        .env_os(&system_service_variable(application))?
        .to_str()?;
    let facts: Value = serde_json::from_str(value).ok()?;
    let account = facts.get("account")?.as_str()?;
    let home = PathBuf::from(facts.get("home")?.as_str()?);
    let uid = u32::try_from(facts.get("uid")?.as_u64()?).ok()?;
    (!account.is_empty() && home.is_absolute()).then(|| SystemService {
        account: account.to_owned(),
        uid,
        home,
    })
}
