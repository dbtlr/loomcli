//! Installation methods inferred by the host from the running executable's location.

use std::path::Path;

use serde_json::Value;

use super::{DirectoryFacts, Installation, RECORD_LIMIT, absolute_variable, read_small_bytes};

/// Resolves `executable` through symbolic links and identifies its package-manager installation.
/// Outside Windows, the nearest `Cellar` ancestor with both a formula and a version directory
/// between it and the executable gives the formula. Otherwise, reads `.crates2.json` under an
/// absolute `CARGO_INSTALL_ROOT`, then under an absolute `CARGO_HOME`. With no absolute
/// `CARGO_HOME`, it uses `.cargo` under an absolute home folder. The executable must be in the
/// root's `bin` directory and appear in exactly one entry. The platform, environment, and home
/// folder come from `directories`.
#[must_use]
pub fn package_manager_installation(
    directories: &DirectoryFacts,
    executable: &Path,
) -> Option<Installation> {
    from_realpath(directories, &executable.canonicalize().ok()?)
}

pub(super) fn from_realpath(directories: &DirectoryFacts, running: &Path) -> Option<Installation> {
    let formula = match directories.platform.as_str() {
        "win32" => None,
        _ => brew_formula(running),
    };
    if let Some(formula) = formula {
        return Some(Installation::brew(running.to_str()?, formula));
    }
    cargo_installation(directories, running)
}

/// The nearest whole `Cellar` directory with at least a formula and version below it.
fn brew_formula(running: &Path) -> Option<&str> {
    let mut keg = running.parent()?;
    while let Some(formula) = keg.parent() {
        if formula
            .parent()?
            .file_name()
            .is_some_and(|name| name == "Cellar")
        {
            return formula.file_name()?.to_str();
        }
        keg = formula;
    }
    None
}

fn cargo_installation(directories: &DirectoryFacts, running: &Path) -> Option<Installation> {
    let env = directories.env();
    let install_root = absolute_variable(env, "CARGO_INSTALL_ROOT").map(Path::new);
    let default_home = directories.home().join(".cargo");
    let cargo_home = absolute_variable(env, "CARGO_HOME")
        .map(Path::new)
        .or_else(|| default_home.is_absolute().then_some(default_home.as_path()));
    [install_root, cargo_home]
        .into_iter()
        .flatten()
        .find_map(|root| cargo_at(root, running))
}

// Cargo's `CrateListingV2` and `InstallInfo` write `.crates2.json` in
// `src/ops/common_for_install_and_uninstall.rs`. `PackageId::serialize` in
// `src/workspace/package_id.rs` writes each key as "<crate> <version> (<source>)".
fn cargo_at(root: &Path, running: &Path) -> Option<Installation> {
    if root.join("bin").canonicalize().ok()? != running.parent()? {
        return None;
    }
    let binary = running.file_name()?.to_str()?;
    let contents = read_small_bytes(&root.join(".crates2.json"), RECORD_LIMIT)?;
    let record: Value = serde_json::from_slice(&contents).ok()?;
    let installs = record.get("installs")?.as_object()?;
    let mut owners = installs.iter().filter_map(|(package, entry)| {
        entry
            .get("bins")?
            .as_array()?
            .iter()
            .any(|name| name.as_str() == Some(binary))
            .then_some(package)
    });
    let owner = owners.next()?;
    if owners.next().is_some() {
        return None;
    }
    let (name, version, source) = cargo_package(owner)?;
    Some(Installation::cargo(
        running.to_str()?,
        name,
        version,
        source,
    ))
}

fn cargo_package(package: &str) -> Option<(&str, &str, &str)> {
    let (name_and_version, source) = package.split_once(" (")?;
    let (name, version) = name_and_version.split_once(' ')?;
    Some((name, version, source.strip_suffix(')')?))
}
