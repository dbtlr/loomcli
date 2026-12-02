//! The real signal source, under `signals.md`'s Listening: with no listener for a signal, the
//! signal has its default effect, so the process ends at once with the shell's status, or stops on
//! `SIGTSTP`, even after core listened for it and stopped. A process with suspend handlers stops
//! by `SIGTSTP` itself, as a shell's job control expects, and hears the next one after it resumes.
//! A process in an orphaned process group, which `SIGTSTP` does not stop, runs its handlers and
//! keeps running. Each case runs in a child process, this test binary run again on one child case,
//! because the signal's default action ends or stops the process that receives it. A child that
//! should stop leads a process group of its own, whose parent is outside it, so the group is not
//! orphaned and `SIGTSTP` stops it wherever the tests run.
#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use loomcli_core::{
    Env, ProcessFields, ProcessSignal, SignalEvent, SpawnRequest, on_resume, on_suspend,
    process_handle,
};
use rustix::process::{Pid, Signal, WaitOptions, WaitStatus, kill_process, waitpid};

/// How long any wait on the child lasts before the case fails.
const PATIENCE: Duration = Duration::from_secs(20);

/// The variable that names the signal the child case sends itself. The parent cases set it on the
/// child alone.
const CHILD: &str = "LOOMCLI_TEST_SIGNAL_CHILD";

/// The child's part: listen for the signal, stop listening, then receive it from outside the
/// signal source, as a terminal key or another process delivers it. A child that survives says so.
#[test]
fn signal_child() {
    let Some(name) = std::env::var_os(CHILD) else {
        return;
    };
    let (event, signal) = match name.to_str() {
        Some("term") => (ProcessSignal::Term, Signal::TERM),
        Some("int") => (ProcessSignal::Int, Signal::INT),
        Some("tstp") => (ProcessSignal::Tstp, Signal::TSTP),
        _ => panic!("an unknown signal"),
    };
    let signals = process_handle(ProcessFields::new()).signals();
    let id = signals.on(SignalEvent::Signal(event), Arc::new(|_| {}));
    signals.off(id);
    kill_process(rustix::process::getpid(), signal).unwrap();
    std::thread::sleep(Duration::from_secs(5));
    print!("survived");
}

/// Starts the child case with `signal` named.
fn child(signal: &str) -> std::process::Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["signal_child", "--exact", "--nocapture", "--test-threads=1"])
        .env(CHILD, signal)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

/// The status a shell reports for the child: its exit code, or 128 plus the signal that ended it,
/// with whether it survived the signal.
fn ended(signal: &str) -> (Option<i32>, bool) {
    use std::os::unix::process::ExitStatusExt;
    let output = child(signal).wait_with_output().unwrap();
    let status = output
        .status
        .code()
        .or_else(|| output.status.signal().map(|number| 128 + number));
    (
        status,
        String::from_utf8_lossy(&output.stdout).contains("survived"),
    )
}

#[test]
fn an_external_sigterm_after_the_last_listener_goes_ends_the_process_with_143() {
    assert_eq!(ended("term"), (Some(143), false));
}

#[test]
fn an_external_sigint_after_the_last_listener_goes_ends_the_process_with_130() {
    assert_eq!(ended("int"), (Some(130), false));
}

#[test]
fn an_external_sigtstp_after_the_last_listener_goes_stops_the_process() {
    let mut child = child("tstp");
    let pid = Pid::from_child(&child);
    let status = changed(pid);
    kill_process(pid, Signal::KILL).unwrap();
    let _ = child.wait();
    assert!(
        status.stopped(),
        "the child stops rather than running on or ending"
    );
    assert_eq!(status.stopping_signal(), Some(Signal::TSTP.as_raw()));
}

/// The next change of state of the child `pid`, a stop included, failing the case once
/// [`PATIENCE`] passes with none.
fn changed(pid: Pid) -> WaitStatus {
    let deadline = Instant::now() + PATIENCE;
    loop {
        if let Some((_, status)) =
            waitpid(Some(pid), WaitOptions::UNTRACED | WaitOptions::NOHANG).unwrap()
        {
            return status;
        }
        if Instant::now() > deadline {
            let _ = kill_process(pid, Signal::KILL);
            panic!("the child did not change state");
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The variable that starts the suspend child case: `stdout`, or the file it appends its lines to.
/// The parent cases set it on the child alone.
const SUSPEND_CHILD: &str = "LOOMCLI_TEST_SUSPEND_CHILD";

/// The suspend child's part: register two suspend and two resume handlers, say it is ready, and
/// say the handlers each `SIGTSTP` called, in call order, once the last resume handler runs. It
/// exits after the second round, or gives up in time.
#[test]
fn suspend_child() {
    let Some(destination) = std::env::var_os(SUSPEND_CHILD) else {
        return;
    };
    let say = move |line: &str| {
        if destination == "stdout" {
            println!("{line}");
        } else {
            let mut file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&destination)
                .unwrap();
            writeln!(file, "{line}").unwrap();
        }
    };
    let calls = Arc::new(Mutex::new(Vec::<String>::new()));
    let rounds = Arc::new(AtomicUsize::new(0));
    let handler = |name: &'static str| {
        let calls = Arc::clone(&calls);
        move || calls.lock().unwrap().push(name.to_owned())
    };
    let _first_suspend = on_suspend(handler("suspended:first"));
    let _second_suspend = on_suspend(handler("suspended:second"));
    let _first_resume = on_resume(handler("resumed:first"));
    let _second_resume = {
        let calls = Arc::clone(&calls);
        let rounds = Arc::clone(&rounds);
        let say = say.clone();
        on_resume(move || {
            let mut calls = calls.lock().unwrap();
            calls.push("resumed:second".to_owned());
            let round = rounds.fetch_add(1, Ordering::SeqCst) + 1;
            say(&format!("round {round}: {}", calls.join(",")));
            calls.clear();
        })
    };
    say(&format!("pid {}", std::process::id()));
    say("ready");
    let deadline = Instant::now() + PATIENCE;
    while rounds.load(Ordering::SeqCst) < 2 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// The arguments that run the suspend child case alone.
const SUSPEND_ARGS: [&str; 4] = [
    "suspend_child",
    "--exact",
    "--nocapture",
    "--test-threads=1",
];

/// The handlers one `SIGTSTP` calls, as the suspend child says them: suspend newest first, then
/// resume in registration order.
fn round(number: usize) -> String {
    format!("round {number}: suspended:second,suspended:first,resumed:first,resumed:second")
}

/// The lines a child writes to stdout, as they arrive.
fn lines_of(child: &mut std::process::Child) -> mpsc::Receiver<String> {
    let stdout = child.stdout.take().unwrap();
    let (send, lines) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if send.send(line).is_err() {
                break;
            }
        }
    });
    lines
}

/// Waits for the child to write `expected` at the end of a line, skipping the test harness's own
/// lines; the harness writes the test's name on the line the test's first output ends.
fn expect_line(lines: &mpsc::Receiver<String>, expected: &str, pid: Pid) {
    let deadline = Instant::now() + PATIENCE;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match lines.recv_timeout(left) {
            Ok(line) if line.ends_with(expected) => return,
            Ok(_) => {}
            Err(_) => {
                let _ = kill_process(pid, Signal::KILL);
                panic!("the child never wrote {expected:?}");
            }
        }
    }
}

#[test]
fn a_sigtstp_while_suspend_handlers_listen_stops_the_process_by_sigtstp_and_the_next_one_after_the_resume_does_too()
 {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(SUSPEND_ARGS)
        .env(SUSPEND_CHILD, "stdout")
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let pid = Pid::from_child(&child);
    let lines = lines_of(&mut child);
    expect_line(&lines, "ready", pid);
    for number in 1..=2 {
        kill_process(pid, Signal::TSTP).unwrap();
        let status = changed(pid);
        if status.stopping_signal() != Some(Signal::TSTP.as_raw()) {
            // A child that did not stop by `SIGTSTP` is ended before the case fails.
            let _ = kill_process(pid, Signal::KILL);
            let _ = child.wait();
        }
        assert!(
            status.stopped(),
            "round {number}: the child stops rather than running on or ending"
        );
        // A shell reports a job stopped by `SIGTSTP` as suspended, not suspended by a signal.
        assert_eq!(
            status.stopping_signal(),
            Some(Signal::TSTP.as_raw()),
            "round {number}"
        );
        kill_process(pid, Signal::CONT).unwrap();
        expect_line(&lines, &round(number), pid);
    }
    let status = changed(pid);
    assert!(status.exited(), "the child exits after its second resume");
    assert_eq!(status.exit_status(), Some(0));
    let _ = child.wait();
}

/// A process in an orphaned process group, which `SIGTSTP`'s default action does not stop, runs
/// its suspend and resume handlers at each `SIGTSTP` and keeps running. Core's detached spawn
/// makes the child lead a new session, so its process group, the child alone, has no parent in
/// its session and is orphaned. Its lines go to a file, because a detached child has no streams.
#[tokio::test]
async fn a_process_in_an_orphaned_process_group_runs_its_handlers_at_each_sigtstp_and_keeps_running()
 {
    let place = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("real-signals");
    std::fs::create_dir_all(&place).unwrap();
    let said = place.join(format!("orphaned-{}", std::process::id()));
    let _ = std::fs::remove_file(&said);
    let mut env = Env::new();
    env.insert(
        SUSPEND_CHILD.to_owned(),
        said.to_string_lossy().into_owned(),
    );
    let _child =
        process_handle(ProcessFields::new().env(Env::new())).spawn(SpawnRequest::detached(
            std::env::current_exe().unwrap().to_string_lossy(),
            SUSPEND_ARGS,
            place,
            env,
        ));
    // The child's id, once it says it; a child that never says it fails the case in time.
    let deadline = Instant::now() + PATIENCE;
    let pid = loop {
        let text = std::fs::read_to_string(&said).unwrap_or_default();
        if let Some(id) = text.lines().find_map(|line| line.strip_prefix("pid ")) {
            break Pid::from_raw(id.parse().unwrap()).unwrap();
        }
        assert!(Instant::now() < deadline, "the child never said its id");
        std::thread::sleep(Duration::from_millis(10));
    };
    let said_line = |expected: &str| {
        let deadline = Instant::now() + PATIENCE;
        loop {
            let text = std::fs::read_to_string(&said).unwrap_or_default();
            if text.lines().any(|line| line == expected) {
                return;
            }
            if Instant::now() > deadline {
                let _ = kill_process(pid, Signal::KILL);
                panic!("the child never said {expected:?}; it said {text:?}");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    };
    said_line("ready");
    for number in 1..=2 {
        kill_process(pid, Signal::TSTP).unwrap();
        said_line(&round(number));
    }
    let _ = kill_process(pid, Signal::KILL);
    let _ = std::fs::remove_file(&said);
}
