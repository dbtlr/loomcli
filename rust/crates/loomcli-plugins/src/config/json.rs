//! JSON with comments: `//` and `/* */` comments wherever JSON allows whitespace, and one comma
//! after the last item of an object or an array, as tsconfig reads its files. Nothing else of
//! JSON5 is read. A file that does not parse names the first character it cannot accept, or the
//! end of a text that ends early. A text that passes builds the value `JSON.parse` would: a number
//! as a 64-bit float, a repeated key at its first position with its last value.

use super::document::{ObjectBuilder, Value};
use super::reading::{Clause, Reading};
use crate::json_scan::{Container, Kind, Mode, Part, decode_string, number_of, scan};

/// One open container, with what it holds so far.
enum Open {
    Array(Vec<Value>),
    Object {
        entries: ObjectBuilder,
        key: Option<String>,
    },
}

/// The value the scan's parts build: the open containers and the finished value.
#[derive(Default)]
struct Builder {
    open: Vec<Open>,
    done: Option<Value>,
}

impl Builder {
    /// Places a finished value in its container, or as the whole document.
    fn place(&mut self, value: Value) {
        match self.open.last_mut() {
            Some(Open::Array(items)) => items.push(value),
            Some(Open::Object { entries, key }) => {
                if let Some(key) = key.take() {
                    entries.insert(key, value);
                }
            }
            None => self.done = Some(value),
        }
    }

    fn take(&mut self, part: Part<'_>) {
        match part {
            Part::Open(Container::Array, _) => self.open.push(Open::Array(Vec::new())),
            Part::Open(Container::Object, _) => self.open.push(Open::Object {
                entries: ObjectBuilder::default(),
                key: None,
            }),
            Part::Close(_) => match self.open.pop() {
                Some(Open::Array(items)) => self.place(Value::array(items)),
                Some(Open::Object { entries, .. }) => self.place(entries.build()),
                None => {}
            },
            Part::Key(token) => {
                if let Some(Open::Object { key, .. }) = self.open.last_mut() {
                    *key = Some(decode_string(token.text));
                }
            }
            Part::Scalar(token) => self.place(match (token.kind, token.text) {
                (Kind::String, text) => Value::Text(decode_string(text)),
                (Kind::Number, text) => Value::Number(number_of(text)),
                (_, "true") => Value::Bool(true),
                (_, "false") => Value::Bool(false),
                _ => Value::Null,
            }),
        }
    }
}

/// The one JSON object a file's text holds, comments and trailing commas allowed, or where the
/// text breaks.
pub(crate) fn read_json(text: &str) -> Reading {
    let mut builder = Builder::default();
    match scan(text, Mode::Comments, |part| builder.take(part)) {
        Ok(()) => Reading::of(builder.done.unwrap_or(Value::Null), Clause::NotJsonObject),
        Err(offset) => Reading::broken(Clause::InvalidJson, text, offset),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::reading::Position;

    fn broken(line: usize, column: usize) -> Reading {
        Reading::Unusable {
            clause: Clause::InvalidJson,
            at: Some(Position { line, column }),
        }
    }

    fn object(entries: Vec<(&str, Value)>) -> Reading {
        let mut builder = ObjectBuilder::default();
        for (key, value) in entries {
            builder.insert(key.to_owned(), value);
        }
        Reading::Usable(builder.build())
    }

    fn text(value: &str) -> Value {
        Value::Text(value.to_owned())
    }

    // config-formats.test.ts: "a JSON file reads %s".
    #[test]
    fn a_json_file_reads_comments_and_trailing_commas() {
        let five = || object(vec![("minBytes", Value::Number(5.0))]);
        for (text, expected) in [
            ("{\n  // the threshold\n  \"minBytes\": 5\n}", five()),
            ("{ /* why */ \"minBytes\": /* bytes */ 5 }", five()),
            ("{ \"minBytes\": 5 } // done", five()),
            ("{ \"minBytes\": 5, }", five()),
            (
                "{ \"fields\": [\"a\", \"b\",] }",
                object(vec![(
                    "fields",
                    Value::array(vec![
                        super::super::document::Value::Text("a".into()),
                        Value::Text("b".into()),
                    ]),
                )]),
            ),
            (
                "{ \"fields\": [\"a\", // last\n] }",
                object(vec![(
                    "fields",
                    Value::array(vec![Value::Text("a".into())]),
                )]),
            ),
            (
                "{ \"url\": \"https://x/*y*/\" }",
                object(vec![("url", Value::Text("https://x/*y*/".into()))]),
            ),
        ] {
            assert_eq!(read_json(text), expected, "{text:?}");
        }
    }

    // config-formats.test.ts: "a JSON file with comments reads the values JSON.parse reads".
    #[test]
    fn a_json_file_reads_the_values_json_parse_reads_with_a_proto_key_as_an_own_key() {
        let text =
            r#"{ "__proto__": { "polluted": true }, "n": 1e2, "s": "é\n", /* c */ "x": null }"#;
        assert_eq!(
            read_json(text),
            object(vec![
                (
                    "__proto__",
                    match object(vec![("polluted", Value::Bool(true))]) {
                        Reading::Usable(value) => value,
                        Reading::Unusable { .. } => Value::Null,
                    }
                ),
                ("n", Value::Number(100.0)),
                ("s", text_value("é\n")),
                ("x", Value::Null),
            ])
        );
    }

    fn text_value(value: &str) -> Value {
        text(value)
    }

    // config-formats.test.ts: "a JSON file with %s names its line and column".
    #[test]
    fn a_json_file_that_breaks_names_its_line_and_column() {
        for (text, line, column) in [
            ("", 1, 1),
            ("{\"limits\": ", 1, 12),
            ("{\n  \"a\": 1,\n  \"b\": tru\n}", 3, 8),
            ("[,]", 1, 2),
            ("[1,,]", 1, 4),
            ("{,}", 1, 2),
            ("{ a: 1 }", 1, 3),
            ("{ \"a\" 1 }", 1, 7),
            ("[01]", 1, 3),
            ("[1.]", 1, 3),
            ("{ \"a\": \"x\ny\" }", 1, 10),
            (r#"{ "a": "\x" }"#, 1, 9),
            (r#"{ "a": "\u12" }"#, 1, 9),
            ("{ \"a\": \"x", 1, 10),
            ("{ \"a\": 1 /* never closed", 1, 10),
            ("{ \"a\": 1 / }", 1, 10),
            ("{} {}", 1, 4),
            ("{\u{a0}}", 1, 2),
            ("{ \"a\": [1} }", 1, 10),
            ("{ \"a\": 1", 1, 9),
        ] {
            assert_eq!(read_json(text), broken(line, column), "{text:?}");
        }
    }

    // config-formats.test.ts: a column counts characters, and every line ending ends a line.
    #[test]
    fn a_column_counts_characters_and_a_line_ends_at_lf_crlf_or_cr() {
        assert_eq!(read_json("{ \"é😀\": x }"), broken(1, 9));
        assert_eq!(read_json("{\r\n\"a\": 1,\r\n\"b\": x}"), broken(3, 6));
        assert_eq!(read_json("{\r\"a\": x}"), broken(2, 6));
    }

    // config-formats.test.ts: a JSON file whose top level is not an object has no position.
    #[test]
    fn a_top_level_that_is_not_an_object_has_no_position() {
        assert_eq!(
            read_json("[1] // a list"),
            Reading::Unusable {
                clause: Clause::NotJsonObject,
                at: None
            }
        );
    }

    #[test]
    fn an_overflowing_literal_reads_as_an_infinity_and_a_repeated_key_takes_its_last_value() {
        assert_eq!(
            read_json(r#"{"a": 1e400, "b": -1e400, "a": 2}"#),
            object(vec![
                ("a", Value::Number(2.0)),
                ("b", Value::Number(f64::NEG_INFINITY))
            ])
        );
        assert_eq!(
            read_json(r#"{"s": "😀 \ud800"}"#),
            object(vec![("s", text("😀 \u{fffd}"))])
        );
    }
}
