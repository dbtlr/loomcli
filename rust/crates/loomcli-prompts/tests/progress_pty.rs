//! The real-terminal cases from `v0.20.0:packages/prompts/tests/progress-pty.test.ts`.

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

use loomcli_prompts::{ProgressSettings, ProgressUpdate, progress};
use support::{ROWS, run, screen, timed};

const COLUMNS: u16 = 60;

#[test]
fn clearing_leaves_no_blank_row_skipping_dims_the_line_and_warning_colors_the_glyph() {
    let transcript = fixture::finish(&mut fixture::open("ends", COLUMNS, ROWS));

    let running = screen(&transcript, "running", COLUMNS, ROWS);
    assert_eq!(running.lines.len(), 4);
    assert_eq!(running.lines[0], "ℹ lane line");
    timed(&running.lines[1], "◐ Fetching records");
    timed(&running.lines[2], "◐ Reading the cache");
    timed(&running.lines[3], "◐ Fetching more ▰▰▰▰▰▰▰▰▰▱ 118/120");

    let cleared = screen(&transcript, "cleared", COLUMNS, ROWS);
    assert_eq!(
        cleared.lines,
        [0, 1, 3].map(|index| running.lines[index].as_str()),
    );

    let ended = screen(&transcript, "ended", COLUMNS, ROWS);
    assert_eq!(ended.lines.len(), 3);
    assert_eq!(ended.lines[0], "ℹ lane line");
    timed(&ended.lines[1], "ℹ Fetched nothing: the cache is fresh");
    assert_eq!(ended.dim[1], ended.lines[1]);
    let warning = "⚠ Fetched 118 of 120 records";
    timed(&ended.lines[2], warning);
    assert_eq!(ended.colored[2], "⚠");
    assert_eq!(
        ended.dim[2],
        ended.lines[2].replace(warning, &" ".repeat(warning.chars().count()))
    );
}

#[tokio::test]
async fn terminal_fixture() {
    if fixture::scenario().is_none() {
        return;
    }
    fixture::begin();
    run(60_000, |ctx| async move {
        ctx.out.info("lane line").await?;
        let fetching = progress(&ctx, ProgressSettings::new("Fetching records"));
        let reading = progress(&ctx, ProgressSettings::new("Reading the cache"));
        let more = progress(&ctx, ProgressSettings::new("Fetching more").total(120.0));
        more.update(ProgressUpdate::new().completed(118.0));
        fixture::mark("running");
        reading.clear().await?;
        fixture::mark("cleared");
        fetching
            .skip_with("Fetched nothing: the cache is fresh")
            .await?;
        more.warn_with("Fetched 118 of 120 records").await?;
        fixture::mark("ended");
        Ok(())
    })
    .await;
    fixture::done();
}
