//! The hidden `paths` action lists document paths in depth-first order.

use loomcli_core::{Context, Outcome, RowsResult};
use serde_json::Value;

use crate::document_input::DocumentInputs;
use crate::entries::Entry;
use crate::json::object_members;
use crate::kinds::describe_kind;
use crate::read_json::read_json;

/// The path of the whole document, which resolves to the document itself.
const ROOT: &str = ".";

/// A child is reached from its parent by one segment, and the root spells no segment of its own.
fn join(parent: &str, segment: &str) -> String {
    if parent == ROOT {
        segment.to_owned()
    } else {
        format!("{parent}.{segment}")
    }
}

/// The members of one value under the segment that reaches each, in document order. The walk owns
/// the value, so each member moves out of it and no subtree is copied.
fn members(value: Value) -> Vec<(String, Value)> {
    match value {
        Value::Array(items) => items
            .into_iter()
            .enumerate()
            .map(|(index, item)| (index.to_string(), item))
            .collect(),
        Value::Object(record) => object_members(record),
        _ => Vec::new(),
    }
}

/// Visit one value per row. Push children in reverse order so the next pop follows document order.
fn walk(document: Value) -> impl Iterator<Item = Entry> {
    let mut pending = vec![(ROOT.to_owned(), document)];
    std::iter::from_fn(move || {
        let (path, value) = pending.pop()?;
        let kind = describe_kind(&value);
        pending.extend(
            members(value)
                .into_iter()
                .rev()
                .map(|(segment, member)| (join(&path, &segment), member)),
        );
        Some(Entry { kind, path })
    })
}

/// The walk is the result, so core writes each row as the walk yields it.
pub async fn list_paths(context: Context<DocumentInputs, RowsResult<Entry>>) -> Outcome {
    let Context {
        inputs, out, log, ..
    } = context;
    let document = read_json(&inputs.file, &log).await?;
    out.results(walk(document)).await
}
