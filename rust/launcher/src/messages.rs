use std::path::Path;

pub const CWD: &str =
    "Cannot find the current directory. Change to an accessible directory and try again.";

pub fn manifest(path: &Path) -> String {
    format!(
        "Cannot read {} as a Cargo manifest. Check its permissions and TOML syntax.",
        path.display().to_string().escape_debug()
    )
}

pub fn pin(scope: &str) -> String {
    format!(
        "Set {scope}.metadata.loom.cli-version in Cargo.toml to an exact CLI version such as \"0.22.0\"."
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
        path.display().to_string().escape_debug()
    )
}

pub fn download(url: &str) -> String {
    format!("Cannot download {url}. Check your connection and that the release is available.")
}

pub fn checksum(asset: &str, version: &str) -> String {
    format!(
        "Cannot verify {asset} against SHA256SUMS for Loom CLI {version}. Check the release and try again."
    )
}

pub fn execute(path: &Path) -> String {
    format!(
        "Cannot run {}. Check that the cache allows execution or set XDG_CACHE_HOME to another directory.",
        path.display().to_string().escape_debug()
    )
}

pub const MOVE: &str = "Move package.metadata.loom.cli-version to [workspace.metadata.loom] in the workspace root's Cargo.toml so all members use the same CLI version.";

pub fn workspace(dir: &Path, root: &Path) -> String {
    format!(
        "{} names no workspace at {}. Set package.workspace to the workspace root's directory.",
        dir.join("Cargo.toml").display().to_string().escape_debug(),
        root.join("Cargo.toml").display().to_string().escape_debug()
    )
}
