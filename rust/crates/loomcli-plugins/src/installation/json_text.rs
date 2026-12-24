//! The text edits of a JSON file the operator owns: an item added to, replaced in, or removed from
//! the one array a pointer leads to, with every byte outside the change kept. Each edit reads the
//! text again and answers `None` when it cannot: the text is not strict JSON, or a member on the
//! pointer's way is not an object or the member at its end is not an array.

use std::ops::Range;

use serde_json::{Map, Number, Value};

use crate::encode::stringify_indented;
use crate::json_scan::{Container, Kind, Mode, Part, decode_string, number_of, scan};

/// One value of a JSON text and the bytes it holds.
#[derive(Debug)]
struct Node {
    span: Range<usize>,
    data: Data,
}

#[derive(Debug)]
enum Data {
    Scalar(Value),
    Array(Vec<Node>),
    Object(Vec<Member>),
}

/// One member of an object, whose bytes run from its name's quote to its value's end.
#[derive(Debug)]
struct Member {
    start: usize,
    name: String,
    value: Node,
}

impl Node {
    /// The value as a parser builds it: a repeated member at its first place with its last value. A
    /// number is a 64-bit float, and one that overflows, which JSON cannot write back, is `null`.
    fn value(&self) -> Value {
        match &self.data {
            Data::Scalar(value) => value.clone(),
            Data::Array(items) => Value::Array(items.iter().map(Node::value).collect()),
            Data::Object(members) => {
                let mut object = Map::new();
                for member in members {
                    object.insert(member.name.clone(), member.value.value());
                }
                Value::Object(object)
            }
        }
    }

    /// The bytes each child holds, an object's child from its name on.
    fn children(&self) -> Vec<Range<usize>> {
        match &self.data {
            Data::Scalar(_) => Vec::new(),
            Data::Array(items) => items.iter().map(|item| item.span.clone()).collect(),
            Data::Object(members) => members
                .iter()
                .map(|member| member.start..member.value.span.end)
                .collect(),
        }
    }

    /// The bytes between a container's brackets.
    fn inside(&self) -> Range<usize> {
        self.span.start + 1..self.span.end - 1
    }
}

/// The value the scan's parts build: the open containers, each with the name and start of the
/// member it is read for, and the finished value.
#[derive(Default)]
struct Builder {
    open: Vec<(usize, Data)>,
    names: Vec<(usize, String)>,
    done: Option<Node>,
}

impl Builder {
    fn place(&mut self, node: Node) {
        match self.open.last_mut() {
            Some((_, Data::Array(items))) => items.push(node),
            Some((_, Data::Object(members))) => {
                if let Some((start, name)) = self.names.pop() {
                    members.push(Member {
                        start,
                        name,
                        value: node,
                    });
                }
            }
            _ => self.done = Some(node),
        }
    }

    fn take(&mut self, part: Part<'_>) {
        match part {
            Part::Open(Container::Array, start) => self.open.push((start, Data::Array(Vec::new()))),
            Part::Open(Container::Object, start) => {
                self.open.push((start, Data::Object(Vec::new())));
            }
            Part::Close(end) => {
                if let Some((start, data)) = self.open.pop() {
                    self.place(Node {
                        span: start..end,
                        data,
                    });
                }
            }
            Part::Key(token) => self.names.push((token.start, decode_string(token.text))),
            Part::Scalar(token) => {
                let value = match (token.kind, token.text) {
                    (Kind::String, text) => Value::String(decode_string(text)),
                    (Kind::Number, text) => {
                        Number::from_f64(number_of(text)).map_or(Value::Null, Value::Number)
                    }
                    (_, "true") => Value::Bool(true),
                    (_, "false") => Value::Bool(false),
                    _ => Value::Null,
                };
                self.place(Node {
                    span: token.start..token.end(),
                    data: Data::Scalar(value),
                });
            }
        }
    }
}

/// The value a strict JSON text holds, or the byte offset where the text breaks.
fn node_of(text: &str) -> Result<Node, usize> {
    let mut builder = Builder::default();
    scan(text, Mode::Strict, |part| builder.take(part))?;
    // A scan that ends well always finishes one value.
    builder.done.ok_or(text.len())
}

/// The value a strict JSON text holds, as `JSON.parse` reads it, or the byte offset where the text
/// breaks.
#[cfg(feature = "agent-hooks")]
pub(crate) fn read_strict(text: &str) -> Result<Value, usize> {
    node_of(text).map(|node| node.value())
}

/// Whether two JSON values are equal: objects by their members whatever the order, arrays item by
/// item, and numbers by value.
pub(crate) fn equal_json(first: &Value, second: &Value) -> bool {
    match (first, second) {
        (Value::Array(first), Value::Array(second)) => {
            first.len() == second.len()
                && first
                    .iter()
                    .zip(second)
                    .all(|(one, other)| equal_json(one, other))
        }
        (Value::Object(first), Value::Object(second)) => {
            first.len() == second.len()
                && first
                    .iter()
                    .all(|(name, one)| second.get(name).is_some_and(|other| equal_json(one, other)))
        }
        (Value::Number(first), Value::Number(second)) => first.as_f64() == second.as_f64(),
        _ => first == second,
    }
}

/// The innermost container on the pointer's way that a text holds, how deep it sits, and the names
/// it lacks.
struct Place<'a> {
    container: Node,
    depth: usize,
    missing: &'a [String],
}

/// Follows the pointer through the text as far as its members are there. The last member of a name
/// counts, as a parser reads it.
fn locate<'a>(text: &str, pointer: &'a [String]) -> Option<Place<'a>> {
    let mut container = node_of(text).ok()?;
    for (depth, name) in pointer.iter().enumerate() {
        let Data::Object(members) = &mut container.data else {
            return None;
        };
        let Some(at) = members.iter().rposition(|member| member.name == *name) else {
            return Some(Place {
                container,
                depth,
                missing: &pointer[depth..],
            });
        };
        container = members.swap_remove(at).value;
    }
    matches!(container.data, Data::Array(_)).then_some(Place {
        container,
        depth: pointer.len(),
        missing: &[],
    })
}

/// Whether some text is strict JSON whose pointer passes through objects to an array or nothing.
pub(super) fn is_usable(text: &str, pointer: &[String]) -> bool {
    locate(text, pointer).is_some()
}

/// The bytes of each item equal to `value` in the array at the pointer, none when it is absent.
fn matches_of(place: &Place<'_>, value: &Value) -> Vec<Range<usize>> {
    match &place.container.data {
        Data::Array(items) if place.missing.is_empty() => items
            .iter()
            .filter(|item| equal_json(&item.value(), value))
            .map(|item| item.span.clone())
            .collect(),
        _ => Vec::new(),
    }
}

/// Whether the array at the pointer holds an item equal to `value`.
pub(super) fn holds_item(text: &str, pointer: &[String], value: &Value) -> bool {
    locate(text, pointer).is_some_and(|place| !matches_of(&place, value).is_empty())
}

/// How a file breaks and indents its lines, which every edit of one run writes in.
pub(super) struct Layout {
    line_break: &'static str,
    indent: String,
}

impl Layout {
    /// A file's first line break, a line feed when it has none, and the whitespace that begins its
    /// first indented line, two spaces when no line is indented.
    pub(super) fn of(text: &str) -> Self {
        let line_break = match text.find(['\r', '\n']) {
            Some(at) if text[at..].starts_with("\r\n") => "\r\n",
            Some(at) if text[at..].starts_with('\r') => "\r",
            _ => "\n",
        };
        let indent = text
            .split(['\r', '\n'])
            .find_map(|line| {
                let own = line.trim_start_matches(['\t', ' ']);
                let width = line.len() - own.len();
                (width > 0 && !own.is_empty()).then(|| line[..width].to_owned())
            })
            .unwrap_or_else(|| "  ".to_owned());
        Self { line_break, indent }
    }

    /// The line break and the indentation of a line at a depth.
    fn line(&self, depth: usize) -> String {
        format!("{}{}", self.line_break, self.indent.repeat(depth))
    }

    /// A value as `JSON.stringify` writes it, its lines indented to the depth it sits at.
    fn write(&self, value: &Value, depth: usize) -> Option<String> {
        // A string escapes its own line breaks, so each line feed here ends a line of the layout.
        let text = stringify_indented(value, &self.indent).ok()?;
        Some(text.replace('\n', &self.line(depth)))
    }
}

/// The text with some bytes of it replaced.
fn splice(text: &str, at: Range<usize>, replacement: &str) -> String {
    format!("{}{replacement}{}", &text[..at.start], &text[at.end..])
}

/// Adds `value` as the last item of the array at the pointer, creating each member it lacks.
pub(super) fn append_item(
    text: &str,
    pointer: &[String],
    value: &Value,
    layout: &Layout,
) -> Option<String> {
    let Place {
        container,
        depth,
        missing,
    } = locate(text, pointer)?;
    let child = match missing.split_first() {
        None => layout.write(value, depth + 1)?,
        Some((name, inner)) => {
            let array = Value::Array(vec![value.clone()]);
            let nested = inner.iter().rev().fold(array, |held, member| {
                Value::Object(Map::from_iter([(member.clone(), held)]))
            });
            format!(
                "{}: {}",
                Value::from(name.as_str()),
                layout.write(&nested, depth + 1)?
            )
        }
    };
    let line = layout.line(depth + 1);
    Some(match container.children().last() {
        Some(last) => splice(text, last.end..last.end, &format!(",{line}{child}")),
        None => splice(
            text,
            container.inside(),
            &format!("{line}{child}{}", layout.line(depth)),
        ),
    })
}

/// Replaces each item equal to `prior` in the array at the pointer with `value`, where it stands.
pub(super) fn replace_items(
    text: &str,
    pointer: &[String],
    prior: &Value,
    value: &Value,
    layout: &Layout,
) -> Option<String> {
    let place = locate(text, pointer)?;
    let written = layout.write(value, pointer.len() + 1)?;
    Some(
        matches_of(&place, prior)
            .into_iter()
            .rev()
            .fold(text.to_owned(), |edited, item| {
                splice(&edited, item, &written)
            }),
    )
}

/// The bytes that remove one child with the comma that separated it from the child beside it.
fn removal_of(container: &Node, item: &Range<usize>) -> Range<usize> {
    let children = container.children();
    let index = children
        .iter()
        .position(|child| child.start == item.start)
        .unwrap_or_default();
    if let Some(before) = index.checked_sub(1).and_then(|at| children.get(at)) {
        return before.end..item.end;
    }
    children
        .get(index + 1)
        .map_or_else(|| container.inside(), |after| item.start..after.start)
}

/// Removes each item equal to `prior` from the array at the pointer; the array stays.
pub(super) fn remove_items(text: &str, pointer: &[String], prior: &Value) -> Option<String> {
    let mut text = text.to_owned();
    loop {
        let place = locate(&text, pointer)?;
        let Some(item) = matches_of(&place, prior).into_iter().next() else {
            return Some(text);
        };
        text = splice(&text, removal_of(&place.container, &item), "");
    }
}
