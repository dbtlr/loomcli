//! Follow the workspace rule in docs/toolchain/build.md. Cargo's locate-project
//! rejects manifests that have no targets yet, including inputs to loom init.
use std::path::Path;
use std::{env, fs, io};
use toml::Table;

use crate::messages;

fn read(dir: &Path) -> Result<Option<Table>, String> {
    let path = dir.join("Cargo.toml");
    match fs::read_to_string(&path) {
        Ok(text) => text
            .parse()
            .map(Some)
            .map_err(|_| messages::manifest(&path)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(messages::manifest(&path)),
    }
}

fn pin(table: &Table, scope: &str) -> Result<Option<String>, String> {
    let mut current = table;
    for key in [scope, "metadata", "loom"] {
        let Some(value) = current.get(key) else {
            return Ok(None);
        };
        current = value.as_table().ok_or_else(|| messages::pin(scope))?;
    }
    let Some(value) = current.get("cli-version") else {
        return Ok(None);
    };
    let version = value.as_str().ok_or_else(|| messages::pin(scope))?;
    let parsed = semver::Version::parse(version).map_err(|_| messages::pin(scope))?;
    // A release component must still be a safe JavaScript integer after the CLI increments it.
    if !parsed.build.is_empty()
        || [parsed.major, parsed.minor, parsed.patch]
            .into_iter()
            .any(|n| n >= (1 << 53) - 1)
    {
        return Err(messages::pin(scope));
    }
    Ok(Some(version.to_owned()))
}

// Cargo compares literal paths (including directory prefixes) for this exclusion,
// even when the members list also contains globs.
fn covers(workspace: &Table, key: &str, dir: &Path, package: &Path) -> bool {
    workspace
        .get(key)
        .and_then(|v| v.as_array())
        .is_some_and(|entries| {
            entries.iter().filter_map(|v| v.as_str()).any(|name| {
                let mut path = dir.to_path_buf();
                for component in Path::new(name).components() {
                    if component == std::path::Component::ParentDir {
                        path.pop();
                    } else {
                        path.push(component);
                    }
                }
                package.starts_with(path)
            })
        })
}

fn root_at(dir: &Path, table: &Table, package: &Path) -> Result<Option<Table>, String> {
    if let Some(key) = table.get("package").and_then(|p| p.get("workspace")) {
        let root = dir.join(
            key.as_str()
                .ok_or_else(|| messages::manifest(&dir.join("Cargo.toml")))?,
        );
        return read(&root)?
            .filter(|t| t.get("workspace").is_some_and(|v| v.is_table()))
            .map(Some)
            .ok_or_else(|| messages::workspace(dir, &root));
    }
    let Some(value) = table.get("workspace") else {
        return Ok(None);
    };
    let workspace = value
        .as_table()
        .ok_or_else(|| messages::manifest(&dir.join("Cargo.toml")))?;
    if covers(workspace, "exclude", dir, package) && !covers(workspace, "members", dir, package) {
        return Ok(None);
    }
    Ok(Some(table.clone()))
}

fn workspace(package: &Path, table: &Table) -> Result<Option<Table>, String> {
    if let Some(root) = root_at(package, table, package)? {
        return Ok(Some(root));
    }
    for dir in package.ancestors().skip(1) {
        if let Some(ancestor) = read(dir)?
            && let Some(root) = root_at(dir, &ancestor, package)?
        {
            return Ok(Some(root));
        }
    }
    Ok(None)
}

fn selection(dir: &Path, table: &Table) -> Result<Option<String>, String> {
    let Some(root) = workspace(dir, table)? else {
        return pin(table, "package");
    };
    if let Some(version) = pin(&root, "workspace")? {
        return Ok(Some(version));
    }
    if [&root, table].iter().any(|t| {
        t.get("package")
            .and_then(|p| p.get("metadata"))
            .and_then(|m| m.get("loom"))
            .and_then(|l| l.get("cli-version"))
            .is_some()
    }) {
        return Err(messages::MOVE.into());
    }
    Ok(None)
}

pub fn version() -> Result<String, String> {
    let cwd = env::current_dir().map_err(|_| messages::CWD)?;
    let mut selected = None;
    for dir in cwd.ancestors() {
        if let Some(table) = read(dir)? {
            selected = selection(dir, &table)?;
            break;
        }
    }
    Ok(selected.unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_owned()))
}
