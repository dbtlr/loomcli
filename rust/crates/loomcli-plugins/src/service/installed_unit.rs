//! What the unit file on disk says of a system service: the account it runs as, the file its output
//! goes to, and the variables it sets. Every account can read that file, and it holds whatever the settings say now.

use std::fs;
use std::path::Path;

use loomcli_core::{Error, FatalError};

use super::backend::Scope;
use super::command_phrases::command_of;
use super::prepare::Prepared;
use super::unit::UnitNames;
use super::{Child, messages};

/// What a system service's unit names, or `None` for a user's, a missing, or an unreadable unit.
pub(super) fn installed_names(prepared: &Prepared<'_>) -> Option<UnitNames> {
    if prepared.unit.scope.is_user() {
        return None;
    }
    let unit = fs::read(&prepared.unit.path).ok()?;
    Some(prepared.backend.named_in(&String::from_utf8_lossy(&unit)))
}

/// Fails a start whose output file is gone, because the manager would create one others can read.
pub(super) fn require_output(prepared: &Prepared<'_>) -> Result<(), Error> {
    let UnitNames {
        account, output, ..
    } = installed_names(prepared).unwrap_or_default();
    let Some(output) = output.filter(|output| !Path::new(output).exists()) else {
        return Ok(());
    };
    let command = command_of(
        prepared.unit.name,
        &Scope::System { account },
        Child::Install,
        &prepared.unit.flags,
    );
    let sentence = messages::output_missing(Path::new(&output), command);
    Err(FatalError::new(sentence).into())
}
