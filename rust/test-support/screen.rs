//! A headless terminal for the controls Loom writes around live regions.
//!
//! Replays the single-column glyphs and terminal controls used in these tests. The viewport
//! retains scrollback and rejects unsupported controls. An LF also returns to column zero,
//! as in the reference's `v0.20.0:scripts/test-screen.ts`.

#![allow(clippy::panic)]

/// What the terminal shows once it has taken every write.
#[derive(Debug, PartialEq, Eq)]
pub struct Shown {
    /// Every row, scrollback first, each trimmed on the right, with trailing blank rows dropped.
    pub lines: Vec<String>,
    /// The cursor's column and its row counted from the first row of `lines`.
    pub cursor: (usize, usize),
    /// Rows with faint cells kept and all other cells replaced by spaces.
    pub dim: Vec<String>,
    /// Rows with foreground-colored cells kept and all other cells replaced by spaces.
    pub colored: Vec<String>,
}

#[derive(Clone, Copy, Default)]
struct Style {
    dim: bool,
    colored: bool,
}

#[derive(Clone, Copy)]
struct Cell {
    character: char,
    style: Style,
}

fn sequence_end(
    text: &str,
    prefix_len: usize,
    intermediates: std::ops::RangeInclusive<char>,
) -> Option<usize> {
    text.char_indices()
        .skip(prefix_len)
        .find(|(_, c)| !intermediates.contains(c))
        .map(|(index, c)| index + c.len_utf8())
}

fn parameter(text: &str) -> Option<usize> {
    if text.is_empty() {
        Some(0)
    } else if text.bytes().all(|byte| byte.is_ascii_digit()) {
        text.parse().ok()
    } else {
        None
    }
}

fn known_osc(body: &str) -> bool {
    let Some((command, payload)) = body.split_once(';') else {
        return false;
    };
    match command {
        "0" | "2" => true,            // Window title.
        "8" => payload.contains(';'), // Hyperlink.
        "7777" => true,               // PTY fixture checkpoint.
        _ => false,
    }
}

impl Default for Cell {
    fn default() -> Self {
        Self {
            character: ' ',
            style: Style::default(),
        }
    }
}

/// Replays terminal writes while keeping the cursor and each cell's style.
pub struct Terminal {
    columns: usize,
    height: usize,
    first_visible: usize,
    rows: Vec<Vec<Cell>>,
    style: Style,
    row: usize,
    column: usize,
    saved_cursor: (usize, usize, Style),
}

impl Terminal {
    /// Starts with a blank viewport of the given width and height.
    pub fn new(columns: usize, height: usize) -> Self {
        Self {
            columns,
            height,
            first_visible: 0,
            style: Style::default(),
            rows: vec![Vec::new()],
            row: 0,
            column: 0,
            saved_cursor: (0, 0, Style::default()),
        }
    }

    fn line(&mut self) -> &mut Vec<Cell> {
        while self.rows.len() <= self.row {
            self.rows.push(Vec::new());
        }
        &mut self.rows[self.row]
    }

    fn next_row(&mut self) {
        self.row += 1;
        self.column = 0;
        self.first_visible = self
            .first_visible
            .max((self.row + 1).saturating_sub(self.height));
        self.line();
    }

    /// A column just past the last cell means the next printable character wraps.
    fn print(&mut self, character: char) {
        if self.column == self.columns {
            self.next_row();
        }
        let column = self.column;
        let style = self.style;
        let line = self.line();
        if line.len() <= column {
            line.resize(column + 1, Cell::default());
        }
        line[column] = Cell { character, style };
        self.column += 1;
    }

    /// Replays complete terminal sequences and UTF-8 text from a write or transcript.
    pub fn feed(&mut self, mut text: &str) {
        while let Some(c) = text.chars().next() {
            if c == '\x1b' {
                text = self.escape(text);
                continue;
            }
            text = &text[c.len_utf8()..];
            match c {
                '\n' => self.next_row(),
                '\r' => self.column = 0,
                '\x08' => self.column = self.column.min(self.columns - 1).saturating_sub(1),
                '\t' if self.column < self.columns => {
                    self.column = (self.column / 8 * 8 + 8).min(self.columns - 1);
                }
                '\x07' | '\t' => {}
                c if c.is_control() => panic!("Unsupported terminal sequence {c:?}"),
                c => self.print(c),
            }
        }
    }

    /// Reads and applies one complete escape sequence, returning the text after it.
    fn escape<'a>(&mut self, text: &'a str) -> &'a str {
        let body = &text[1..];
        let end = match body.as_bytes().first() {
            Some(b'[') => sequence_end(body, 1, ' '..='?'),
            Some(b']' | b'P' | b'X' | b'^' | b'_') => body.find(['\x07', '\x1b']).map(|end| {
                end + if body[end..].starts_with("\x1b\\") {
                    2
                } else {
                    1
                }
            }),
            _ => sequence_end(body, 0, ' '..='/'),
        };
        let (sequence, rest) = text.split_at(end.map_or(text.len(), |end| end + 1));
        let handled = end.is_some() && self.apply_escape(&sequence[1..]);
        assert!(handled, "Unsupported terminal sequence {sequence:?}");
        rest
    }

    fn apply_escape(&mut self, body: &str) -> bool {
        if let Some(csi) = body.strip_prefix('[') {
            return self.csi(csi);
        }
        if let Some(osc) = body.strip_prefix(']') {
            return osc
                .strip_suffix('\x07')
                .or_else(|| osc.strip_suffix("\x1b\\"))
                .is_some_and(known_osc);
        }
        match body {
            "7" => self.save_cursor(),
            "8" => self.restore_cursor(),
            "D" => {
                let column = self.column.min(self.columns - 1);
                self.next_row();
                self.column = column;
            }
            "E" => self.next_row(),
            "M" => {
                self.column = self.column.min(self.columns - 1);
                if self.row == self.first_visible {
                    self.scroll_down(1);
                } else {
                    self.row -= 1;
                }
            }
            // The streamed escape fixture preserves this DECUDK device control as data.
            body if body.starts_with("P1;2|") && body.ends_with("\x1b\\") => {}
            _ => return false,
        }
        true
    }

    fn csi(&mut self, body: &str) -> bool {
        let Some((end, command)) = body.char_indices().next_back() else {
            return false;
        };
        let parameters = &body[..end];
        match (command, parameters) {
            ('m', _) => return self.sgr(parameters),
            // Cursor visibility and bracketed paste do not shift or overwrite cells.
            ('h' | 'l', "?25" | "?2004") => return true,
            ('s', "") => {
                self.save_cursor();
                return true;
            }
            ('u', "") => {
                self.restore_cursor();
                return true;
            }
            ('H' | 'f', _) => {
                let (row, column) = parameters.split_once(';').unwrap_or((parameters, ""));
                let (Some(row), Some(column)) = (parameter(row), parameter(column)) else {
                    return false;
                };
                self.move_cursor(
                    self.first_visible.saturating_add(row.saturating_sub(1)),
                    column.saturating_sub(1),
                );
                return true;
            }
            _ => {}
        }

        let Some(value) = parameter(parameters) else {
            return false;
        };
        let count = value.max(1);
        let row = self.row;
        let column = self.column.min(self.columns - 1);
        match command {
            'A' => self.move_cursor(row.saturating_sub(count), column),
            'B' | 'e' => self.move_cursor(row.saturating_add(count), column),
            'C' | 'a' => self.move_cursor(row, column.saturating_add(count)),
            'D' => self.move_cursor(row, column.saturating_sub(count)),
            'E' => self.move_cursor(row.saturating_add(count), 0),
            'F' => self.move_cursor(row.saturating_sub(count), 0),
            'G' | '`' => self.move_cursor(row, count - 1),
            'd' => self.move_cursor(self.first_visible.saturating_add(count - 1), column),
            'J' if value <= 3 => self.erase_display(value),
            'K' if value <= 2 => self.erase_line(value),
            'S' => {
                let end = self
                    .first_visible
                    .saturating_add(count)
                    .min(self.rows.len());
                self.rows.drain(self.first_visible..end);
            }
            'T' => self.scroll_down(count),
            _ => return false,
        }
        true
    }

    fn move_cursor(&mut self, row: usize, column: usize) {
        self.row = row.clamp(
            self.first_visible,
            self.first_visible.saturating_add(self.height - 1),
        );
        self.column = column.min(self.columns - 1);
    }

    fn save_cursor(&mut self) {
        self.saved_cursor = (self.row, self.column, self.style);
    }

    fn restore_cursor(&mut self) {
        let (row, column, style) = self.saved_cursor;
        self.move_cursor(row, column);
        self.style = style;
    }

    fn erase_line(&mut self, mode: usize) {
        let column = self.column;
        let line = self.line();
        match mode {
            0 => line.truncate(column),
            1 => {
                let end = (column + 1).min(line.len());
                line[..end].fill(Cell::default());
            }
            2 => line.clear(),
            _ => unreachable!(),
        }
    }

    fn erase_display(&mut self, mode: usize) {
        match mode {
            0 => {
                self.erase_line(0);
                self.rows.truncate(self.row + 1);
            }
            1 => {
                self.erase_line(1);
                for row in &mut self.rows[self.first_visible..self.row] {
                    row.clear();
                }
            }
            2 => self.rows.truncate(self.first_visible),
            3 => {
                self.rows.drain(..self.first_visible);
                self.row -= self.first_visible;
                self.first_visible = 0;
            }
            _ => unreachable!(),
        }
    }

    fn scroll_down(&mut self, count: usize) {
        let count = count.min(self.height);
        self.rows
            .truncate(self.first_visible.saturating_add(self.height - count));
        if self.rows.len() > self.first_visible {
            self.rows.splice(
                self.first_visible..self.first_visible,
                std::iter::repeat_with(Vec::new).take(count),
            );
        }
    }

    fn sgr(&mut self, parameters: &str) -> bool {
        let mut parameters = parameters.split(';');
        while let Some(value) = parameters.next() {
            match parameter(value) {
                Some(0) => self.style = Style::default(),
                Some(2) => self.style.dim = true,
                Some(22) => self.style.dim = false,
                Some(30..=37 | 90..=97) => self.style.colored = true,
                Some(39) => self.style.colored = false,
                Some(code @ (38 | 48 | 58)) => {
                    let count = match parameters.next() {
                        Some("5") => 1,
                        Some("2") => 3,
                        _ => return false,
                    };
                    if !(0..count).all(|_| {
                        parameters
                            .next()
                            .is_some_and(|part| part.parse::<u8>().is_ok())
                    }) {
                        return false;
                    }
                    self.style.colored |= code == 38;
                }
                // Other supported attributes do not affect the faint or foreground projections.
                Some(1 | 3..=9 | 21 | 23..=29 | 40..=47 | 49 | 53 | 55 | 59 | 100..=107) => {}
                _ => return false,
            }
        }
        true
    }

    /// Reads the screen and scrollback, with trailing blank rows dropped.
    pub fn shown(&self) -> Shown {
        fn row_text(row: &[Cell], keep: impl Fn(Style) -> bool) -> String {
            row.iter()
                .map(|cell| {
                    if keep(cell.style) {
                        cell.character
                    } else {
                        ' '
                    }
                })
                .collect::<String>()
                .trim_end()
                .to_owned()
        }

        let mut lines: Vec<String> = self
            .rows
            .iter()
            .map(|row| row_text(row, |_| true))
            .collect();
        while lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        let rows = &self.rows[..lines.len()];
        Shown {
            lines,
            cursor: (self.column, self.row),
            dim: rows
                .iter()
                .map(|row| row_text(row, |style| style.dim))
                .collect(),
            colored: rows
                .iter()
                .map(|row| row_text(row, |style| style.colored))
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Terminal;

    #[test]
    fn erase_display_clears_the_viewport_and_keeps_scrollback_and_cursor() {
        let mut terminal = Terminal::new(20, 2);
        terminal.feed("scrollback\nvisible\nlast");
        terminal.feed("\x1b[2J");
        let shown = terminal.shown();
        assert_eq!(shown.lines, ["scrollback"]);
        assert_eq!(shown.cursor, (4, 2));
    }

    #[test]
    fn unknown_controls_fail_replay_with_their_sequences() {
        for control in ["\x1b[?1049h", "\x1b]50;font\x07", "\x1b(B"] {
            let result = std::panic::catch_unwind(|| Terminal::new(20, 2).feed(control));
            let Err(panic) = result else {
                panic!("Replay accepted {control:?}");
            };
            assert_eq!(
                panic.downcast_ref::<String>(),
                Some(&format!("Unsupported terminal sequence {control:?}"))
            );
        }
    }

    #[test]
    fn display_and_line_erases_respect_the_cursor_and_viewport() {
        let mut terminal = Terminal::new(20, 3);
        terminal.feed("scrollback\nleft1\nmiddle2\nright3\x1b[2;3H\x1b[1J");
        assert_eq!(
            terminal.shown().lines,
            ["scrollback", "", "   dle2", "right3"]
        );

        terminal.feed("\x1b[3J\x1b[2;5H\x1b[K\x1b[3;2H\x1b[1K");
        assert_eq!(terminal.shown().lines, ["", "   d", "  ght3"]);

        terminal.feed("\x1b[2K\x1b[2;4H\x1b[J");
        assert!(terminal.shown().lines.is_empty());
        assert_eq!(terminal.shown().cursor, (3, 1));
    }

    #[test]
    fn scrolling_moves_viewport_rows_and_cursor_restore_recovers_style() {
        let mut terminal = Terminal::new(20, 3);
        terminal.feed("above\nabc\ndef\nghi\x1b[2;2H\x1b[2;31m\x1b7\n\x1b[0m\x1b[S\x1b8X\x1b[T");
        let shown = terminal.shown();
        assert_eq!(shown.lines, ["above", "", "def", "gXi"]);
        assert_eq!(shown.dim[3], " X");
        assert_eq!(shown.colored[3], " X");
        assert_eq!(shown.cursor, (2, 2));
    }
}
