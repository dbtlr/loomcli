//! Searches the run's PATH in order before handing an absolute program path to the process handle.

use std::path::{Component, Path, PathBuf};

use loomcli_core::inputs::display_word;
use loomcli_core::{Env, Host, Log, LogFields, escape_control_characters};

use super::messages;

/// The first program named `name` in an absolute entry of `PATH`. Each entry is read by its exact
/// bytes, so a folder outside UTF-8 is searched and never the one its text spells. The Windows
/// branch reads the text in `host.env`.
pub(super) fn find_program(name: &str, host: &Host, log: &Log) -> Option<PathBuf> {
    let windows = host.platform == "win32";
    let suffixes: &[&str] = if windows { &[".com", ".exe"] } else { &[""] };
    let folders: Vec<PathBuf> = if windows {
        windows_path(&host.env)?
            .split(';')
            .map(PathBuf::from)
            .collect()
    } else {
        std::env::split_paths(host.env_os("PATH")?).collect()
    };
    for path in &folders {
        // On Windows, the reference considers a path rooted at the current drive absolute too.
        let absolute = if cfg!(windows) {
            path.has_root()
        } else {
            path.is_absolute()
        };
        if !absolute {
            continue;
        }
        for suffix in suffixes {
            let candidate = joined(path, &format!("{name}{suffix}"));
            if candidate.metadata().is_ok_and(|facts| facts.is_file())
                && (windows || may_execute(&candidate))
            {
                return Some(candidate);
            }
        }
        log.trace(
            messages::NOT_IN,
            LogFields::new()
                .field(
                    "folder",
                    escape_control_characters(&display_word(path.as_os_str())),
                )
                .field("program", escape_control_characters(name)),
        );
    }
    None
}

/// Windows uses the first case-insensitive match in key order, as libuv does.
fn windows_path(env: &Env) -> Option<&str> {
    env.iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("PATH"))
        .map(|(_, value)| value.as_str())
}

/// Joins a portable filename to a rooted directory, resolving dot segments before lookup.
fn joined(folder: &Path, name: &str) -> PathBuf {
    let mut path = PathBuf::new();
    for component in folder.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                path.pop();
            }
            other => path.push(other),
        }
    }
    path.join(name)
}

#[cfg(unix)]
fn may_execute(path: &Path) -> bool {
    rustix::fs::access(path, rustix::fs::Access::EXEC_OK).is_ok()
}

#[cfg(not(unix))]
fn may_execute(_: &Path) -> bool {
    true
}
