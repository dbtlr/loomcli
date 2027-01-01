//! The sentences of the help plugin: the hint under a usage error, and the option-group sentences
//! help and the man page share.

use crate::wording::shown;
use loomcli_core::{ContextualStyle, escape_control_characters};

#[loomcli_core::messages(module = "help")]
mod sentences {
    #[cfg(feature = "help")]
    pub(super) fn usage_hint(command: &[&str]) -> String {
        format!("Run \"{}\" to see the usage.", shown(&command.join(" ")))
    }

    /// `command` runs the help Command for the page, the route a help option with no spelling leaves.
    #[cfg(feature = "help")]
    pub(super) fn command_usage_hint(command: &[&str]) -> String {
        format!("Run \"{}\" to see the usage.", shown(&command.join(" ")))
    }

    /// The `--` row that explains the escape for a child name.
    pub(crate) const CHILD_NAME_ESCAPE: &str =
        "Read every later word as an argument, even a command name.";

    /// The label of the terminal requirement.
    pub(crate) const TERMINAL_NEED_LABEL: &str = "Needs a terminal: ";
    /// The terminal requirement shared by help, man pages, and command references.
    pub(crate) const TERMINAL_NEED_TEXT: &str = "stdin and stderr, outside CI.";

    pub(super) const STDIN_REQUIRED: &str =
        "Required. Reads piped or redirected stdin. Terminal input is not accepted.";
    pub(super) const STDIN_OPTIONAL: &str =
        "Optional. Reads piped or redirected stdin. Terminal input is not accepted.";

    pub(super) fn stdin_example(path: &str) -> String {
        format!("Example: <producer> | {}", escape_control_characters(path))
    }

    pub(super) const USAGE_HEADING: &str = "USAGE";
    pub(crate) const COMMANDS_HEADING: &str = "COMMANDS";
    pub(super) const ARGUMENTS_HEADING: &str = "ARGUMENTS";
    pub(crate) const OPTIONS_HEADING: &str = "OPTIONS";
    pub(crate) const GLOBAL_OPTIONS_HEADING: &str = "GLOBAL OPTIONS";
    pub(super) const EXAMPLES_HEADING: &str = "EXAMPLES";
    pub(super) const INPUT_HEADING: &str = "INPUT";
    pub(super) const ALIAS_LABEL: &str = "Alias: ";
    pub(super) const ALIASES_LABEL: &str = "Aliases: ";
    pub(super) const ALIAS_FACT_LABEL: &str = "alias: ";
    pub(super) const ALIASES_FACT_LABEL: &str = "aliases: ";
    pub(super) const DEPRECATION_LABEL: &str = "Deprecated: ";
    pub(super) const REPEATABLE_FACT: &str = "repeatable";
    pub(super) const REQUIRED_FACT: &str = "required";
    pub(super) const REQUIRED_WHEN_NOT_INTERACTIVE_FACT: &str = "required when not interactive";
    pub(super) const FILE_PATH_FACT: &str = "file path";
    pub(super) const FILES_AND_STDIN_FACT: &str = "files and piped stdin, - places stdin";
    pub(super) const FILE_OR_STDIN_FACT: &str = "file or piped stdin, - selects stdin";
    pub(super) const ENV_FACT_LABEL: &str = "env:";
    pub(super) const CONFIG_FACT_LABEL: &str = "config:";
    pub(super) const LIST_NOUN: &str = "a list";

    // The page has already styled the command and kept it whole.
    fn hint(command: &str, tail: &str, style: &ContextualStyle) -> String {
        format!(
            "{} {command} {}",
            style.dim().apply("Run"),
            style.dim().apply(&shown(tail))
        )
    }

    pub(super) fn child_hint(command: &str, style: &ContextualStyle) -> String {
        hint(command, "for command details.", style)
    }

    pub(super) fn extended_hint(command: &str, style: &ContextualStyle) -> String {
        hint(command, "for details and examples.", style)
    }

    pub(super) fn min_sources_fact(count: usize) -> String {
        let unit = if count == 1 { "source" } else { "sources" };
        format!("min: {count} {unit}")
    }

    pub(super) fn max_sources_fact(count: usize) -> String {
        let unit = if count == 1 { "source" } else { "sources" };
        format!("max: {count} {unit}")
    }

    /// The view supplies the default in its single-line form.
    pub(super) fn default_fact(value: &str) -> String {
        format!("default: {value}")
    }

    /// The view supplies the implied value in its single-line form.
    pub(super) fn implied_fact(value: &str) -> String {
        format!("implied: {value}")
    }

    /// The view has already put the author's migration message on one line.
    pub(super) fn deprecated_fact(message: &str) -> String {
        format!("deprecated: {message}")
    }

    pub(super) fn values_noun(arity: usize) -> String {
        format!("{arity} values")
    }

    pub(super) fn separated_by(noun: &str) -> String {
        format!(" as {noun} separated by ")
    }

    /// The values are quoted and escaped for the closed-set list before the phrase is built.
    pub(super) fn accepted_values(values: &str) -> String {
        format!("One of: {values}.")
    }
}
