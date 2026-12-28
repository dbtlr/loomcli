//! The skills a child acts on: the ones the operator named, or the ones the child takes when no name
//! is given. Only the skills folder knows its skills' names, so a choice is judged once it is read.

use std::collections::BTreeSet;
use std::path::Path;

use loomcli_core::{InputError, InputIdentity, InputKind, InputProblem, Issue, MessageText};

use super::messages;

/// The skills one child acts on.
pub(super) struct Choice {
    /// The names the operator gave, each once, in the order given.
    pub(super) named: Vec<String>,
    /// The skills a child that was given no name leaves alone.
    left_out: BTreeSet<String>,
}

impl Choice {
    /// The operator's names, or every skill when there are none.
    pub(super) fn of(names: &[String]) -> Self {
        Self::without(names, &BTreeSet::new())
    }

    /// The operator's names, or every skill but the ones `left_out` when there are none.
    pub(super) fn without(names: &[String], left_out: &BTreeSet<String>) -> Self {
        let mut seen = BTreeSet::new();
        Self {
            named: names
                .iter()
                .filter(|name| seen.insert(name.as_str()))
                .cloned()
                .collect(),
            left_out: left_out.clone(),
        }
    }

    /// Whether the operator gave no name.
    pub(super) fn is_plain(&self) -> bool {
        self.named.is_empty()
    }

    /// Whether the child acts on the skill of this name.
    pub(super) fn acts(&self, name: &str) -> bool {
        if self.is_plain() {
            !self.left_out.contains(name)
        } else {
            self.named.iter().any(|named| named == name)
        }
    }

    /// Fails the run for each name the operator gave that the application does not declare.
    pub(super) fn judge(&self, application: &str, declared: &[String]) -> Result<(), InputError> {
        let unknown: Vec<&String> = self
            .named
            .iter()
            .filter(|name| !declared.contains(name))
            .collect();
        if unknown.is_empty() {
            return Ok(());
        }
        let lines = unknown.iter().map(|name| {
            MessageText::from(messages::unknown_skill(
                application,
                name.as_str(),
                declared,
            ))
        });
        let issues = unknown.iter().map(|name| {
            Issue::new(messages::unknown_skill_issue(
                application,
                name.as_str(),
                declared,
            ))
        });
        Err(InputError::new(
            MessageText::lines(lines),
            vec![InputProblem::Invalid {
                input: InputIdentity::new(false, InputKind::Argument, "skill"),
                spelling: "skill".to_owned(),
                issues: issues.collect(),
            }],
        ))
    }
}

/// The name of the skill a recorded folder holds, wherever agents read skills from then.
pub(super) fn skill_of(folder: &Path) -> String {
    folder
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}
