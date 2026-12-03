//! The upgrade commands and package manager names that the plugin's sentences repeat.

use super::upgrade::UpgradeCommand;

/// The display name for a package manager that owns updates to its installations.
pub(super) fn manager_name(method: &str) -> Option<&'static str> {
    match method {
        "brew" => Some("Homebrew"),
        "cargo" => Some("Cargo"),
        _ => None,
    }
}

/// The suggested command. The sentence that contains it escapes it for display.
pub(super) fn upgrade_command_line(command: &UpgradeCommand, version: Option<&str>) -> String {
    match command {
        UpgradeCommand::Script(name) => format!("{name} self-update"),
        UpgradeCommand::Brew(formula) => format!("brew upgrade {formula}"),
        UpgradeCommand::Cargo(package) => match version {
            Some(version) => format!("cargo install {package}@{version}"),
            None => format!("cargo install {package}"),
        },
    }
}
