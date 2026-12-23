//! The labeled rows a status view prints under each headline.

use loomcli_core::width;

/// The spaces between the longest row name and every row's value.
const GUTTER: usize = 2;

/// The rows' indent under the headline.
const INDENT: &str = "  ";

/// The rows under a headline, each name padded to the longest name plus two spaces.
pub(crate) fn aligned_rows(rows: &[(String, String)]) -> String {
    let column = rows.iter().map(|(name, _)| width(name)).max().unwrap_or(0) + GUTTER;
    let mut text = String::new();
    for (name, value) in rows {
        let padding = " ".repeat(column - width(name));
        text.push_str(&format!("{INDENT}{name}{padding}{value}\n"));
    }
    text
}
