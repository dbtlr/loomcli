//! Fixtures and screen assertions for the progress tests on a real terminal.

use std::collections::HashSet;
use std::future::Future;

use loomcli_core::{
    Application, BackgroundPolicy, Context, Error, Plugin, ProcessFields, RenderingPolicy,
    RunOptions, Switch, ThemeMapping, process_handle, style,
};
use loomcli_prompts::{ProgressStyleSettings, Spinner, progress_style};

use super::fixture;
use super::screen::{Shown, Terminal};

/// The reference fixture's regular viewport height.
pub const ROWS: u16 = 30;

/// Runs the action with a one-frame spinner and faint dim and yellow warning tokens.
pub async fn run<F, Fut>(interval: u64, action: F)
where
    F: Fn(Context) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), Error>> + Send + 'static,
{
    let theme = Plugin::new("@fixture/progress-theme").theme(
        ThemeMapping::new()
            .entry("dim", style().faint())
            .entry("warning", style().yellow()),
    );
    let spinner =
        progress_style(ProgressStyleSettings::new().spinner(Spinner::new(["◐"], interval)));
    let app = Application::new("progress")
        .plugins([theme, spinner])
        .rendering(
            RenderingPolicy::new()
                .background(BackgroundPolicy::Dark)
                .color(Switch::Always)
                .modifiers(Switch::Always),
        )
        .action(action);
    let code = app
        .run(RunOptions::new().process(process_handle(ProcessFields::new().argv([] as [&str; 0]))))
        .await;
    assert_eq!(code.get(), 0);
}

/// The terminal screen and scrollback at one checkpoint.
pub fn screen(transcript: &str, mark: &str, columns: u16, rows: u16) -> Shown {
    let mut terminal = Terminal::new(columns.into(), rows.into());
    terminal.feed(fixture::at(transcript, mark).0);
    terminal.shown()
}

/// Asserts a row with the expected prefix followed by seconds to one decimal place.
#[track_caller]
pub fn timed(row: &str, prefix: &str) {
    let seconds = row
        .strip_prefix(prefix)
        .and_then(|rest| rest.strip_prefix(" · "));
    assert!(
        seconds.is_some_and(|value| {
            let Some((whole, fraction)) = value.strip_suffix('s').and_then(|n| n.split_once('.'))
            else {
                return false;
            };
            !whole.is_empty()
                && whole.bytes().all(|byte| byte.is_ascii_digit())
                && fraction.len() == 1
                && fraction.as_bytes()[0].is_ascii_digit()
        }),
        "Expected {prefix:?} followed by elapsed time, got {row:?}"
    );
}

/// Asserts that a redraw left no duplicate rows in the screen or scrollback.
#[track_caller]
pub fn unique_rows(lines: &[String]) {
    let mut seen = HashSet::new();
    for line in lines.iter().filter(|line| !line.is_empty()) {
        assert!(seen.insert(line), "Repeated row {line:?} in {lines:#?}");
    }
}
