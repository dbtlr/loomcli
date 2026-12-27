//! Shared entry point for the two Cargo-installed commands.
#[cfg(unix)]
mod cache;
mod messages;
#[cfg(unix)]
mod project;

use std::ffi::OsString;
use std::io::{self, Write};
use std::process::ExitCode;

/// Replace the launcher with the selected CLI, passing the operator's native argument words.
pub fn launch(args: impl Iterator<Item = OsString>) -> ExitCode {
    #[cfg(unix)]
    let error = match project::version().and_then(|version| cache::resolve(&version)) {
        Ok(path) => {
            use std::os::unix::process::CommandExt;
            let _ = std::process::Command::new(&path).args(args).exec();
            messages::execute(&path)
        }
        Err(error) => error,
    };
    #[cfg(not(unix))]
    let error = {
        drop(args);
        messages::PLATFORM
    };
    let _ = writeln!(io::stderr(), "loom: {error}");
    ExitCode::FAILURE
}
