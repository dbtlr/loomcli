//! The layout options shared by every Command that prints JSON.

use loomcli_core::Inputs;
use loomcli_validators::integer;
use serde::Serialize;
use serde_json::Serializer;
use serde_json::ser::PrettyFormatter;

/// The two ways to lay out printed JSON, which no Command may combine.
#[derive(Inputs)]
#[inputs(option_set, exclusive("compact", "indent"))]
pub struct JsonLayout {
    /// Print the JSON on one line.
    #[option]
    pub compact: bool,
    /// Indent nested JSON by this many spaces, from 0 to 8.
    #[option(default = "2", validate = integer().min(0).max(8))]
    pub indent: i64,
}

impl JsonLayout {
    /// A value as JSON, on one line when compact or indented by 0, and otherwise indented by the
    /// chosen spaces, as `JSON.stringify` writes it.
    pub fn format(&self, value: &impl Serialize) -> Result<String, serde_json::Error> {
        let width = usize::try_from(self.indent).unwrap_or_default();
        if self.compact || width == 0 {
            return serde_json::to_string(value);
        }
        let indent = " ".repeat(width);
        let mut text = Vec::new();
        value.serialize(&mut Serializer::with_formatter(
            &mut text,
            PrettyFormatter::with_indent(indent.as_bytes()),
        ))?;
        Ok(String::from_utf8_lossy(&text).into_owned())
    }
}
