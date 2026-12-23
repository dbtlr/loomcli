//! The installation and command shared by update notices and the refusal to replace a binary.

use std::borrow::Cow;
use std::path::Path;

use loomcli_core::{
    CargoPackage, DirectoryFacts, Host, Installation, package_manager_installation,
};

pub(super) const SCRIPT: &str = "script";

/// A matching record stays in the host facts. Before suggesting or permitting an update, check
/// whether its path points into a package manager's layout. A vanished path still reads as recorded.
pub(super) fn effective_installation(host: &Host) -> Option<Cow<'_, Installation>> {
    let installation = host.release.installation.as_ref()?;
    if installation.method != SCRIPT {
        return Some(Cow::Borrowed(installation));
    }
    let managed =
        package_manager_installation(&DirectoryFacts::from(host), Path::new(&installation.path));
    Some(managed.map_or(Cow::Borrowed(installation), Cow::Owned))
}

/// The crate of a Cargo installation from crates.io whose name can form a command.
pub(super) fn crates_io_package(installation: &Installation) -> Option<&CargoPackage> {
    installation
        .cargo
        .as_ref()
        .filter(|package| package.is_crates_io() && is_crate_name(&package.name))
}

/// An installation with enough facts to suggest a command.
pub(super) enum UpgradeCommand {
    Script(String),
    Brew(String),
    Cargo(String),
}

impl UpgradeCommand {
    pub(super) fn for_notice(
        name: &str,
        installation: &Installation,
        has_asset: bool,
    ) -> Option<Self> {
        if installation.method == SCRIPT && has_asset && installation.digest.is_some() {
            return Some(Self::Script(name.to_owned()));
        }
        Self::for_manager(installation)
    }

    /// Cargo accepts a named version or, on stable, chooses the latest version itself.
    pub(super) fn for_refusal(
        installation: &Installation,
        has_version: bool,
        channel: &str,
    ) -> Option<Self> {
        match Self::for_manager(installation)? {
            Self::Cargo(_) if !has_version && channel != "stable" => None,
            command => Some(command),
        }
    }

    fn for_manager(installation: &Installation) -> Option<Self> {
        match installation.method.as_str() {
            "brew" => installation
                .formula
                .as_deref()
                .filter(|formula| is_formula_name(formula))
                .map(|formula| Self::Brew(formula.to_owned())),
            "cargo" => {
                crates_io_package(installation).map(|package| Self::Cargo(package.name.clone()))
            }
            _ => None,
        }
    }
}

/// Homebrew's formula name allow-list. The command presents the formula as an unquoted word.
fn is_formula_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let alphanumeric = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    bytes.next().is_some_and(alphanumeric)
        && bytes.all(|byte| alphanumeric(byte) || matches!(byte, b'+' | b'-' | b'.' | b'@' | b'_'))
}

/// A crates.io package name must be safe to present as one unquoted argument.
fn is_crate_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    bytes.next().is_some_and(plain) && bytes.all(|byte| plain(byte) || byte == b'-')
}
