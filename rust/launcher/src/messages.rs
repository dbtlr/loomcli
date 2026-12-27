use std::path::Path;

use loomcli_style::escape_control_characters;

pub const CWD: &str =
    "Cannot find the current directory. Change to an accessible directory and try again.";

pub fn manifest(path: &Path) -> String {
    format!(
        "Cannot read {} as a Cargo manifest. Check its permissions and TOML syntax.",
        escape_control_characters(&path.to_string_lossy())
    )
}

pub fn pin(scope: &str) -> String {
    format!(
        "Set {}.metadata.loom.cli-version in Cargo.toml to an exact CLI version such as \"0.22.0\".",
        escape_control_characters(scope)
    )
}

pub const HOME: &str = "Set HOME or XDG_CACHE_HOME to an absolute path for the Loom CLI cache.";
pub const PLATFORM: &str =
    "No Loom CLI binary is available for this host. Use Linux or macOS on x64 or arm64.";
pub const CURL: &str =
    "Cannot start curl. Install curl and put it on PATH to download the Loom CLI.";

pub fn cache(path: &Path) -> String {
    format!(
        "Cannot use the Loom CLI cache at {}. Check its permissions and free space or set XDG_CACHE_HOME to a writable directory.",
        escape_control_characters(&path.to_string_lossy())
    )
}

pub fn download(url: &str) -> String {
    format!(
        "Cannot download {}. Check your connection and that the release is available.",
        escape_control_characters(url)
    )
}

pub fn checksum(asset: &str, version: &str) -> String {
    format!(
        "Cannot verify {} against SHA256SUMS for Loom CLI {}. Check the release and try again.",
        escape_control_characters(asset),
        escape_control_characters(version)
    )
}

pub fn execute(path: &Path) -> String {
    format!(
        "Cannot run {}. Check that the cache allows execution or set XDG_CACHE_HOME to another directory.",
        escape_control_characters(&path.to_string_lossy())
    )
}

pub const MOVE: &str = "Move package.metadata.loom.cli-version to [workspace.metadata.loom] in the workspace root's Cargo.toml so all members use the same CLI version.";

pub fn workspace(dir: &Path, root: &Path) -> String {
    format!(
        "{} names no workspace at {}. Set package.workspace to the workspace root's directory.",
        escape_control_characters(&dir.join("Cargo.toml").to_string_lossy()),
        escape_control_characters(&root.join("Cargo.toml").to_string_lossy())
    )
}
