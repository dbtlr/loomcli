//! The operator sentences of validation, missing inputs, option groups, and content inputs. Every
//! name, spelling, and path a sentence repeats passes through the control-character escape.

use super::{
    GroupMembers, InputSubject, OptionFix,
    wording::{input_subject, issue_sentence, origin_clause},
};
use crate::failures::wording::quoted;
use crate::inspection::OptionGroupKind;
use crate::style::escape_control_characters;

#[loomcli_core::messages(module = "inputs")]
mod sentences {
    pub(crate) const UTF8_TEXT: &str = "Supply valid UTF-8 text.";

    pub(super) fn invalid_alias(name: &str, alias: &str) -> String {
        format!(
            "Option {} declares an alias named {}.",
            quoted(name),
            quoted(alias)
        )
    }

    pub(super) fn aliases_beside_short_only(setter: &str) -> String {
        format!(
            "declares {} beside short_only, which removes every long spelling",
            escape_control_characters(setter)
        )
    }

    /// One issue under its input's subject. A path segment may hold text the operator typed.
    pub(crate) fn issue_line(subject: &InputSubject, path: Option<&str>, issue: &str) -> String {
        issue_sentence(&input_subject(subject), path, issue)
    }

    pub(crate) fn stdin_issue(issue: &str) -> String {
        format!("Stdin: {issue}")
    }

    pub(crate) const IGNORED_FILL: &str = r#"Ignored option "{option}" from {label}: {issue}"#;
    pub(crate) const IGNORED_FILL_AT: &str =
        r#"Ignored option "{option}" at {position} from {label}: {issue}"#;

    /// How a missing value reads: one value, or at least one for a collected input.
    fn amount(collected: bool) -> &'static str {
        if collected {
            "at least one value"
        } else {
            "a value"
        }
    }

    fn when_not_interactive(conditional: bool) -> &'static str {
        if conditional {
            " when input is not interactive"
        } else {
            ""
        }
    }

    fn option_fix(fix: &OptionFix) -> String {
        match fix {
            OptionFix::Host {
                variable,
                configuration,
            } => match (variable, configuration) {
                (Some(variable), true) => format!(
                    "Set {} in the environment or set the option in the configuration.",
                    quoted(variable)
                ),
                (Some(variable), false) => format!("Set {} in the environment.", quoted(variable)),
                (None, true) => "Set it in the configuration.".to_owned(),
                (None, false) => "Supply it through the application.".to_owned(),
            },
            OptionFix::Spellings(spellings) => {
                let names: Vec<String> = spellings.iter().map(|name| quoted(name)).collect();
                format!("Supply {}.", escape_control_characters(&names.join(" or ")))
            }
            OptionFix::Value {
                collected: true,
                arity: Some(arity),
            } => collected_arity(*arity),
            OptionFix::Value {
                collected: false,
                arity: Some(arity),
            } => fixed_arity(*arity),
            OptionFix::Value {
                collected: true,
                arity: None,
            } => "Supply at least one value.".to_owned(),
            OptionFix::Value {
                collected: false,
                arity: None,
            } => "Supply a value.".to_owned(),
        }
    }

    fn collected_arity(arity: usize) -> String {
        format!("Supply at least one set of {arity} values.")
    }

    fn fixed_arity(arity: usize) -> String {
        format!("Supply {arity} values.")
    }

    /// The sentence of a required option left out.
    pub(crate) fn required_option(
        subject: &InputSubject,
        conditional: bool,
        fix: &OptionFix,
    ) -> String {
        format!(
            "{} is required{}. {}",
            input_subject(subject),
            when_not_interactive(conditional && !matches!(fix, OptionFix::Host { .. })),
            option_fix(fix)
        )
    }

    pub(crate) fn required_argument(name: &str, collected: bool, conditional: bool) -> String {
        format!(
            "Argument {} requires {}{}. Supply a value for {}.",
            quoted(name),
            amount(collected),
            when_not_interactive(conditional),
            quoted(name)
        )
    }

    pub(crate) const SILENT_REJECTION: &str =
        "The validator rejected this value without an explanation. Supply a different value.";

    pub(crate) const ENVIRONMENT_COUNT: &str = "Use a whole number of 0 or more.";

    pub(crate) const ENVIRONMENT_BOOLEAN: &str =
        "Use true, false, yes, no, y, n, on, off, 1, or 0.";

    pub(crate) const UNREADABLE_FILE: &str = "Expected a readable file that exists.";

    pub(crate) const FILE_PATHS_ONLY: &str =
        "This input accepts file paths only. Use ./- for a file named -.";

    pub(crate) const PIPED_STDIN: &str = "Expected piped or redirected stdin.";

    fn sources(count: usize) -> &'static str {
        if count == 1 { "source" } else { "sources" }
    }

    pub(crate) fn too_few_sources(minimum: usize) -> String {
        format!("Expected at least {minimum} readable {}.", sources(minimum))
    }

    pub(crate) fn too_many_sources(maximum: usize) -> String {
        format!("Expected at most {maximum} readable {}.", sources(maximum))
    }

    /// A group member as a sentence names it: its quoted spelling, and the source that filled it.
    fn group_member(spelling: &str, label: Option<&str>) -> String {
        format!("{}{}", quoted(spelling), origin_clause(label))
    }

    fn joined_names(names: &[String]) -> String {
        match names {
            [only] => escape_control_characters(only),
            [first, second] => format!(
                "{} and {}",
                escape_control_characters(first),
                escape_control_characters(second)
            ),
            [rest @ .., last] => format!(
                "{}, and {}",
                escape_control_characters(&rest.join(", ")),
                escape_control_characters(last)
            ),
            [] => String::new(),
        }
    }

    fn listed(members: &GroupMembers) -> String {
        let names: Vec<String> = members
            .iter()
            .map(|(spelling, label)| group_member(spelling, label.as_deref()))
            .collect();
        joined_names(&names)
    }

    fn quoted_names(names: &[String]) -> String {
        joined_names(&names.iter().map(|name| quoted(name)).collect::<Vec<_>>())
    }

    /// Each member is its spelling and, when a source filled it, that source's label.
    /// For a requirement the first member is the trigger, followed by only the options still needed.
    pub(crate) fn group_sentence(kind: OptionGroupKind, members: &GroupMembers) -> String {
        match kind {
            OptionGroupKind::Exclusive => {
                format!(
                    "Options {} cannot be used together. Supply only one of them.",
                    listed(members)
                )
            }
            OptionGroupKind::OneRequired => {
                format!(
                    "One of options {} is required. Supply at least one of them.",
                    listed(members)
                )
            }
            OptionGroupKind::RequiredTogether => {
                format!(
                    "Options {} must be supplied together. Supply all of them, or none.",
                    listed(members)
                )
            }
            OptionGroupKind::Requires => requirement_sentence(members, &[], &[]),
        }
    }

    /// Names the caller's own choices alone, because the caller cannot supply the rest.
    fn host_choice(caller: &[String]) -> String {
        match caller {
            [] => "Have the host supply at least one of them.".to_owned(),
            [only] => format!("Supply {}.", quoted(only)),
            several => format!("Supply at least one of {}.", quoted_names(several)),
        }
    }

    pub(super) fn host_group_sentence(
        kind: OptionGroupKind,
        members: &GroupMembers,
        caller: &[String],
        host: &[String],
    ) -> String {
        match kind {
            OptionGroupKind::OneRequired => format!(
                "One of options {} is required. {}",
                listed(members),
                host_choice(caller)
            ),
            OptionGroupKind::RequiredTogether if caller.is_empty() => format!(
                "Options {} must be supplied together. Have the host supply {}, or omit the whole group.",
                listed(members),
                quoted_names(host)
            ),
            OptionGroupKind::RequiredTogether => format!(
                "Options {} must be supplied together. Supply {} and have the host supply {}, or omit the whole group.",
                listed(members),
                quoted_names(caller),
                quoted_names(host)
            ),
            OptionGroupKind::Requires => requirement_sentence(members, caller, host),
            OptionGroupKind::Exclusive => group_sentence(kind, members),
        }
    }

    fn requirement_sentence(members: &GroupMembers, caller: &[String], host: &[String]) -> String {
        let Some(((spelling, label), needed)) = members.split_first() else {
            return String::new();
        };
        let trigger = group_member(spelling, label.as_deref());
        let remove = quoted(spelling);
        let names: Vec<String> = needed.iter().map(|(name, _)| quoted(name)).collect();
        let lacking = joined_names(&names);
        let singular = names.len() == 1;
        let noun = if singular { "option" } else { "options" };
        if !host.is_empty() {
            let source = quoted_names(host);
            return if caller.is_empty() {
                format!(
                    "Option {trigger} requires {noun} {lacking}. Remove {remove}, or have the host supply {source}."
                )
            } else {
                format!(
                    "Option {trigger} requires {noun} {lacking}. Supply {} and have the host supply {source}, or remove {remove}.",
                    quoted_names(caller)
                )
            };
        }
        let pronoun = if singular { "it" } else { "them" };
        format!(
            "Option {trigger} requires {noun} {lacking}. Supply {pronoun} as well, or remove {remove}."
        )
    }

    pub(super) fn group_host_environment(name: &str, variable: &str) -> String {
        format!(
            "The host can supply {} through the {} environment variable.",
            quoted(name),
            quoted(variable)
        )
    }

    pub(super) fn group_host_configuration(name: &str) -> String {
        format!(
            "The host can supply {} through the configuration.",
            quoted(name)
        )
    }

    pub(super) fn group_host_environment_or_configuration(name: &str, variable: &str) -> String {
        format!(
            "The host can supply {} through the {} environment variable or the configuration.",
            quoted(name),
            quoted(variable)
        )
    }

    pub(crate) fn environment_arity(arity: usize, delimiter: &str) -> String {
        format!("Use {arity} values separated by {}.", quoted(delimiter))
    }
}
