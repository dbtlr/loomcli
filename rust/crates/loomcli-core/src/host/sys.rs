//! The one module of the workspace where `unsafe` code is allowed, under the port's ADR-0008. It
//! holds the system facilities the operator contract needs that no workspace dependency reaches
//! through safe functions alone, two of them:
//!
//! - [`lead_new_session`] makes a detached child, or an attached child under
//!   `SpawnOptions::process_group`, lead a new session, as the reference's spawn with `detached`
//!   does: `setsid` must run in the child between fork and exec, and the only stable way to run
//!   code there is `CommandExt::pre_exec`, which is `unsafe`.
//! - [`stop_by_sigtstp`] stops the process with `SIGTSTP`'s own default action, as the reference's
//!   re-raise does: `signal-hook` keeps its handler registered and emulates a stop with `SIGSTOP`,
//!   and giving a signal back its default disposition takes `sigaction`, which is `unsafe`.
//!
//! A third function enters this module only by amending ADR-0008, and each `unsafe` block states
//! its soundness in full in the `SAFETY` comment above it.
#![allow(unsafe_code)]

use std::io;
use std::sync::{Mutex, PoisonError};

use nix::sys::signal::{SaFlags, SigAction, SigHandler, SigSet, Signal, raise, sigaction};

/// Makes the child `command` starts lead a new session, and so a new process group, with no
/// controlling terminal. A child whose `setsid` fails never starts, and its spawn fails with the
/// system's error. The command must not also set a process group: `setsid` refuses a process that
/// already leads one.
pub(super) fn lead_new_session(command: &mut tokio::process::Command) {
    // SAFETY: `pre_exec` is `unsafe` because its closure runs in the child between fork and exec,
    // where the child is a copy of a multi-threaded parent with only the forking thread running,
    // so the closure may call only async-signal-safe functions and must not allocate, take a lock,
    // or touch memory another thread of the parent may have left mid-update. The closure captures
    // nothing and calls `setsid` alone, which POSIX lists as async-signal-safe: rustix makes the
    // system call directly on Linux and calls libc's `setsid` elsewhere. Turning a failure into an
    // `io::Error` stores the error number inline, with no allocation.
    unsafe {
        command.pre_exec(|| rustix::process::setsid().map(drop).map_err(io::Error::from));
    }
}

/// Holds one stop at a time, from the save of the handler through its restore, so an overlapping
/// stop never saves the default disposition as the handler to put back.
static STOPPING: Mutex<()> = Mutex::new(());

/// Stops the process with `SIGTSTP`'s own default action, so a shell reports the job as suspended
/// by `SIGTSTP`, and returns once the process continues, or at once where the signal stops nothing,
/// such as in an orphaned process group. It gives `SIGTSTP` its default disposition, raises it on
/// the calling thread, and then restores the handler it saved, which hears the next `SIGTSTP`.
///
/// It fails, having changed nothing, only when the system refuses the default disposition.
pub(super) fn stop_by_sigtstp() -> io::Result<()> {
    let _one = STOPPING.lock().unwrap_or_else(PoisonError::into_inner);
    let default = SigAction::new(SigHandler::SigDfl, SaFlags::empty(), SigSet::empty());
    // SAFETY: `sigaction` is `unsafe` because the action it installs may run a handler at any
    // point, and because the action it returns may hold a handler of unknown provenance. The
    // action installed here is `SIG_DFL`, which runs no code in the process, so no handler is
    // installed whose body could be unsound. The action it returns is only kept, to be handed back
    // to the system below, and never called here.
    let saved = unsafe { sigaction(Signal::SIGTSTP, &default) }.map_err(io::Error::from)?;
    // A raise to the calling thread delivers the signal before `raise` returns, and the default
    // action stops the whole process, so `raise` returns once the process continues.
    let _ = raise(Signal::SIGTSTP);
    // SAFETY: `saved` is the action the call above replaced, read back from the system unchanged,
    // so this reinstates exactly the handler, flags, and mask that were in place before this
    // function ran, whatever action that was: the handler `signal-hook` registered, the default
    // disposition, an inherited `SIG_IGN`, or another library's handler. That action was already
    // installed in this process, and nothing here changed the state it reads, so reinstating it
    // adds no handler that was not sound before. `STOPPING` keeps another stop from replacing
    // `saved` between the two calls.
    let _ = unsafe { sigaction(Signal::SIGTSTP, &saved) };
    Ok(())
}
