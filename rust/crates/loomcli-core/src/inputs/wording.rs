//! Input subjects and wording shared by operator messages and Developer Diagnostics.

use crate::failures::wording::quoted;
use crate::support::escape_control_characters;

use crate::commands::declaration::OptionInput;

use super::table::offered_spellings;
use super::{InputKind, OptionDecl};

/// The input a sentence names, by its reported spelling and the source that filled its value.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct InputSubject {
    /// Whether the sentence names an argument or an option.
    pub kind: InputKind,
    /// The raw spelling that reaches the operator.
    pub spelling: String,
    /// The source's label, when there is one.
    pub origin: Option<String>,
}

impl InputSubject {
    pub(crate) fn new(kind: InputKind, spelling: &str, origin: Option<&str>) -> Self {
        Self {
            kind,
            spelling: spelling.to_owned(),
            origin: origin.map(str::to_owned),
        }
    }
}

/// What a missing option's sentence asks the operator to supply.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub enum OptionFix {
    /// Sources the host can use when the option accepts no command-line input.
    #[non_exhaustive]
    Host {
        /// The first environment variable in declaration order, if any.
        variable: Option<String>,
        /// Whether the installed configuration source can supply it.
        configuration: bool,
    },
    /// The available spellings of an option that needs no value.
    Spellings(Vec<String>),
    /// A value, a collected value, or a group of words from one occurrence.
    #[non_exhaustive]
    Value {
        /// Whether the option collects several values.
        collected: bool,
        /// The words in one occurrence when the option takes a fixed arity.
        arity: Option<usize>,
    },
}

impl OptionFix {
    /// What supplies `option` when it is missing: a host's source without CLI input, one of its
    /// spellings when it takes no value, or else a value. A call by name types no spelling.
    pub(super) fn of(option: &OptionInput, binding: Option<&str>, named: bool) -> Self {
        let facts = option.decl.facts();
        if facts.no_cli {
            return Self::Host {
                variable: facts.env.first().cloned(),
                configuration: option.bound_to(binding),
            };
        }
        if !named && matches!(option.decl, OptionDecl::Boolean(_) | OptionDecl::Count(_)) {
            return Self::Spellings(offered_spellings(&option.name, &option.decl));
        }
        Self::Value {
            collected: option.decl.multiple(),
            arity: option.decl.arity(),
        }
    }
}

/// The reported spellings and optional source labels of the options in a group sentence.
pub type GroupMembers = Vec<(String, Option<String>)>;

pub(super) fn input_subject(subject: &InputSubject) -> String {
    match subject.kind {
        InputKind::Argument => format!("Argument {}", quoted(&subject.spelling)),
        _ => format!(
            "Option {}{}",
            quoted(&subject.spelling),
            origin_clause(subject.origin.as_deref())
        ),
    }
}

pub(super) fn issue_sentence(subject: &str, path: Option<&str>, issue: &str) -> String {
    let subject = escape_control_characters(subject);
    format!("{subject}{}: {issue}", position(path))
}

pub(super) fn origin_clause(label: Option<&str>) -> String {
    label.map_or_else(String::new, |label| {
        format!(" (from {})", escape_control_characters(label))
    })
}

fn position(path: Option<&str>) -> String {
    path.map_or_else(String::new, |path| {
        format!(" at {}", escape_control_characters(path))
    })
}
