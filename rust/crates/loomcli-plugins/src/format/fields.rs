//! The formatter's field list validator and its transforms for values and rows.

use std::collections::HashSet;
use std::task::{Context, Waker};

use loomcli_core::{
    BoxFuture, CommandTarget, Error, Extension, InputError, InputIdentity, InputKind, InputProblem,
    InputSchema, InvokedBy, Issue, MiddlewareContext, NoOptions, Out, Phrase, ResultKindName,
    ResultTransform, ValidationContext, Validator, read_extension, with_schema_dialect,
};
use serde_json::{Map, Value};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

use super::messages;
use crate::own_spelling::OwnSpelling;

pub(super) const PROVIDED_VIEWS: Extension<CommandTarget, Vec<String>> =
    Extension::new("@loomcli/plugins/format/provided-views");

/// The warnings whose writes started and have to wait, for the middleware to finish.
pub(super) type WarningWrites = UnboundedReceiver<BoxFuture<'static, ()>>;

/// Reads one comma list without changing the literal spelling of each field.
pub(super) struct FieldList;

impl Validator for FieldList {
    type Output = String;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        if input.split(',').any(str::is_empty) {
            return Err(vec![Issue::new(messages::FIELDS_ISSUE)]);
        }
        Ok(input.to_owned())
    }

    fn input_schema(&self) -> InputSchema {
        Some(with_schema_dialect(Map::from_iter([(
            "type".to_owned(),
            Value::String("string".to_owned()),
        )])))
    }
}

/// Assigns the transform after the formatter selected the view. Only an appended view
/// accepts field selection, and a held fault takes precedence over the refusal. The transform
/// starts each warning's write and sends one that has to wait to `waiting`.
pub(super) fn select_fields(
    context: &MiddlewareContext<NoOptions>,
    waiting: UnboundedSender<BoxFuture<'static, ()>>,
) -> Result<(), Error> {
    let Some(result) = context
        .command
        .result
        .as_ref()
        .filter(|_| context.request.is_some())
    else {
        return Ok(());
    };
    let occurrences = context.own_options.option::<Vec<String>>("fields")?;
    if occurrences.is_empty() {
        return Ok(());
    }
    let mut seen = HashSet::new();
    let names = occurrences
        .iter()
        .flat_map(|list| list.split(','))
        .filter(|name| seen.insert(*name))
        .map(str::to_owned)
        .collect();
    let OwnSpelling { name, spelling, .. } = named_option(context, "fields");
    let appended = read_extension(&context.command, &PROVIDED_VIEWS)?.unwrap_or_default();
    if !context.view().is_some_and(|name| appended.contains(&name)) {
        let format = named_option(context, "format");
        let sentence = if format.cli || (context.invoked_by == InvokedBy::Name && format.installed)
        {
            messages::fields_need_encoding(&spelling, &format.spelling, &appended)
        } else {
            messages::fields_without_selector(&spelling, &appended)
        };
        return Err(refusal(&name, &spelling, sentence));
    }
    let mut fields = Fields {
        names,
        spelling,
        out: context.out.clone(),
        waiting,
        warned: false,
    };
    let transform = match result.kind {
        ResultKindName::Rows => {
            let mut first = true;
            ResultTransform::json(move |row| {
                if std::mem::take(&mut first)
                    && let Value::Object(object) = &row
                {
                    fields.judge(object.keys(), &ROW_JUDGMENT);
                }
                Ok(fields.keep(row))
            })
        }
        ResultKindName::Value => ResultTransform::json(move |value| Ok(fields.value(value))),
    };
    context.set_transform(transform);
    Ok(())
}

/// The public name of one of the formatter's own options and how this run's operator names it: by
/// its spelling on argv, and by that name in an invocation by name. An application can rename
/// either option.
fn named_option(context: &MiddlewareContext<NoOptions>, declared: &str) -> OwnSpelling {
    let mut option = OwnSpelling::of(context.own_option(declared), declared);
    if context.invoked_by == InvokedBy::Name {
        option.spelling.clone_from(&option.name);
    }
    option
}

/// The usage failure `--fields` raises before the action runs, with the sentence as the option's
/// one issue.
fn refusal(name: &str, spelling: &str, sentence: Phrase) -> Error {
    let issue = Issue::new(sentence.clone());
    InputError::new(
        sentence,
        vec![InputProblem::Invalid {
            input: InputIdentity::new(false, InputKind::Option, name),
            spelling: spelling.to_owned(),
            issues: vec![issue],
        }],
    )
    .into()
}

/// The warnings about the keys the named fields are judged against, for a value or a first row.
struct Judgment {
    none: fn(String, &[&str]) -> Phrase,
    unknown: fn(String, &[&str], &[&str]) -> Phrase,
}

const VALUE_JUDGMENT: Judgment = Judgment {
    none: messages::no_fields_held,
    unknown: messages::unknown_fields,
};

const ROW_JUDGMENT: Judgment = Judgment {
    none: messages::no_row_fields_held,
    unknown: messages::unknown_row_fields,
};

/// One run's selection. The action has already run when it sees a result, so a field the output
/// does not hold and a value that holds no fields are each a warning and never a failure.
struct Fields {
    names: Vec<String>,
    spelling: String,
    out: Out,
    waiting: UnboundedSender<BoxFuture<'static, ()>>,
    /// Whether a value that is not an object has been warned about.
    warned: bool,
}

impl Fields {
    /// Starts the warning's write at once, which takes its place in stderr's order ahead of what
    /// the action writes next. A transform cannot wait, so the middleware finishes a write that is
    /// still pending. A failed write is let go here, and the run reports the stream that refused it.
    fn warn(&self, sentence: Phrase) {
        let out = self.out.clone();
        let mut write: BoxFuture<'static, ()> = Box::pin(async move {
            let _ = out.warn(sentence).await;
        });
        let started = write.as_mut().poll(&mut Context::from_waker(Waker::noop()));
        if started.is_pending() {
            // The middleware receives until the rest of the chain settles.
            let _ = self.waiting.send(write);
        }
    }

    /// Warns when a named field is in none of `keys`, listing them.
    fn judge<'a>(&self, keys: impl Iterator<Item = &'a String>, judgment: &Judgment) {
        let mut seen = HashSet::new();
        let available: Vec<&str> = keys
            .map(String::as_str)
            .filter(|key| seen.insert(*key))
            .collect();
        let unknown: Vec<&str> = self
            .names
            .iter()
            .map(String::as_str)
            .filter(|name| !seen.contains(name))
            .collect();
        if unknown.is_empty() {
            return;
        }
        self.warn(if available.is_empty() {
            (judgment.none)(self.spelling.clone(), &unknown)
        } else {
            (judgment.unknown)(self.spelling.clone(), &unknown, &available)
        });
    }

    /// The named fields of an object, in the order named, and any other value as it is, with one
    /// warning for the first such value a run meets.
    fn keep(&mut self, value: Value) -> Value {
        let kind = match value {
            Value::Object(mut object) => {
                return Value::Object(
                    self.names
                        .iter()
                        .filter_map(|key| object.swap_remove(key).map(|value| (key.clone(), value)))
                        .collect(),
                );
            }
            Value::Array(_) => "an array",
            Value::Bool(_) => "a Boolean",
            Value::Null => "null",
            Value::Number(_) => "a number",
            Value::String(_) => "a string",
        };
        if !std::mem::replace(&mut self.warned, true) {
            self.warn(messages::fields_need_objects(&self.spelling, kind));
        }
        value
    }

    /// An object is judged by its own keys, and an array by the keys any element holds. An array
    /// that holds no object, an empty one included, has no keys to judge.
    fn value(&mut self, value: Value) -> Value {
        let elements = match &value {
            Value::Array(elements) => elements.as_slice(),
            other => std::slice::from_ref(other),
        };
        let mut objects = elements.iter().filter_map(Value::as_object).peekable();
        if objects.peek().is_some() {
            self.judge(objects.flat_map(Map::keys), &VALUE_JUDGMENT);
        }
        match value {
            Value::Array(elements) => {
                Value::Array(elements.into_iter().map(|each| self.keep(each)).collect())
            }
            other => self.keep(other),
        }
    }
}
