//! POSIX path text as Node's `path` module computes it, because the paths the plugin writes into
//! startup lines and the record must match the reference's byte for byte: `join` normalizes, and
//! `dirname` ignores trailing separators.

use std::ffi::{OsStr, OsString};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};

/// The path with `.` and empty segments removed and `..` resolved, a trailing separator kept, and
/// `.` for an empty result.
pub(super) fn normalize(path: &str) -> String {
    text(normalized(path.as_bytes()))
}

/// The parts joined with `/` and normalized.
pub(super) fn join(parts: &[&str]) -> String {
    text(joined(parts.iter().map(|part| part.as_bytes())))
}

/// The parts joined with `/` and normalized, each by its exact bytes, as a folder a variable names
/// or one under the home is.
pub(super) fn join_path(parts: &[&OsStr]) -> PathBuf {
    path(joined(parts.iter().map(|part| part.as_bytes())))
}

/// The folder above the path, `/` for a path directly under the root, and `.` for a bare name.
pub(super) fn dirname(path: &str) -> String {
    text(parent(path.as_bytes()))
}

/// [`dirname`] of a path by its exact bytes.
pub(super) fn dirname_path(of: &Path) -> PathBuf {
    path(parent(of.as_os_str().as_bytes()))
}

/// The result for parts that were text. Splitting and joining at `/` keeps them UTF-8.
fn text(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).into_owned()
}

fn path(bytes: Vec<u8>) -> PathBuf {
    PathBuf::from(OsString::from_vec(bytes))
}

fn normalized(path: &[u8]) -> Vec<u8> {
    if path.is_empty() {
        return b".".to_vec();
    }
    let absolute = path.starts_with(b"/");
    let trailing = path.ends_with(b"/");
    let mut kept: Vec<&[u8]> = Vec::new();
    for segment in path.split(|byte| *byte == b'/') {
        match segment {
            b"" | b"." => {}
            b".." => {
                if kept.last().is_some_and(|last| *last != b"..") {
                    kept.pop();
                } else if !absolute {
                    kept.push(b"..");
                }
            }
            other => kept.push(other),
        }
    }
    let mut joined = kept.join(&b'/');
    if joined.is_empty() && !absolute {
        joined.push(b'.');
    }
    if trailing && !joined.is_empty() && !joined.ends_with(b"/") {
        joined.push(b'/');
    }
    if absolute {
        joined.insert(0, b'/');
    }
    joined
}

fn joined<'a>(parts: impl Iterator<Item = &'a [u8]>) -> Vec<u8> {
    let kept: Vec<&[u8]> = parts.filter(|part| !part.is_empty()).collect();
    if kept.is_empty() {
        return b".".to_vec();
    }
    normalized(&kept.join(&b'/'))
}

fn parent(path: &[u8]) -> Vec<u8> {
    let trim = |bytes: &'_ [u8]| {
        let end = bytes.iter().rposition(|byte| *byte != b'/');
        end.map_or(0, |last| last + 1)
    };
    let trimmed = &path[..trim(path)];
    if trimmed.is_empty() {
        return if path.starts_with(b"/") { b"/" } else { b"." }.to_vec();
    }
    match trimmed.iter().rposition(|byte| *byte == b'/') {
        None => b".".to_vec(),
        Some(0) => b"/".to_vec(),
        Some(index) => trimmed[..trim(&trimmed[..index])].to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::{dirname, join, normalize};

    #[test]
    fn normalize_resolves_dots_and_keeps_a_trailing_separator() {
        assert_eq!(normalize("/a//b/./c/../d"), "/a/b/d");
        assert_eq!(normalize("/a/b/"), "/a/b/");
        assert_eq!(normalize("/../a"), "/a");
        assert_eq!(normalize("../a"), "../a");
        assert_eq!(normalize(""), ".");
        assert_eq!(normalize("/"), "/");
    }

    #[test]
    fn join_normalizes_and_dirname_ignores_trailing_separators() {
        assert_eq!(
            join(&["/home/me", ".local", "share"]),
            "/home/me/.local/share"
        );
        assert_eq!(join(&["/data/", "x", "..", "y"]), "/data/y");
        assert_eq!(dirname("/a/b/c"), "/a/b");
        assert_eq!(dirname("/a"), "/");
        assert_eq!(dirname("a"), ".");
        assert_eq!(dirname("/a/b/"), "/a");
    }
}
