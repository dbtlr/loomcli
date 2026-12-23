//! What the results of `install` and `status` share: the author's members with the reserved names
//! dropped, and the rows both text views print for them.

use serde_json::{Map, Value};

use crate::encode::stringify;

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
