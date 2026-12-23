//! What the results of `install` and `status` share: the author's members with the reserved names
//! dropped, and the rows both text views print under their first line.

use loomcli_core::width;
use serde_json::{Map, Value};

use crate::encode::stringify;

/// The spaces between the longest row name and every row's value.
const GUTTER: usize = 2;

/// The rows' indent under the first line.
const INDENT: &str = "  ";

/// The author's members without the `reserved` names, so Loom's value stands even where Loom omits
/// the member.
pub(super) fn unreserved(mut extras: Map<String, Value>, reserved: &[&str]) -> Map<String, Value> {
    extras.retain(|key, _| !reserved.contains(&key.as_str()));
    extras
}

/// The author's members that print as rows, in the map's order. Their names and values are printed
/// as the author gives them.
pub(super) fn member_rows(extras: &Map<String, Value>) -> impl Iterator<Item = (String, String)> {
    extras
        .iter()
        .filter_map(|(key, value)| Some((key.clone(), scalar_text(value)?)))
}

/// An author's member that prints as a text row: a string as it is, and a number or a boolean as
/// JavaScript's `String()` writes it.
fn scalar_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(_) | Value::Bool(_) => stringify(value, false).ok(),
        _ => None,
    }
}

/// The rows under a headline, each name padded to the longest name plus two spaces.
pub(super) fn aligned_rows(rows: &[(String, String)]) -> String {
    let column = rows.iter().map(|(name, _)| width(name)).max().unwrap_or(0) + GUTTER;
    let mut text = String::new();
    for (name, value) in rows {
        let padding = " ".repeat(column - width(name));
        text.push_str(&format!("{INDENT}{name}{padding}{value}\n"));
    }
    text
}
