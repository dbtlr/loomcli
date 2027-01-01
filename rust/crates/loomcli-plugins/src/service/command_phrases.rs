//! The sentences that tell the operator to run a `service` Command. A system service's Command
//! needs `sudo`, `--system`, and for an install the account, so each has a sentence of its own that
//! repeats the whole Command, and a user service keeps the one it always had.

use std::path::Path;

use loomcli_core::Phrase;

use super::backend::{Flags, Scope, Unit};
use super::{Child, messages};

/// What stands for the account in an install Command when the run knows none.
const UNKNOWN_ACCOUNT: &str = "<account>";

/// A `service` Command as an operator types it once they have the permission it needs.
fn command_words(name: &str, scope: &Scope, child: Child, flags: &Flags) -> String {
    let command = format!("{name} service {}", child.word());
    match (scope, child) {
        (Scope::User, _) => command,
        (Scope::System { account }, Child::Install) => {
            let account = account.as_deref().unwrap_or(UNKNOWN_ACCOUNT);
            let system = flags.system_of(child);
            format!("{command} {system} {} {account}", flags.account)
        }
        (Scope::System { .. }, _) => format!("{command} {}", flags.system_of(child)),
    }
}

/// The step a diagnostic recommends. Direct callers may have no CLI route to a system service.
/// A displayed command needs `sudo` for a system service except for `status`.
pub(super) fn command_of(name: &str, scope: &Scope, child: Child, flags: &Flags) -> String {
    if !scope.is_user() && !flags.types_system(child) {
        return messages::system_through_host(child.word())
            .text()
            .to_owned();
    }
    let command = command_words(name, scope, child, flags);
    if scope.is_user() || child == Child::Status {
        command
    } else {
        format!("sudo {command}")
    }
}

/// The system service's form of a Command, for a run of the user's.
pub(super) fn system_command(name: &str, child: Child, flags: &Flags) -> String {
    command_of(name, &Scope::System { account: None }, child, flags)
}

/// The Command that installs a system service again, or none for a user service, whose sentences
/// name the Command themselves.
fn system_install(unit: &Unit<'_>) -> Option<String> {
    (!unit.scope.is_user()).then(|| command_of(unit.name, &unit.scope, Child::Install, &unit.flags))
}

pub(super) fn build(unit: &Unit<'_>, development: bool) -> Phrase {
    match &unit.scope {
        Scope::User => messages::build(unit.name, development),
        Scope::System { .. } if !unit.flags.types_system(Child::Install) => {
            messages::build_through_host(unit.name, development)
        }
        scope => messages::system_build(
            unit.name,
            development,
            command_words(unit.name, scope, Child::Install, &unit.flags),
        ),
    }
}

pub(super) fn changed(unit: &Unit<'_>, path: &Path) -> Phrase {
    match system_install(unit) {
        None => messages::changed(unit.name, path),
        Some(command) => messages::system_changed(unit.name, path, command),
    }
}

pub(super) fn control_character(unit: &Unit<'_>) -> Phrase {
    match system_install(unit) {
        None => messages::control_character(unit.name),
        Some(command) => messages::system_control_character(unit.name, command),
    }
}

pub(super) fn variable_not_utf8(unit: &Unit<'_>, variable: &str) -> Phrase {
    match system_install(unit) {
        None => messages::variable_not_utf8(unit.name, variable),
        Some(command) => messages::system_variable_not_utf8(unit.name, variable, command),
    }
}

pub(super) fn irregular(unit: &Unit<'_>, path: &Path) -> Phrase {
    match system_install(unit) {
        None => messages::irregular(unit.name, path),
        Some(command) => messages::system_irregular(path, command),
    }
}

pub(super) fn unit_owned_by_another(unit: &Unit<'_>) -> Phrase {
    match system_install(unit) {
        None => messages::unit_owned_by_another(unit.name, &unit.path),
        Some(command) => messages::system_unit_owned_by_another(&unit.path, command),
    }
}

pub(super) fn unrecorded(unit: &Unit<'_>, path: &Path) -> Phrase {
    match system_install(unit) {
        None => messages::unrecorded(unit.name, path),
        Some(command) => messages::system_unrecorded(unit.name, path, command),
    }
}

pub(super) fn output_folder_blocked(unit: &Unit<'_>, folder: &Path) -> Phrase {
    match system_install(unit) {
        None => messages::output_folder_blocked(unit.name, folder),
        Some(command) => messages::system_output_folder_blocked(folder, command),
    }
}

pub(super) fn output_folder_unwritable(unit: &Unit<'_>, folder: &Path, read_only: bool) -> Phrase {
    match system_install(unit) {
        None => messages::output_folder_unwritable(unit.name, folder, read_only),
        Some(command) => messages::system_output_folder_unwritable(folder, read_only, command),
    }
}

/// The refusal of a record `child` cannot read.
pub(super) fn record(unit: &Unit<'_>, record: &Path, child: Child) -> Phrase {
    match &unit.scope {
        Scope::User => messages::record(unit.name, record, child.word()),
        scope => messages::system_record(
            unit.name,
            record,
            command_of(unit.name, scope, child, &unit.flags),
        ),
    }
}

pub(super) fn not_installed(unit: &Unit<'_>) -> Phrase {
    match system_install(unit) {
        None => messages::not_installed(unit.name, unit.label),
        Some(command) => messages::system_not_installed(unit.label, command),
    }
}

pub(super) fn check_service_stopped(unit: &Unit<'_>, state: &str) -> Phrase {
    match &unit.scope {
        Scope::User => messages::check_service_stopped(unit.name, unit.label, state),
        scope => messages::system_check_service_stopped(
            unit.label,
            state,
            command_of(unit.name, scope, Child::Start, &unit.flags),
        ),
    }
}

pub(super) fn start_keeps_restarting(
    unit: &Unit<'_>,
    manager: &str,
    report: &str,
    exit: Option<u64>,
) -> Phrase {
    match &unit.scope {
        Scope::User => {
            messages::start_keeps_restarting(unit.name, unit.label, manager, report, exit)
        }
        scope => messages::system_start_keeps_restarting(
            unit.label,
            manager,
            report,
            exit,
            command_of(unit.name, scope, Child::Stop, &unit.flags),
        ),
    }
}
