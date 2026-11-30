//! The real-terminal cases from `v0.20.0:packages/prompts/tests/progress-estimate-pty.test.ts`.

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

use loomcli_prompts::{ProgressSettings, ProgressUpdate, progress};
use support::{ROWS, run, screen};

const COLUMNS: u16 = 80;

#[test]
fn rate_and_time_left_are_dim_and_leave_the_end_line() {
    let transcript = fixture::finish(&mut fixture::open("estimate", COLUMNS, ROWS));
    let running = screen(&transcript, "running", COLUMNS, ROWS);
    assert_eq!(
        running.lines,
        ["◐ Copying files ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · 3.3 files/s · about 24s left"],
    );
    assert_eq!(
        running.dim,
        ["                   ▱▱▱▱▱▱▱        · 12.0s · 3.3 files/s · about 24s left"],
    );

    let ended = screen(&transcript, "ended", COLUMNS, ROWS);
    assert_eq!(ended.lines, ["✔ Copied 120 files · 14.0s"]);
}

#[tokio::test(start_paused = true)]
async fn terminal_fixture() {
    if fixture::scenario().is_none() {
        return;
    }
    fixture::begin();
    run(3_600_000, |ctx| async move {
        let line = progress(
            &ctx,
            ProgressSettings::new("Copying files")
                .total(120.0)
                .estimate()
                .unit("files"),
        );
        tokio::time::advance(Duration::from_millis(500)).await;
        line.update(ProgressUpdate::new().completed(1.0));
        tokio::time::advance(Duration::from_millis(11_500)).await;
        line.update(ProgressUpdate::new().completed(40.0));
        fixture::mark("running");
        tokio::time::advance(Duration::from_secs(2)).await;
        line.end_with("Copied 120 files").await?;
        fixture::mark("ended");
        Ok(())
    })
    .await;
    fixture::done();
}
