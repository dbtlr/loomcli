//! The sentences of the configuration plugin.

use super::reading::{Clause, Position, ReaderFormat};
use loomcli_core::{ContextualStyle, escape_control_characters, nowrap};
use std::borrow::Cow;

#[loomcli_core::messages(module = "config")]
mod sentences {
    /// A value a sentence repeats, escaped as a failure message quotes text.
    fn shown(text: &str) -> String {
        escape_control_characters(text)
    }

    fn clause_text(clause: Clause) -> &'static str {
        match clause {
            Clause::DoesNotExist => "does not exist",
            Clause::CouldNotBeRead => "could not be read",
            Clause::InvalidJson => "is not valid JSON",
            Clause::NotJsonObject => "does not hold a JSON object",
            Clause::InvalidToml => "is not valid TOML",
            Clause::InvalidYaml => "is not valid YAML",
            Clause::NotYamlMapping => "does not hold a YAML mapping",
            Clause::Unread(ReaderFormat::Toml) => "is TOML, which this application does not read",
            Clause::Unread(ReaderFormat::Yaml) => "is YAML, which this application does not read",
        }
    }

    fn unread_step(formats: &[&str]) -> String {
        format!(
            "Supply a {} file.",
            formats
                .iter()
                .map(|format| shown(format))
                .collect::<Vec<_>>()
                .join(" or ")
        )
    }

    /// What the operator does about the file `--config` named.
    fn named_step(clause: Clause, formats: &[&str]) -> Cow<'static, str> {
        match clause {
            Clause::DoesNotExist => "Supply the path of an existing file.",
            Clause::CouldNotBeRead => "Supply a file this process can read.",
            Clause::NotJsonObject => "Write its settings as one JSON object.",
            Clause::NotYamlMapping => "Write its settings as one YAML mapping.",
            Clause::InvalidJson | Clause::InvalidToml | Clause::InvalidYaml => {
                "Correct its syntax, or supply another file."
            }
            Clause::Unread(_) => return Cow::Owned(unread_step(formats)),
        }
        .into()
    }

    /// What the operator does about a discovered file, or `None` for a clause a discovered file is
    /// silent about.
    fn discovered_step(clause: Clause, formats: &[&str]) -> Option<Cow<'static, str>> {
        let step = match clause {
            Clause::DoesNotExist => return None,
            Clause::CouldNotBeRead => "Make it readable, or remove it.",
            Clause::NotJsonObject => "Write its settings as one JSON object, or remove it.",
            Clause::NotYamlMapping => "Write its settings as one YAML mapping, or remove it.",
            Clause::InvalidJson | Clause::InvalidToml | Clause::InvalidYaml => {
                "Correct its syntax, or remove it."
            }
            Clause::Unread(_) => return Some(Cow::Owned(unread_step(formats))),
        };
        Some(Cow::Borrowed(step))
    }

    /// Where a file stops parsing, or nothing when the parser named no place.
    fn where_at(at: Option<Position>) -> String {
        at.map_or_else(String::new, |at| {
            format!(" at line {}, column {}", at.line, at.column)
        })
    }

    /// A file escaped, marked up for the terminal, and kept whole when a lane wraps.
    fn warned(file: &str, style: &ContextualStyle) -> String {
        nowrap(&style.escape(&shown(file)))
    }

    /// The files a warning lists, in order.
    fn warned_files(files: &[&str], style: &ContextualStyle) -> String {
        files
            .iter()
            .map(|file| warned(file, style))
            .collect::<Vec<_>>()
            .join(", ")
    }

    /// Why the file `--config` named cannot be used.
    pub(super) fn named_file_issue(
        file: &str,
        clause: Clause,
        at: Option<Position>,
        formats: &[&str],
    ) -> String {
        format!(
            "File \"{}\" {}{}. {}",
            shown(file),
            clause_text(clause),
            where_at(at),
            named_step(clause, formats)
        )
    }

    /// The failure of the file `--config` named, on the option that named it.
    pub(super) fn named_file_failure(spelling: &str, issue: &str) -> String {
        format!("Option \"{}\": {issue}", shown(spelling))
    }

    /// `--config` beside `--no-config`.
    pub(super) fn exclusive_file_options(spellings: &[String]) -> String {
        let quoted: Vec<String> = spellings
            .iter()
            .map(|spelling| format!("\"{}\"", shown(spelling)))
            .collect();
        format!(
            "Options {} cannot be used together. Supply only one of them.",
            quoted.join(" and ")
        )
    }

    /// The warning of files that match the pattern after the one found.
    pub(super) fn skipped_candidates(
        skipped: &[&str],
        found: &str,
        style: &ContextualStyle,
    ) -> String {
        format!(
            "Skipped {}: {} matches the same pattern first. Keep one of the files, and remove the others.",
            warned_files(skipped, style),
            warned(found, style)
        )
    }

    /// The warning of a discovered file that cannot be used, for a clause that has a step.
    pub(super) fn skipped_unusable(
        file: &str,
        clause: Clause,
        at: Option<Position>,
        formats: &[&str],
        style: &ContextualStyle,
    ) -> String {
        let step = discovered_step(clause, formats).unwrap_or_default();
        format!(
            "Skipped {}: the file {}{}, so this run reads no configuration. {step}",
            warned(file, style),
            clause_text(clause),
            where_at(at)
        )
    }

    /// A discovered file that strict configuration cannot use.
    pub(super) fn strict_broken_file(
        file: &str,
        clause: Clause,
        at: Option<Position>,
        formats: &[&str],
    ) -> String {
        let step = discovered_step(clause, formats).unwrap_or_default();
        format!(
            "Configuration file {} {}{}. {step}",
            shown(file),
            clause_text(clause),
            where_at(at)
        )
    }

    /// A strict schema issue, at its original path or on the whole file.
    pub(super) fn rejected_value(path: Option<&str>, file: &str, message: &str) -> String {
        let file = shown(file);
        let message = shown(message);
        let stop = if message.ends_with(['.', '!', '?']) {
            ""
        } else {
            "."
        };
        match path {
            Some(path) => format!(
                "Configuration value {} in {file}: {message}{stop} Correct the value, or remove it.",
                shown(path)
            ),
            None => {
                format!(
                    "Configuration file {file}: {message}{stop} Correct the file, or remove it."
                )
            }
        }
    }

    pub(super) fn strict_unknown_key(path: &str, file: &str) -> String {
        format!(
            "Unknown key {} in {}. Check its spelling, or remove it.",
            shown(path),
            shown(file)
        )
    }

    pub(super) fn strict_option_issue(
        spelling: &str,
        label: &str,
        path: Option<&str>,
        issue: &str,
    ) -> String {
        let at = path.map_or_else(String::new, |path| format!(" at {}", shown(path)));
        format!(
            "Option \"{}\" (from {}){at}: {}",
            shown(spelling),
            shown(label),
            shown(issue)
        )
    }

    /// The notice that no file was found.
    pub(super) fn no_file_notice(file: &str, app: &str, style: &ContextualStyle) -> String {
        format!(
            "Found no configuration file. Create {} to configure {}.",
            warned(file, style),
            shown(app)
        )
    }

    pub(super) const NO_FILE_FOUND: &str = "Found no configuration file.";

    pub(super) const READ_FROM: &str = "Read configuration from {file}.";
    pub(super) const LOOKED_FOR: &str = "Looked for {file}: not found.";
    pub(super) const IGNORED_EVERY_KEY: &str = "Ignored every key: {issue}";
    pub(super) const IGNORED_EVERY_KEY_IN: &str = "Ignored every key in {file}: {issue}";
    pub(super) const IGNORED_KEY: &str = "Ignored {key}: {issue}";
    pub(super) const IGNORED_KEY_IN: &str = "Ignored {key} in {file}: {issue}";
    pub(super) const IGNORED_OPTION: &str = r#"Ignored option "{option}" from {label}: {issue}"#;
    pub(super) const IGNORED_OPTION_AT: &str =
        r#"Ignored option "{option}" at {position} from {label}: {issue}"#;

    pub(super) const BOOLEAN_ISSUE: &str = "Use true or false.";

    pub(super) const UNKNOWN_KEY_ISSUE: &str = "Unknown key. Check its spelling, or remove it.";

    pub(super) const COUNT_ISSUE: &str = "Use a whole number of 0 or more.";

    pub(super) const STRING_OR_NUMBER_ISSUE: &str = "Use a string or a number.";

    pub(super) const STRING_LIST_ISSUE: &str = "Use an array of strings or numbers.";

    pub(super) fn arity_issue(arity: usize, multiple: bool) -> String {
        if multiple {
            format!("Use an array of arrays, each of {arity} strings or numbers.")
        } else {
            format!("Use an array of {arity} strings or numbers.")
        }
    }
}
