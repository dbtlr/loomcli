//! Adapts the screen replay to mock-process writes.

#[path = "screen.rs"]
mod terminal;

use loomcli_testing::Write;
use terminal::{Shown, Terminal};

/// What a terminal `columns` wide shows after the writes, stdout's included when `stdout` is on
/// the same terminal.
pub fn replay(writes: &[Write], columns: usize, stdout: bool) -> Shown {
    let mut terminal = Terminal::new(columns, usize::MAX);
    for write in writes {
        match write {
            Write::Stderr(text) => terminal.feed(text),
            Write::Stdout(text) if stdout => terminal.feed(text),
            _ => {}
        }
    }
    terminal.shown()
}

/// Every byte written to stderr, and to stdout when `stdout` is on the same terminal, in order.
pub fn written(writes: &[Write], stdout: bool) -> String {
    writes
        .iter()
        .filter_map(|write| match write {
            Write::Stderr(text) => Some(text.as_str()),
            Write::Stdout(text) if stdout => Some(text.as_str()),
            _ => None,
        })
        .collect()
}
