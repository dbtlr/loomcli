#![allow(clippy::unwrap_used, clippy::panic)]

use std::fs;
use std::path::{Path, PathBuf};

use loomcli_core::{Error, FailureFacts, FatalError, nowrap};

use super::{InstallationError, retired_path};

#[cfg(all(
    test,
    any(
        feature = "service",
        feature = "completion",
        feature = "skills",
        feature = "manpage"
    )
))]
pub(super) mod check_race;
#[cfg(test)]
pub(super) mod folder_cleanup;

struct Sandbox(PathBuf);

impl Sandbox {
    fn new() -> Self {
        let path = retired_path(&std::env::temp_dir().join("loom-installation-test"));
        fs::create_dir(&path).unwrap();
        Self(path.canonicalize().unwrap())
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_changed_meanwhile(error: InstallationError, path: &Path) {
    assert_fatal(
        error,
        &format!(
            "Cannot write {} because another run changed the folder at the same time. Wait for that run to finish, then run the command again.",
            nowrap(path.to_str().unwrap())
        ),
    );
}

fn assert_fatal(error: InstallationError, message: &str) {
    let error = Error::from(error);
    let failure = error
        .downcast_failure::<FatalError>()
        .unwrap_or_else(|| panic!("expected a fatal failure, got {error:?}"));
    assert_eq!(failure.message(), message);
}
