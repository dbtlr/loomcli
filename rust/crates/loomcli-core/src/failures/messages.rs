//! Sentences the core failure classes report.

use super::wording::{
    Offered, command_sentence, command_subject, escaped_list, offering, quoted, routed_sentence,
};

#[loomcli_core::messages(module = "failures")]
mod sentences {
    pub(crate) fn unknown_command(token: &str, candidates: &[String]) -> String {
        format!(
            "Unknown command {}.{}",
            quoted(token),
            offering(candidates, Offered::Command)
        )
    }

    /// The sentence of a group routed to with no subcommand. The root has no name to repeat, and the
    /// default text already opens with the application name, so the root's sentence names no Command.
    pub(crate) fn missing_subcommand(command: &[String], candidates: &[String]) -> String {
        if command.is_empty() {
            format!(
                "A command is required.{}",
                offering(candidates, Offered::Command)
            )
        } else {
            format!(
                "{} requires a subcommand.{}",
                routed_sentence(command),
                offering(candidates, Offered::Subcommand)
            )
        }
    }

    pub(crate) fn pass_as_argument(sentence: &str, argument: &str) -> String {
        format!(
            "{sentence} To pass {} as an argument, write -- before it.",
            quoted(argument)
        )
    }

    pub(crate) fn declared_no_passthrough(command: &[String]) -> String {
        format!(
            "{} declares no passthrough. Remove passthrough from the values.",
            routed_sentence(command)
        )
    }

    pub(crate) fn terminal_unavailable(application: &str, command: &[String]) -> String {
        let words = std::iter::once(application)
            .chain(command.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            "{} needs a terminal. Run {} with stdin and stderr at a terminal, outside CI.",
            routed_sentence(command),
            quoted(&words)
        )
    }

    pub(crate) fn unexpected_arguments(command: &[String], accepted: usize) -> String {
        let subject = routed_sentence(command);
        match accepted {
            0 => format!("{subject} accepts no arguments. Remove the supplied values."),
            1 => format!("{subject} accepts 1 argument. Remove the extra values."),
            _ => format!("{subject} accepts {accepted} arguments. Remove the extra values."),
        }
    }

    pub(crate) fn undeclared_argument(command: &[String], name: &str) -> String {
        format!(
            "{} declares no argument {}. Supply the name of a declared argument.",
            routed_sentence(command),
            quoted(name)
        )
    }

    pub(crate) fn unknown_option(spelling: &str) -> String {
        format!(
            "Unknown option {}. Supply a declared option; prefix a hyphenated path with \"./\".",
            quoted(spelling)
        )
    }

    pub(crate) fn unknown_option_before_arguments(spelling: &str) -> String {
        format!(
            "Unknown option {}. Supply a declared option, or pass it as an argument after \"--\".",
            quoted(spelling)
        )
    }

    /// The unknown option of an invocation by name, which asks for a declared name, because the caller
    /// typed no spelling.
    pub(crate) fn unknown_option_name(name: &str) -> String {
        format!(
            "Unknown option {}. Supply the name of a declared option.",
            quoted(name)
        )
    }

    pub(crate) fn missing_value(spelling: &str) -> String {
        let spelling = quoted(spelling);
        format!("Option {spelling} requires a value. Supply a value after {spelling}.")
    }

    /// The sentence of an option whose next word was an option word or the bare `--`, so it names the
    /// attached form too.
    pub(crate) fn missing_attached_value(spelling: &str) -> String {
        let quoted_spelling = quoted(spelling);
        format!(
            "Option {quoted_spelling} requires a value. Supply a value after {quoted_spelling}, or attach one that starts with a hyphen as {}.",
            quoted(&format!("{spelling}=<value>"))
        )
    }

    pub(crate) fn missing_arity(
        spelling: &str,
        arity: usize,
        received: usize,
        refused: Option<&str>,
    ) -> String {
        let spelling = quoted(spelling);
        match refused {
            Some(refused) => format!(
                "Option {spelling} requires {arity} values, and {} reads as an option. Supply {arity} values after {spelling}; a value that reads as an option cannot be one of them.",
                quoted(refused)
            ),
            None => format!(
                "Option {spelling} requires {arity} values and received {received}. Supply {arity} values after {spelling}."
            ),
        }
    }

    pub(crate) fn attached_arity_value(spelling: &str) -> String {
        let spelling = quoted(spelling);
        format!(
            "Option {spelling} takes its values as separate words. Supply each one after {spelling} as its own word."
        )
    }

    pub(crate) fn counted_value(spelling: &str) -> String {
        let spelling = quoted(spelling);
        format!(
            "Counted option {spelling} does not accept a value. Repeat {spelling} to raise its count."
        )
    }

    pub(crate) fn boolean_value(spelling: &str) -> String {
        format!(
            "Boolean option {} does not accept a value. Supply the flag alone.",
            quoted(spelling)
        )
    }

    pub(crate) fn repeated_option(spelling: &str) -> String {
        format!(
            "Option {} can be supplied only once. Remove the repeated option.",
            quoted(spelling)
        )
    }

    pub(crate) fn misplaced_option(spelling: &str, names: &[String]) -> String {
        match names {
            [only] => format!(
                "Option {} belongs to command {}. Supply it after {}.",
                quoted(spelling),
                quoted(only),
                quoted(only)
            ),
            _ => format!(
                "Option {} belongs to commands {}. Supply it after the command name.",
                quoted(spelling),
                escaped_list(names, ", ")
            ),
        }
    }

    /// The option the routed Command does not take, though a Command above it declares it: `takers`
    /// holds the path of each Command there that does, joined by spaces, and an empty one is the root.
    pub(crate) fn option_not_taken(
        command: &[String],
        spelling: &str,
        takers: &[String],
    ) -> String {
        let names = takers
            .iter()
            .map(|name| {
                if name.is_empty() {
                    command_subject(None)
                } else {
                    name.clone()
                }
            })
            .collect::<Vec<_>>();
        let path = command.join(" ");
        format!(
            "{} does not take {}. Commands that take it: {}.",
            command_sentence((!path.is_empty()).then_some(path.as_str())),
            quoted(spelling),
            escaped_list(&names, ", ")
        )
    }

    pub(crate) const WORKING_DIRECTORY_UNREADABLE: &str = "The current working directory cannot be read. Change to a directory that exists and run the command again.";

    pub(crate) fn result_missing(path: &[String]) -> String {
        format!(
            "{} declares a result and its action returned without emitting one. Call out.results() once.",
            routed_sentence(path)
        )
    }

    pub(crate) fn result_repeated(path: &[String]) -> String {
        format!(
            "{} emitted its result twice. Call out.results() once.",
            routed_sentence(path)
        )
    }

    /// The message a defect reads in a distributed build, which names no reason.
    pub(crate) const GENERIC_DEFECT: &str = "Something went wrong.";
}
