//! The fixed data every action reads, and the JSON layout that prints it.

use loomcli_core::Inputs;
use loomcli_plugins::help::extension::{HELP_INPUT, HelpInputFacts};
use loomcli_validators::integer;
use serde::Serialize;
use serde_json::Value;

/// One entry of the fixed data.
#[derive(Clone, Debug, Serialize)]
pub struct Entry {
    /// The entry's name.
    pub name: &'static str,
    /// What the entry holds.
    #[serde(rename = "type")]
    pub kind: &'static str,
}

/// Every entry, in order.
pub const ENTRIES: [Entry; 2] = [
    Entry {
        name: "alpha",
        kind: "letter",
    },
    Entry {
        name: "one",
        kind: "number",
    },
];

/// The entry with this name, if there is one.
pub fn find_entry(name: &str) -> Option<&'static Entry> {
    ENTRIES.iter().find(|entry| entry.name == name)
}

/// The JSON layout `show`, the deprecated `read`, and `pick` share, with an exclusive pair.
#[derive(Inputs)]
#[inputs(option_set, exclusive("compact", "indent"))]
pub struct Layout {
    /// Print the JSON on one line.
    #[option]
    pub compact: bool,
    /// Indent nested JSON by this many spaces, from 0 to 8.
    #[option(
        default = "2",
        extensions = [HELP_INPUT.value(HelpInputFacts::placeholder("spaces"))],
        validate = integer().min(0).max(8)
    )]
    pub indent: i64,
}

impl Layout {
    /// The value as `JSON.stringify` writes it with this layout: one line when compact or
    /// indented by zero spaces, otherwise each member on its own line.
    pub fn format(&self, value: &Value) -> String {
        let width = usize::try_from(self.indent).unwrap_or_default();
        if self.compact || width == 0 {
            return value.to_string();
        }
        let indent = " ".repeat(width);
        let mut bytes = Vec::new();
        let formatter = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
        let mut serializer = serde_json::Serializer::with_formatter(&mut bytes, formatter);
        match value.serialize(&mut serializer) {
            Ok(()) => String::from_utf8(bytes).unwrap_or_default(),
            Err(_) => value.to_string(),
        }
    }
}
