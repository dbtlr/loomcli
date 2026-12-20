//! The list of names every Command reads, and the failures reading or searching it raises.

use loomcli_core::{
    Content, ContentKind, ContentOpt, EX_DATAERR, Error, Failure, FatalError, Inputs, Log,
    LogFields, Opt, Translation, escape, escape_control_characters, translate,
};
use serde::Serialize;
use serde_json::Value;

/// One name in the list and its place in it, counted from 1.
#[derive(Clone, Debug, Serialize)]
pub struct Name {
    /// The name.
    pub name: String,
    /// Its place in the list, counted from 1.
    pub position: usize,
}

/// Every Command that reads the list declares this one source.
pub fn names_input() -> ContentOpt {
    Opt::content()
        .description("The names to read, as a JSON array. Omit it to read piped text.")
        .short('f')
        .stdin()
}

/// What a Command that reads the list and nothing else declares: the root, `stats length max`,
/// `dump` and `entries`.
#[derive(Inputs)]
pub struct NamesInputs {
    /// The list, from the shared source.
    #[option(builder = names_input())]
    pub file: Content,
}

/// Text that is not JSON. The data was read and its syntax is wrong, so it exits with `EX_DATAERR`.
#[derive(Debug, Failure)]
#[failure(code = "invalid-json", exit_code = EX_DATAERR)]
pub struct InvalidJsonError {
    #[failure(base)]
    base: FatalError,
}

impl InvalidJsonError {
    /// The failure, keeping the parse error as its cause.
    #[must_use]
    pub fn new(cause: Error) -> Self {
        Self {
            base: FatalError::with_cause(
                "The names are not valid JSON. Correct the syntax, or supply another file.",
                cause,
            ),
        }
    }
}

/// `serde_json` returns a parse error, and no action handles it, so the translator words it.
#[must_use]
pub fn invalid_json() -> Translation {
    translate(|_: &serde_json::Error, cause| Some(InvalidJsonError::new(cause)))
}

/// A name the list does not hold. The operator's value enters marked text, so it is escaped here.
#[derive(Debug, Failure)]
#[failure(code = "name-not-found", exit_code = EX_DATAERR)]
pub struct NameNotFoundError {
    #[failure(base)]
    base: FatalError,
}

impl NameNotFoundError {
    /// The failure for `name`, quoted with its control characters and style delimiters escaped.
    #[must_use]
    pub fn new(name: &str) -> Self {
        Self {
            base: FatalError::new(format!(
                "Name not found: \"{}\". Run outcomes to list the names.",
                escape(&escape_control_characters(name))
            )),
        }
    }
}

/// Names the source at `-v`, counts the names at `-vv`, and returns the list in order.
pub async fn read_names(file: &Content, log: &Log) -> Result<Vec<Name>, Error> {
    if matches!(file.kind, ContentKind::Stdin) {
        log.debug("Reading stdin.", ());
    } else {
        log.debug(
            "Reading {file}.",
            LogFields::new().field("file", &file.name),
        );
    }
    let parsed: Value = serde_json::from_str(&file.text().await?)?;
    let names: Option<Vec<String>> = match parsed {
        Value::Array(items) => items
            .into_iter()
            .map(|item| match item {
                Value::String(name) => Some(name),
                _ => None,
            })
            .collect(),
        _ => None,
    };
    let Some(names) = names else {
        return Err(FatalError::new(
            "Expected a JSON array of names. Supply a file that holds one, or pipe one to stdin.",
        )
        .into());
    };
    log.trace(
        "Read {count} names.",
        LogFields::new().field("count", names.len()),
    );
    Ok(names
        .into_iter()
        .enumerate()
        .map(|(index, name)| Name {
            name,
            position: index + 1,
        })
        .collect())
}
