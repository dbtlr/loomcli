//! The real-terminal case from `v0.20.0:packages/core/tests/streamed-pty.test.ts`.

#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::panic)]

#[path = "../../../test-support/pty/fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "../../../test-support/pty/mod.rs"]
mod pty;
#[path = "../../../test-support/screen.rs"]
mod screen;
#[path = "support/streaming.rs"]
#[allow(dead_code)]
mod streaming;

use std::task::Poll;

use loomcli_core::{
    Application, BackgroundPolicy, Context, EndState, ProcessFields, RegionOptions,
    RenderingPolicy, RunOptions, StreamedMessage, Switch, View, process_handle,
};
use screen::Terminal;
use streaming::PollStream;

const COLUMNS: u16 = 40;
const ROWS: u16 = 30;
const PARTS: [&str; 4] = [
    "Loom is a toolkit for",
    " command-line applications.",
    " It parses, rou",
    "tes, and renders.",
];

#[test]
fn a_streamed_message_grows_above_the_live_region_and_ends_as_the_joined_text() {
    let transcript = fixture::finish(&mut fixture::open("streamed", COLUMNS, ROWS));
    let (streamed, joined) = fixture::at(&transcript, "joined");
    let screen = |text: &str| {
        let mut terminal = Terminal::new(COLUMNS.into(), ROWS.into());
        terminal.feed(text);
        terminal.shown().lines
    };
    let chunks: [&[&str]; 4] = [
        &["ℹ Loom is a toolkit for", "Working"],
        &[
            "ℹ Loom is a toolkit for command-line",
            "  applications.",
            "Working",
        ],
        &[
            "ℹ Loom is a toolkit for command-line",
            "  applications. It parses, rou",
            "Working",
        ],
        &[
            "ℹ Loom is a toolkit for command-line",
            "  applications. It parses, routes, and",
            "  renders.",
            "Working",
        ],
    ];
    for (index, expected) in chunks.into_iter().enumerate() {
        assert_eq!(
            screen(fixture::at(streamed, &format!("chunk-{index}")).0),
            expected
        );
    }
    assert_eq!(screen(streamed), screen(joined));
    assert_eq!(screen(streamed), chunks[3]);
}

#[tokio::test]
async fn terminal_fixture() {
    if fixture::scenario().is_none() {
        return;
    }
    fixture::begin();
    answer(true).await;
    fixture::mark("joined");
    answer(false).await;
    fixture::done();
}

/// Writes the same answer above a live region in one message or a stream of four chunks.
async fn answer(streamed: bool) {
    let app = Application::new("pty").action(move |ctx: Context| async move {
        let region = ctx.out.region(RegionOptions::new());
        region
            .draw(
                &(),
                &View::new(|_: &(), _| Ok::<_, loomcli_core::Error>("Working".into())),
            )
            .await?;
        if streamed {
            let mut index = 0;
            let chunks = PollStream(move |_: &mut std::task::Context<'_>| {
                if index > 0 {
                    // Core polls the next chunk after writing the previous chunk.
                    fixture::mark(&format!("chunk-{}", index - 1));
                }
                let part = PARTS.get(index).map(|part| Ok((*part).to_owned()));
                index += 1;
                Poll::Ready(part)
            });
            ctx.out.info(StreamedMessage::new(chunks)).await?;
        } else {
            ctx.out.info(&PARTS.concat()).await?;
        }
        region.end(EndState::Ended, None).await
    });
    let code = app
        .run(
            RunOptions::new()
                .process(process_handle(ProcessFields::new().argv([] as [&str; 0])))
                .rendering(
                    RenderingPolicy::new()
                        .background(BackgroundPolicy::Dark)
                        .color(Switch::Never)
                        .modifiers(Switch::Never),
                ),
        )
        .await;
    assert_eq!(code.get(), 0);
}
