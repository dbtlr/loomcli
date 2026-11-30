//! The real-terminal cases from `v0.20.0:packages/prompts/tests/progress-log-pty.test.ts`.

#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::panic)]

#[path = "../../../test-support/pty/fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "../../../test-support/pty/mod.rs"]
mod pty;
#[path = "../../../test-support/screen.rs"]
mod screen;
#[path = "support/progress_pty.rs"]
#[allow(dead_code)]
mod support;

use std::time::Duration;

use loomcli_core::{Context, Error};
use loomcli_prompts::{ProgressSettings, progress};
use support::{ROWS, run, screen, timed, unique_rows};

const COLUMNS: u16 = 60;
const SHORT: u16 = 10;

#[test]
fn logs_are_dim_disappear_on_success_and_stay_above_failure() {
    let transcript = fixture::finish(&mut fixture::open("logs", COLUMNS, ROWS));
    let newest = [
        "  npm http fetch 3",
        "  npm http fetch 4",
        "  npm http fetch 5",
        "  npm http fetch 6",
        "  npm http fetch 7",
    ];
    let running = screen(&transcript, "running", COLUMNS, ROWS);
    assert_eq!(running.lines.len(), 9);
    assert_eq!(running.lines[0], "ℹ lane line");
    timed(&running.lines[1], "◐ Installing dependencies");
    assert_eq!(running.lines[2..7], newest);
    assert_eq!(running.dim[2..7], newest);
    timed(&running.lines[7], "◐ Building");
    assert_eq!(running.lines[8], "  tsc error TS2304");
    assert_eq!(running.dim[8], "  tsc error TS2304");

    let ended = screen(&transcript, "ended", COLUMNS, ROWS);
    assert_eq!(ended.lines.len(), 4);
    assert_eq!(ended.lines[0], "ℹ lane line");
    timed(&ended.lines[1], "✔ Installed dependencies");
    timed(&ended.lines[2], "◐ Building");
    assert_eq!(ended.lines[3], "  tsc error TS2304");

    let failed = screen(&transcript, "failed", COLUMNS, ROWS);
    assert_eq!(failed.lines.len(), 4);
    assert_eq!(failed.lines[..2], ended.lines[..2]);
    assert_eq!(failed.lines[2], "  tsc error TS2304");
    assert_eq!(failed.dim[2], "  tsc error TS2304");
    timed(&failed.lines[3], "✘ Building");
    assert_eq!(
        failed.dim[3],
        failed.lines[3].replace("✘ Building", "          ")
    );
}

#[test]
fn two_logs_share_ten_rows_and_leave_no_stale_rows_in_scrollback() {
    let transcript = fixture::finish(&mut fixture::open("short", COLUMNS, SHORT));

    let running = screen(&transcript, "running", COLUMNS, SHORT);
    unique_rows(&running.lines);
    assert_eq!(running.lines.len(), 11);
    assert_eq!(running.lines[0], "ℹ lane line");
    timed(&running.lines[1], "◐ install 1");
    assert_eq!(
        running.lines[2..6],
        [
            "  install 1 line 3",
            "  install 1 line 4",
            "  install 1 line 5",
            "  install 1 line 6"
        ],
    );
    timed(&running.lines[6], "◐ install 2");
    assert_eq!(
        running.lines[7..11],
        [
            "  install 2 line 3",
            "  install 2 line 4",
            "  install 2 line 5",
            "  install 2 line 6"
        ],
    );

    let ended = screen(&transcript, "ended", COLUMNS, SHORT);
    unique_rows(&ended.lines);
    assert_eq!(ended.lines.len(), 3);
    assert_eq!(ended.lines[0], "ℹ lane line");
    timed(&ended.lines[1], "✔ install 1");
    timed(&ended.lines[2], "✔ install 2");
}

#[tokio::test(start_paused = true)]
async fn terminal_fixture() {
    let Some(scenario) = fixture::scenario() else {
        return;
    };
    fixture::begin();
    if scenario == "short" {
        run(20, short_terminal).await;
    } else {
        run(20, regular_terminal).await;
    }
    fixture::done();
}

/// Prints one lane line, then exercises log retention at the success and failure ends.
async fn regular_terminal(ctx: Context) -> Result<(), Error> {
    ctx.out.info("lane line").await?;
    let installing = progress(&ctx, ProgressSettings::new("Installing dependencies"));
    let building = progress(&ctx, ProgressSettings::new("Building"));
    installing.log(&numbered_lines("npm http fetch", 7));
    building.log("tsc error TS2304");
    tokio::time::sleep(Duration::from_millis(100)).await;
    fixture::mark("running");
    installing.end_with("Installed dependencies").await?;
    tokio::time::sleep(Duration::from_millis(100)).await;
    fixture::mark("ended");
    building.fail().await?;
    fixture::mark("failed");
    Ok(())
}

/// Lets two spinners redraw about a dozen times on a short terminal before ending both.
async fn short_terminal(ctx: Context) -> Result<(), Error> {
    ctx.out.info("lane line").await?;
    let first = progress(&ctx, ProgressSettings::new("install 1"));
    let second = progress(&ctx, ProgressSettings::new("install 2"));
    first.log(numbered_lines("install 1 line", 6).trim_end());
    second.log(numbered_lines("install 2 line", 6).trim_end());
    for _ in 0..12 {
        tokio::time::sleep(Duration::from_millis(20)).await;
        tokio::task::yield_now().await;
    }
    fixture::mark("running");
    first.end().await?;
    second.end().await?;
    fixture::mark("ended");
    Ok(())
}

/// The numbered output of one child program, including the final line break.
fn numbered_lines(prefix: &str, count: usize) -> String {
    use std::fmt::Write as _;

    let mut rows = String::new();
    for number in 1..=count {
        writeln!(rows, "{prefix} {number}").unwrap();
    }
    rows
}
