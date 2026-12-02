//! The process case of the reference's `update-notices.test.ts`: the refresh child leads its own
//! session and process group, apart from the run. A session belongs to a real process, so the run
//! goes through the real process handle, with the sandbox's environment, a terminal stdout and
//! stderr of eighty columns, and the update notices' fixture application. Its refresh program is
//! `/bin/sh`, which writes its process id to a file and waits; the case reads the child's session
//! and group from that id, then ends it.

#![cfg(all(feature = "self-update", unix))]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod self_update_support;

use std::io;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use loomcli_core::{
    BoxFuture, Env, InputTerminal, OutputStream, OutputTerminal, ProcessFields, ProcessHandle,
    ProcessTerminal, RunOptions, process_handle,
};
use rustix::process::{Pid, Signal, getpgid, getsid, kill_process};
use self_update_support::{Fixture, Hook, Records, default_github, sandbox_with, script_facts};
use tokio_util::sync::CancellationToken;

const BINARY_BYTES: &str = "notes 1.5.0 binary\n";

/// A stream that keeps the bytes written to it.
#[derive(Default)]
struct Sink(Mutex<Vec<u8>>);

impl Sink {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

impl OutputStream for Sink {
    fn write<'a>(&'a self, bytes: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Box::pin(async { Ok(()) })
    }
}

/// A terminal stdout and stderr of eighty columns, as the fixture's runs have; stdin is not one.
struct Eighty;

impl ProcessTerminal for Eighty {
    fn stdin(&self) -> InputTerminal {
        InputTerminal::default()
    }

    fn stdout(&self) -> OutputTerminal {
        OutputTerminal::new(true, Some(80), Some(24))
    }

    fn stderr(&self) -> OutputTerminal {
        OutputTerminal::new(true, Some(80), Some(24))
    }
}

#[tokio::test]
async fn the_refresh_child_leads_its_own_session_and_process_group_apart_from_the_run() {
    let s = sandbox_with(BINARY_BYTES);
    let marker = s.root.join("child.pid");
    // `$1` is the marker path, and the refresh words follow it. `exec` keeps the process id the
    // file names.
    let script = "printf %s $$ > \"$1\"; exec sleep 30";
    let marker_arg = marker.to_string_lossy().into_owned();
    let env: Env = [
        ("CI", String::new()),
        ("HOME", s.home.to_string_lossy().into_owned()),
        ("NO_COLOR", "1".to_owned()),
        ("NO_UPDATE_NOTIFIER", String::new()),
        ("PATH", "/usr/bin:/bin".to_owned()),
        (
            "XDG_CACHE_HOME",
            s.cache_home.to_string_lossy().into_owned(),
        ),
        ("XDG_STATE_HOME", s.state.to_string_lossy().into_owned()),
    ]
    .into_iter()
    .map(|(name, value)| (name.to_owned(), value))
    .collect();
    let stdout = Arc::new(Sink::default());
    let stderr = Arc::new(Sink::default());
    let handle = process_handle(
        ProcessFields::new()
            .argv(["add"])
            .program(["/bin/sh", "-c", script, "sh", marker_arg.as_str()])
            .env(env)
            .cwd(s.root.clone())
            .terminal(Arc::new(Eighty))
            .stdout(Arc::clone(&stdout) as Arc<dyn OutputStream>)
            .stderr(Arc::clone(&stderr) as Arc<dyn OutputStream>)
            .release(script_facts(&s, "1.5.0", BINARY_BYTES)),
    );
    let fixture = Fixture {
        github: default_github(),
        rules: Vec::new(),
        hook: Hook::None,
        notices: None,
        notice_env: None,
        help: None,
        restyle: false,
        version: "1.5.0".to_owned(),
        records: Records::default(),
        controller: CancellationToken::new(),
        locked: None,
        after_replace: None,
        verbose: false,
    };
    let code = fixture
        .application_named("notes", "run")
        .run(RunOptions::new().process(handle as Arc<dyn ProcessHandle>))
        .await;
    assert_eq!(code.get(), 0, "{}", stderr.text());
    assert_eq!(stdout.text(), "");

    let mut written = String::new();
    for _ in 0..1000 {
        written = std::fs::read_to_string(&marker).unwrap_or_default();
        if !written.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    let child = Pid::from_raw(written.trim().parse().expect("the refresh child started")).unwrap();
    let child_session = getsid(Some(child));
    let child_group = getpgid(Some(child));
    let _ = kill_process(child, Signal::TERM);
    let (run_session, run_group) = (getsid(None).unwrap(), getpgid(None).unwrap());
    let (child_session, child_group) = (child_session.unwrap(), child_group.unwrap());
    assert_ne!(child_session, run_session);
    assert_ne!(child_group, run_group);
    // A child that called `setsid` leads both: its session and its group are its own process.
    assert_eq!(child_group, child_session);
    assert_eq!(child_session, child);
}
