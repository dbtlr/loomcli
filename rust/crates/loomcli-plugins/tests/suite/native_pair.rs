//! Two folders that the text copy of the environment cannot tell apart, for the cases that show a
//! folder is named by its variable's exact bytes. They need a file system that accepts a name
//! outside UTF-8, which macOS's does not.

use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};

/// Creates, under `root`, the selected folder, whose name is `name` and byte 0xFF, and the folder
/// its text spells, whose name ends in U+FFFD.
pub fn pair(root: &Path, name: &str) -> (PathBuf, PathBuf) {
    let mut bytes = name.as_bytes().to_vec();
    bytes.push(0xff);
    let selected = root.join(OsString::from_vec(bytes));
    let spelled = root.join(format!("{name}\u{fffd}"));
    fs::create_dir(&selected).unwrap();
    fs::create_dir(&spelled).unwrap();
    (selected, spelled)
}

/// What the installation record says of a path outside UTF-8.
pub const PATH_NOT_UTF8: &str = "The installation record holds UTF-8 paths, and the path of a file it would list is not UTF-8. Use a folder whose path is UTF-8, then run the command again.\n";
