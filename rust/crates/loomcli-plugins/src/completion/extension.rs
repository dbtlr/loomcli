//! Completion's plain-data extension descriptors, available through `completion-extension`.

use loomcli_core::{ArgumentTarget, Extension, Issue, OptionTarget};
use serde::{Deserialize, Serialize};

/// One value hint on an option. A closed set in its schema takes precedence.
///
/// The Commands hint requires the words of an argument.
///
/// ```compile_fail
/// use loomcli_plugins::completion::extension::{COMPLETION_INPUT, CompletionArgumentHint};
///
/// COMPLETION_INPUT.value(CompletionArgumentHint::Commands);
/// ```
///
/// A named completer takes a string and occupies the whole hint.
///
/// ```compile_fail
/// use loomcli_plugins::completion::extension::CompletionInputHint;
///
/// CompletionInputHint::Values(3);
/// ```
///
/// ```compile_fail
/// use loomcli_plugins::completion::extension::CompletionInputHint;
///
/// CompletionInputHint::Values { files: true, values: "task".into() };
/// ```
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum CompletionInputHint {
    /// Offer file and directory names.
    #[serde(with = "enabled")]
    Files,
    /// Offer directories and files with a listed, case-sensitive extension.
    Extensions(Vec<String>),
    /// Offer directory names.
    #[serde(with = "enabled")]
    Directories,
    /// Offer no words or file names for this value.
    #[serde(rename = "none", with = "enabled")]
    Nothing,
    /// Offer values from the completer registered under this name.
    Values(String),
}

impl CompletionInputHint {
    /// Builds an extension filter. The declaration checks for a nonempty list of extension names.
    #[must_use]
    pub fn extensions(names: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self::Extensions(names.into_iter().map(Into::into).collect())
    }
}

/// One value hint on an argument. A closed set in its schema takes precedence.
///
/// ```compile_fail
/// use loomcli_plugins::completion::extension::CompletionArgumentHint;
///
/// CompletionArgumentHint::Values(vec!["task".to_owned()]);
/// ```
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum CompletionArgumentHint {
    /// Offer file and directory names.
    #[serde(with = "enabled")]
    Files,
    /// Offer directories and files with a listed, case-sensitive extension.
    Extensions(Vec<String>),
    /// Offer directory names.
    #[serde(with = "enabled")]
    Directories,
    /// Offer no words or file names for this value.
    #[serde(rename = "none", with = "enabled")]
    Nothing,
    /// Offer the listed children reached from the root by the argument's earlier words.
    #[serde(with = "enabled")]
    Commands,
    /// Offer values from the completer registered under this name.
    Values(String),
}

impl CompletionArgumentHint {
    /// Builds an extension filter. The declaration checks for a nonempty list of extension names.
    #[must_use]
    pub fn extensions(names: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self::Extensions(names.into_iter().map(Into::into).collect())
    }
}

/// The value hint on an option.
pub const COMPLETION_INPUT: Extension<OptionTarget, CompletionInputHint> =
    Extension::new("@loomcli/plugins/completion/input").check(|hint| match hint {
        CompletionInputHint::Extensions(names) => check_extensions(names),
        CompletionInputHint::Values(name) => check_name(name),
        _ => Ok(()),
    });

/// The value hint on an argument.
pub const COMPLETION_ARGUMENT: Extension<ArgumentTarget, CompletionArgumentHint> =
    Extension::new("@loomcli/plugins/completion/argument").check(|hint| match hint {
        CompletionArgumentHint::Extensions(names) => check_extensions(names),
        CompletionArgumentHint::Values(name) => check_name(name),
        _ => Ok(()),
    });

fn check_name(name: &str) -> Result<(), Vec<Issue>> {
    if name.is_empty() {
        return Err(vec![Issue::new("Supply a nonempty completer name.")]);
    }
    Ok(())
}

fn check_extensions(names: &[String]) -> Result<(), Vec<Issue>> {
    if names.is_empty() {
        return Err(vec![Issue::new("Supply at least one file extension.")]);
    }
    for name in names {
        let mut bytes = name.bytes();
        if !bytes
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
            || !bytes.all(|byte| byte.is_ascii_alphanumeric() || b"._+-".contains(&byte))
        {
            return Err(vec![Issue::new(
                "Supply file extensions without a leading dot. Start each with an ASCII letter or digit and use only ASCII letters, digits, periods, underscores, plus signs, and hyphens.",
            )]);
        }
    }
    Ok(())
}

// Inspection publishes the same single-key object as the reference, including the `true` value
// for each unit variant.
mod enabled {
    use serde::{Deserialize, Deserializer, Serializer};

    pub(super) fn serialize<S: Serializer>(serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_bool(true)
    }

    pub(super) fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<(), D::Error> {
        if bool::deserialize(deserializer)? {
            Ok(())
        } else {
            Err(serde::de::Error::custom(
                crate::messages::EXPECTED_TRUE.text(),
            ))
        }
    }
}
