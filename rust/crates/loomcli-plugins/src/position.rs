//! A place in a file's text, the same whichever parser found it.

/// A place in a file's text, as an editor shows it: its line and its column, each counted from 1.
/// A line ends at LF, at CRLF, or at a lone CR, and a column counts characters, one per code
/// point, so the place reads the same whichever parser found it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub struct Position {
    /// The one-based line.
    pub line: usize,
    /// The one-based column.
    pub column: usize,
}

/// The position of a byte offset in a text. An offset inside a character, or past the end, counts
/// to the end of the text before it.
pub(crate) fn position_at(text: &str, offset: usize) -> Position {
    let mut line = 1;
    let mut column = 1;
    let mut characters = text.char_indices().peekable();
    while let Some((at, character)) = characters.next() {
        if at >= offset {
            break;
        }
        match character {
            '\r' => {
                // A CRLF ends one line, at its LF.
                if characters
                    .peek()
                    .is_some_and(|(next, after)| *after == '\n' && *next < offset)
                {
                    continue;
                }
                line += 1;
                column = 1;
            }
            '\n' => {
                line += 1;
                column = 1;
            }
            _ => column += 1,
        }
    }
    Position { line, column }
}
