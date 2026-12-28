#![allow(clippy::unwrap_used, clippy::panic)]

use std::cell::RefCell;
use std::fs;
use std::path::{Path, PathBuf};

use loomcli_core::{Error, FailureFacts, FatalError, nowrap};

use super::{InstallationError, Step, retired_path, set_probe};

#[cfg(all(
    test,
    any(
        feature = "agent-hooks",
        feature = "service",
        feature = "completion",
        feature = "skills",
        feature = "manpage"
    )
))]
pub(super) mod check_race;
#[cfg(test)]
pub(super) mod folder_cleanup;
mod json_entries;
#[cfg(feature = "skills")]
mod keeping;

/// What a test does at a step of its thread's run.
type Trap = Box<dyn Fn(Step<'_>)>;

thread_local! {
    static TRAP: RefCell<Option<Trap>> = const { RefCell::new(None) };
}

/// Runs `run` with `trap` at every step of this thread. A process takes one probe, so every test
/// shares this one.
fn at_steps<T>(trap: impl Fn(Step<'_>) + 'static, run: impl FnOnce() -> T) -> T {
    /// Takes the trap away however the run ends.
    struct Sprung;
    impl Drop for Sprung {
        fn drop(&mut self) {
            TRAP.set(None);
        }
    }
    set_probe(|step| {
        TRAP.with_borrow(|trap| {
            if let Some(trap) = trap {
                trap(step);
            }
        });
    });
    TRAP.set(Some(Box::new(trap)));
    let _sprung = Sprung;
    run()
}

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
