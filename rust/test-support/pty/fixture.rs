//! Runs the integration test binary again with its `terminal_fixture` test selected.
//! The selected test runs a real Application with its streams on the pseudo-terminal.

use std::env;
use std::fs;
use std::os::unix::fs::DirBuilderExt;
use std::path::Path;
use std::process::{self, Command};
use std::sync::atomic::{AtomicUsize, Ordering};

use super::pty::Pty;

const SCENARIO: &str = "LOOM_PTY_SCENARIO";
const BEGIN: &str = "@@FIXTURE@@";
const DONE: &str = "@@DONE@@";
const TEST_ARGS: [&str; 3] = ["--exact", "terminal_fixture", "--nocapture"];

/// The scenario for the child test. The parent test suite has no scenario.
pub fn scenario() -> Option<String> {
    env::var(SCENARIO).ok()
}

/// A size-configured terminal launching the selected test directly.
pub fn open(scenario: &str, columns: u16, rows: u16) -> Pty {
    let mut command = command(scenario, columns, rows);
    command.arg(env::current_exe().unwrap()).args(TEST_ARGS);
    let mut tty = Pty::open(command).unwrap();
    tty.expect(BEGIN).unwrap();
    tty
}

/// A size-configured terminal launching a shell with job control.
pub fn shell(scenario: &str, columns: u16, rows: u16, prompt: &str) -> Pty {
    let mut command = command(scenario, columns, rows);
    command
        .args(["zsh", "-f", "-i", "-o", "NO_ZLE", "-o", "NO_PROMPT_SP"])
        .env("PS1", prompt);
    let mut tty = Pty::open(command).unwrap();
    tty.expect(prompt).unwrap();
    tty
}

/// Runs the selected test followed by any commands on the same line, and reads its start marker.
pub fn start_in_shell(tty: &mut Pty, following_commands: &str) {
    let executable = env::current_exe().unwrap();
    let executable = executable.to_str().unwrap().replace('\'', "'\\''");
    tty.send(format!(
        "'{executable}' {}{following_commands}\r",
        TEST_ARGS.join(" ")
    ))
    .unwrap();
    tty.expect(BEGIN).unwrap();
}

fn command(scenario: &str, columns: u16, rows: u16) -> Command {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(3)
        .unwrap()
        .join(".scratch")
        .join("pty-fixtures")
        .join(format!(
            "{}-{}",
            process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&root)
        .unwrap();
    let mut command = Pty::command("zsh");
    command
        .args([
            "-f",
            "-c",
            r#"stty cols "$1" rows "$2" echo && shift 2 && exec "$@""#,
            "pty-fixture",
        ])
        .arg(columns.to_string())
        .arg(rows.to_string())
        .current_dir(&root)
        .env_clear()
        .env("PATH", env::var_os("PATH").unwrap())
        .env("HOME", &root)
        .env("TMPDIR", &root)
        .env("ZDOTDIR", &root)
        .env("LC_ALL", "C")
        .env("TERM", "xterm-256color")
        .env("VISUAL", "true")
        .env(SCENARIO, scenario);
    command
}

/// Starts a transcript after libtest's own output.
pub fn begin() {
    eprint!("{BEGIN}");
}

/// Ends a transcript before libtest reports the result.
pub fn done() {
    eprint!("{DONE}");
}

/// Writes a checkpoint as an OSC that the screen replay ignores.
pub fn mark(name: &str) {
    eprint!("\x1b]7777;{name}\x07");
}

/// Splits a transcript at the first named checkpoint.
#[track_caller]
pub fn at<'a>(transcript: &'a str, name: &str) -> (&'a str, &'a str) {
    transcript
        .split_once(&format!("\x1b]7777;{name}\x07"))
        .unwrap_or_else(|| panic!("Missing checkpoint {name:?} in {transcript:?}"))
}

/// Reads output through a zsh glob, preserving the bytes that arrived from the terminal.
#[track_caller]
pub fn expect(tty: &mut Pty, glob: &str) -> String {
    String::from_utf8(tty.expect(glob).unwrap()).unwrap()
}

/// Reads the remaining fixture output up to its end marker.
#[track_caller]
pub fn finish(tty: &mut Pty) -> String {
    let mut transcript = expect(tty, DONE);
    transcript.truncate(transcript.len() - DONE.len());
    transcript
}
