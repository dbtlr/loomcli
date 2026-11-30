//! The real-terminal case from `v0.20.0:packages/prompts/tests/plain-pty.test.ts`.

#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::panic)]

#[path = "../../../test-support/pty/fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "../../../test-support/pty/mod.rs"]
mod pty;

use std::pin::Pin;
use std::task::{Context as TaskContext, Poll};
use std::time::Duration;

use loomcli_core::{
    Application, BackgroundPolicy, Context, Error, Opt, ProcessFields, RenderingPolicy, RunOptions,
    Stream, StreamedMessage, Switch, process_handle,
};
use loomcli_prompts::{
    Choice, ConfirmSettings, EditorSettings, MultiselectSettings, ProgressSettings, ProgressUpdate,
    SecretSettings, SelectSettings, Spinner, TextSettings, Verbatim, confirm, editor, multiselect,
    progress, secret, select, text,
};
use regex::Regex;
use serde_json::json;

#[test]
fn plain_progress_streaming_and_questions_print_without_redrawing() {
    let mut tty = fixture::open("plain", 60, 30);
    let mut transcript = String::new();
    for (row, answer) in [
        ("my-app?: ", "\r"),
        ("Token: ", "hunter2\r"),
        ("y/N?: ", "y\r"),
        ("number ?1?: ", "2\r"),
        ("commas: ", "1,2\r"),
        ("Search: ", "al\r"),
        ("search again: ", "1\r"),
        ("open your editor", "\r"),
    ] {
        transcript.push_str(&fixture::expect(&mut tty, row));
        tty.send(answer).unwrap();
    }
    transcript.push_str(&fixture::finish(&mut tty));
    let transcript = transcript.replace("\r\n", "\n");
    let redraw =
        Regex::new(r"\x1b\[[0-9;?]*[ABCDEFGHJKSTfsu]|\x1b\[\?(?:25|2004)[hl]|\x1b[78]|\r").unwrap();
    assert!(!redraw.is_match(&transcript), "{transcript:?}");
    assert_eq!(
        transcript,
        concat!(
            "ℹ Fetching records\n",
            "✔ Fetched 4 records\n",
            "ℹ Loom is a toolkit for command-line applications.\n",
            "  It parses, routes, and renders.\n",
            "Project name [my-app]: \n",
            "Token: \n",
            "Deploy now? [y/N]: y\n",
            "Storage backend\n",
            "  1. sqlite\n",
            "  neon (needs an account)\n",
            "  2. postgres\n",
            "Enter a number [1]: 2\n",
            "Features\n",
            "  1. backups\n",
            "  2. telemetry\n",
            "Enter numbers separated by commas: 1,2\n",
            "Feature\n",
            "Search: al\n",
            "  1. alerts\n",
            "Enter a number, or text to search again: 1\n",
            "? Release notes › Press Enter to open your editor\n",
            "? Release notes › Waiting for your editor to close the file…\n",
            "? Release notes · Notes\n",
            "ℹ [\"my-app\",\"hunter2\",true,\"postgres\",[\"backups\",\"telemetry\"],\"alerts\",\"Notes\"]\n",
        ),
    );
}

#[tokio::test(start_paused = true)]
async fn terminal_fixture() {
    if fixture::scenario().is_none() {
        return;
    }
    fixture::begin();
    let code = Application::new("plain")
        .global_option("plain", Opt::boolean().plain())
        .rendering(
            RenderingPolicy::new()
                .background(BackgroundPolicy::Dark)
                .color(Switch::Never)
                .modifiers(Switch::Never),
        )
        .action(exercise)
        .run(RunOptions::new().process(process_handle(ProcessFields::new().argv(["--plain"]))))
        .await;
    assert_eq!(code.get(), 0);
    fixture::done();
}

/// Exercises counted progress, streamed output, and each kind of question under `--plain`.
async fn exercise(ctx: Context) -> Result<(), Error> {
    let line = progress(
        &ctx,
        ProgressSettings::new("Fetching records")
            .total(4.0)
            .spinner(Spinner::new(["◐", "◓"], 60)),
    );
    for completed in 1..=4 {
        tokio::time::sleep(Duration::from_millis(60)).await;
        line.update(ProgressUpdate::new().completed(f64::from(completed)));
    }
    line.end_with("Fetched 4 records").await?;
    ctx.out.info(StreamedMessage::new(Answer(0))).await?;

    let name = text(
        &ctx,
        TextSettings::new("Project name").default("my-app"),
        Verbatim,
    )
    .await?;
    let token = secret(&ctx, SecretSettings::new("Token"), Verbatim).await?;
    let deploy = confirm(&ctx, ConfirmSettings::new("Deploy now?").default(false)).await?;
    let storage = select(
        &ctx,
        SelectSettings::new(
            "Storage backend",
            vec![
                Choice::text("sqlite"),
                Choice::text("neon").disabled("needs an account"),
                Choice::text("postgres"),
            ],
        ),
    )
    .await?;
    let features = multiselect(
        &ctx,
        MultiselectSettings::new(
            "Features",
            vec![Choice::text("backups"), Choice::text("telemetry")],
        ),
    )
    .await?;
    let feature = select(
        &ctx,
        SelectSettings::new(
            "Feature",
            vec![Choice::text("metrics"), Choice::text("alerts")],
        )
        .search(),
    )
    .await?;
    let notes = editor(
        &ctx,
        EditorSettings::new("Release notes").default("Notes"),
        Verbatim,
    )
    .await?;
    ctx.out
        .info(&json!([name, token, deploy, storage, features, feature, notes]).to_string())
        .await
}

/// Text streamed across both a word boundary and a line break.
struct Answer(usize);

impl Stream for Answer {
    type Item = Result<String, Error>;

    fn poll_next(mut self: Pin<&mut Self>, _: &mut TaskContext<'_>) -> Poll<Option<Self::Item>> {
        let parts = [
            "Loom is a toolkit for",
            " command-line applications.\nIt parses, rou",
            "tes, and renders.",
        ];
        let part = parts.get(self.0).map(|part| Ok((*part).to_owned()));
        self.0 += 1;
        Poll::Ready(part)
    }
}
