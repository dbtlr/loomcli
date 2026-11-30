//! Drives the printed and installed scripts through the shells that use them.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

#[cfg(unix)]
#[path = "completion_support/shell_cases.rs"]
mod cases;
#[cfg(unix)]
mod completion_support;
#[cfg(unix)]
#[path = "completion_support/dynamic.rs"]
mod dynamic;
#[cfg(unix)]
#[path = "completion_support/nu_cases.rs"]
mod nu_cases;
#[cfg(unix)]
#[path = "../../../test-support/pty/mod.rs"]
mod pty;
#[cfg(unix)]
#[path = "completion_support/shell_session.rs"]
mod shell_session;

#[cfg(unix)]
fn main() -> std::process::ExitCode {
    if let Ok(name) = std::env::var("LOOM_COMPLETION_FIXTURE") {
        return shell_session::fixture(&name);
    }

    shell_session::verify_shells();
    std::thread::scope(|scope| {
        let suites: Vec<_> = shell_session::Shell::suites()
            .into_iter()
            .map(|shell| scope.spawn(move || cases::run(shell)))
            .collect();
        for suite in suites {
            suite.join().unwrap();
        }
    });
    std::process::ExitCode::SUCCESS
}

#[cfg(not(unix))]
fn main() {}
