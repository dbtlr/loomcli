//! Shared pseudo-terminal test support for the Rust workspace.
//!
//! An integration test under `crates/<crate>/tests/` includes this module with
//! `#[path = "../../../test-support/pty/mod.rs"] mod pty;`. Use `Pty::command(program)`
//! to set the child's arguments, working directory, and environment, then start it with
//! `Pty::open`. Use `send` to type bytes and `expect` to read through a zsh glob. Dropping
//! the handle closes the terminal. The test requires zsh with its stock `zsh/zpty` module.
//! The companion driver is captured from `v0.20.0:scripts/zpty-driver.zsh`.

use std::ffi::OsStr;
use std::fmt::Write as _;
use std::io::{self, BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

const DRIVER: &str = include_str!("zpty-driver.zsh");
const STEP_TIMEOUT: Duration = Duration::from_secs(20);
const CLOSE_TIMEOUT: Duration = Duration::from_secs(2);
const BEGIN: &[u8] = b"@@BEGIN@@\n";
const END: &[u8] = b"@@END@@\n";

/// A child program under a real pseudo-terminal.
pub struct Pty {
    child: Child,
    input: ChildStdin,
    output: Receiver<io::Result<Vec<u8>>>,
}

impl Pty {
    /// Starts a command line for the driver. Arguments added to it reach `program`.
    pub fn command(program: impl AsRef<OsStr>) -> Command {
        let mut command = Command::new("zsh");
        command
            .args(["-f", "-c", DRIVER, "zpty-driver"])
            .arg(program);
        command
    }

    /// Opens the terminal and starts the program with its standard streams attached.
    pub fn open(mut command: Command) -> io::Result<Self> {
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let input = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("Missing driver stdin."))?;
        let output = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::other("Missing driver stdout."))?;
        let (sender, output_rx) = mpsc::channel();
        thread::spawn(move || {
            let mut reader = BufReader::new(output);
            loop {
                let mut line = Vec::new();
                let result = match reader.read_until(b'\n', &mut line) {
                    Ok(0) => break,
                    Ok(_) => Ok(line),
                    Err(error) => {
                        let _ = sender.send(Err(error));
                        break;
                    }
                };
                if sender.send(result).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input,
            output: output_rx,
        })
    }

    /// Writes bytes as keystrokes. The byte sequence can include control keys and newlines.
    pub fn send(&mut self, bytes: impl AsRef<[u8]>) -> io::Result<()> {
        let mut step = String::from("send ");
        for byte in bytes.as_ref() {
            write!(step, "\\x{byte:02x}").map_err(io::Error::other)?;
        }
        writeln!(self.input, "{step}")
    }

    /// Presses Tab and waits for the callback's marker file to grow and the terminal to quiet.
    /// Use a path without whitespace, relative to the terminal's working directory.
    #[allow(
        dead_code,
        reason = "Only the Nushell tests use the driver's settle command."
    )]
    pub fn tab_and_settle(&mut self, marker: &str) -> io::Result<()> {
        writeln!(self.input, "settle 400 {marker} 5")
    }

    /// Reads output up to and including the first match of a zsh glob. The remaining bytes
    /// stay in the driver's buffer for the next call. A closed child or missing match fails
    /// with the output available at the time.
    pub fn expect(&mut self, glob: &str) -> io::Result<Vec<u8>> {
        if glob.contains(['\n', '\r']) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Use escapes for line breaks in the glob.",
            ));
        }
        writeln!(self.input, "expect {glob}")?;
        let deadline = Instant::now() + STEP_TIMEOUT;
        let mut output = Vec::new();
        loop {
            match self
                .output
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            {
                Ok(line) => {
                    output.extend(line?);
                    if let Some(frame) = output
                        .strip_prefix(BEGIN)
                        .and_then(|text| text.strip_suffix(END))
                    {
                        return Ok(frame.to_vec());
                    }
                }
                Err(error) => {
                    let kind = match error {
                        RecvTimeoutError::Timeout => io::ErrorKind::TimedOut,
                        RecvTimeoutError::Disconnected => io::ErrorKind::UnexpectedEof,
                    };
                    return Err(io::Error::new(
                        kind,
                        format!(
                            "Waiting for {glob:?}, the terminal driver reported:\n{}",
                            String::from_utf8_lossy(&output),
                        ),
                    ));
                }
            }
        }
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        let _ = writeln!(self.input, "quit");
        let deadline = Instant::now() + CLOSE_TIMEOUT;
        while Instant::now() < deadline {
            if !matches!(self.child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(10));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
