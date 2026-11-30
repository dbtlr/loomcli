//! The real-terminal cases from `v0.20.0:packages/prompts/tests/progress-tasks-pty.test.ts`.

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

use loomcli_prompts::{ProgressSettings, progress};
use support::{ROWS, run, screen, timed, unique_rows};

const COLUMNS: u16 = 60;

#[test]
fn a_task_tree_draws_indented_collapses_on_success_and_stays_on_failure() {
    let transcript = fixture::finish(&mut fixture::open("tasks", COLUMNS, ROWS));

    let running = screen(&transcript, "running", COLUMNS, ROWS);
    assert_eq!(running.lines.len(), 5);
    assert_eq!(running.lines[0], "ℹ lane line");
    timed(&running.lines[1], "◐ Deploying");
    timed(&running.lines[2], "  ✔ Built the image");
    timed(&running.lines[3], "  ◐ Pushing the image");
    assert_eq!(running.lines[4], "    Pushed layer 1");

    let collapsed = screen(&transcript, "collapsed", COLUMNS, ROWS);
    assert_eq!(collapsed.lines.len(), 2);
    assert_eq!(collapsed.lines[0], "ℹ lane line");
    timed(&collapsed.lines[1], "✔ Deployed");

    let failed = screen(&transcript, "failed", COLUMNS, ROWS);
    unique_rows(&failed.lines);
    assert_eq!(failed.lines.len(), 6);
    assert_eq!(failed.lines[..2], collapsed.lines);
    timed(&failed.lines[2], "✘ Releasing");
    timed(&failed.lines[3], "  ✔ Tagged");
    assert_eq!(failed.lines[4], "    npm error code E403");
    timed(&failed.lines[5], "  ✘ Publishing");
}

#[tokio::test]
async fn terminal_fixture() {
    if fixture::scenario().is_none() {
        return;
    }
    fixture::begin();
    run(20, |ctx| async move {
        ctx.out.info("lane line").await?;
        let deploying = progress(&ctx, ProgressSettings::new("Deploying"));
        let building = deploying.task(ProgressSettings::new("Building the image"));
        let pushing = deploying.task(ProgressSettings::new("Pushing the image"));
        pushing.log("Pushed layer 1");
        building.end_with("Built the image").await?;
        fixture::mark("running");
        pushing.end_with("Pushed the image").await?;
        deploying.end_with("Deployed").await?;
        fixture::mark("collapsed");

        let releasing = progress(&ctx, ProgressSettings::new("Releasing"));
        let tagging = releasing.task(ProgressSettings::new("Tagging"));
        let publishing = releasing.task(ProgressSettings::new("Publishing"));
        publishing.log("npm error code E403");
        tagging.end_with("Tagged").await?;
        releasing.fail().await?;
        fixture::mark("failed");
        Ok(())
    })
    .await;
    fixture::done();
}
