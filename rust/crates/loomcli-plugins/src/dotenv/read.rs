//! The layered files: which ones a mode names, how each reads, and how their values combine.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::Path;

use loomcli_core::{
    EnvironmentAdditions, EnvironmentContext, Error, FatalError, LogFields, Phrase,
};

use super::Names;
use super::expand::expand_value;
use super::messages;
use super::parse::{DotenvAssignment, parse_dotenv};
pub(super) enum Skip<'a> {
    Except,
    NotOnly,
    Set,
    Specific(&'a str),
}

fn imported_variables(count: usize, file: &str) -> (Phrase, LogFields) {
    let template = if count == 1 {
        messages::IMPORTED_ONE
    } else {
        messages::IMPORTED_MANY
    };
    (
        template,
        LogFields::new().field("count", count).field("file", file),
    )
}

fn skipped_assignment(name: &str, file: &str, reason: Skip<'_>) -> (Phrase, LogFields) {
    let fields = LogFields::new().field("file", file).field("name", name);
    match reason {
        Skip::Except => (messages::SKIPPED_EXCEPT, fields),
        Skip::NotOnly => (messages::SKIPPED_NOT_ONLY, fields),
        Skip::Set => (messages::SKIPPED_SET, fields),
        Skip::Specific(file) => (messages::SKIPPED_SPECIFIC, fields.field("specific", file)),
    }
}

/// The environment variable that names the mode. The reference reads `NODE_ENV`, and an operator
/// moving between the two ports expects the same variable.
const MODE_VARIABLE: &str = "NODE_ENV";

/// The mode the test runner sets, under which `.env.local` is not read.
const TEST_MODE: &str = "test";

/// The files the plugin reads for a mode, from the most to the least specific, which is the order
/// Bun and Next.js load them in. A file the list names twice is kept at its more specific place.
pub(super) fn dotenv_files(mode: Option<&str>) -> Vec<String> {
    let mode = mode.filter(|mode| !mode.is_empty());
    let mut files = Vec::new();
    if let Some(mode) = mode {
        files.push(format!(".env.{mode}.local"));
    }
    if mode != Some(TEST_MODE) {
        files.push(".env.local".to_owned());
    }
    if let Some(mode) = mode {
        files.push(format!(".env.{mode}"));
    }
    files.push(".env".to_owned());
    let mut kept: Vec<String> = Vec::with_capacity(files.len());
    for file in files {
        if !kept.contains(&file) {
            kept.push(file);
        }
    }
    kept
}

/// What a read of one file gave: its text, nothing for a missing file or a directory, or the
/// warning for a file that could not be read.
enum FileText {
    Text(String),
    Absent,
    Unreadable,
}

fn file_text(path: &Path) -> FileText {
    match std::fs::read(path) {
        Ok(bytes) => FileText::Text(String::from_utf8_lossy(&bytes).into_owned()),
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::NotFound | ErrorKind::NotADirectory | ErrorKind::IsADirectory
            ) || path.is_dir() =>
        {
            FileText::Absent
        }
        Err(_) => FileText::Unreadable,
    }
}

/// A name's value, and the reference in it to a variable outside UTF-8, when it holds one: the text
/// then has replacement characters, which can name another file.
#[derive(Clone)]
struct Value {
    text: String,
    outside: Option<Outside>,
}

/// A variable whose value is outside UTF-8, and the file whose line refers to it.
#[derive(Clone)]
struct Outside {
    variable: String,
    file: String,
}

/// One file's assignments with their references read, in order. A reference reads the hook's
/// environment first, then the names more specific files gave, then the file's own earlier lines.
fn expand_file(
    assignments: &[DotenvAssignment],
    outer: &dyn Fn(&str) -> Option<Value>,
) -> Vec<(String, Value)> {
    let mut own: BTreeMap<String, Value> = BTreeMap::new();
    let mut order = Vec::new();
    for assignment in assignments {
        let outside = RefCell::new(None);
        let text = expand_value(&assignment.value, assignment.quote, &|name| {
            let read = outer(name).or_else(|| own.get(name).cloned())?;
            if read.outside.is_some() {
                outside.replace(read.outside);
            }
            Some(read.text)
        });
        let value = Value {
            text,
            outside: outside.into_inner(),
        };
        if own.insert(assignment.name.clone(), value).is_none() {
            order.push(assignment.name.as_str());
        }
    }
    order
        .into_iter()
        .filter_map(|name| own.remove_entry(name))
        .collect()
}

/// One layer's values and the warnings its file earns, in order.
fn read_layer(
    path: &Path,
    file: &str,
    imports: &dyn Fn(&str) -> bool,
    outer: &dyn Fn(&str) -> Option<Value>,
) -> (Vec<(String, Value)>, Vec<loomcli_core::Phrase>) {
    let text = match file_text(path) {
        FileText::Text(text) => text,
        FileText::Absent => return (Vec::new(), Vec::new()),
        FileText::Unreadable => {
            return (Vec::new(), vec![messages::file_unreadable(file)]);
        }
    };
    let parsed = parse_dotenv(&text, imports);
    let warnings = parsed
        .malformed
        .iter()
        .map(|malformed| messages::line_malformed(&malformed.name, malformed.line, file))
        .collect();
    (expand_file(&parsed.assignments, outer), warnings)
}

/// Reads the layered files from the most specific, as Bun loads them, so a name keeps the first
/// value read and a later file only fills names still unset. That order decides what a reference
/// reads. A name the plugin would import with a reference to a variable outside UTF-8 fails the run,
/// because an addition is text. Such a reference in a value no import reads fails nothing.
pub(super) async fn read_dotenv(
    context: EnvironmentContext,
    names: &Names,
) -> Result<EnvironmentAdditions, Error> {
    let mut known: BTreeMap<String, (Value, &str)> = BTreeMap::new();
    let imports = |name: &str| names.exclusion(name).is_none();
    let files = dotenv_files(context.env.get(MODE_VARIABLE).map(String::as_str));
    for file in &files {
        let (layer, warnings) = {
            let outer = |name: &str| {
                let Some(text) = context.env.get(name) else {
                    return known.get(name).map(|(value, _)| value.clone());
                };
                let is_text = context
                    .env_os(name)
                    .is_none_or(|value| value.to_str().is_some());
                Some(Value {
                    text: text.clone(),
                    outside: (!is_text).then(|| Outside {
                        variable: name.to_owned(),
                        file: file.clone(),
                    }),
                })
            };
            read_layer(&context.cwd.join(file), file, &imports, &outer)
        };
        for warning in warnings {
            context.warn(&warning).await?;
        }
        let mut skipped = Vec::new();
        let mut imported = 0;
        for (name, value) in layer {
            let reason = names
                .exclusion(&name)
                .or_else(|| context.env.get(&name).map(|_| Skip::Set))
                .or_else(|| {
                    known
                        .get(&name)
                        .map(|&(_, specific)| Skip::Specific(specific))
                });
            if let Some(reason) = reason {
                skipped.push(skipped_assignment(&name, file, reason));
            } else if let Some(Outside { variable, file }) = &value.outside {
                return Err(FatalError::new(messages::reference_not_utf8(variable, file)).into());
            } else {
                imported += 1;
            }
            // Expansion reads names from earlier files even when the import list excludes them.
            known.entry(name).or_insert((value, file));
        }
        if imported > 0 {
            let (template, fields) = imported_variables(imported, file);
            context.log.debug(template, fields);
        }
        for (template, fields) in skipped {
            context.log.trace(template, fields);
        }
    }
    Ok(known
        .into_iter()
        .filter(|(name, _)| imports(name))
        .map(|(name, (value, _))| (name, value.text))
        .collect())
}
