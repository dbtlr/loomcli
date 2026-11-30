//! The graph-build check that every Values hint names a registered completer.

use loomcli_core::{
    CommandGraph, CommandNode, DeclarationError, DiagnosticParts, DiagnosticRule, Error,
    OptionNode, diagnostic_rule, escape_control_characters, read_extension,
};

use super::extension::{
    COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint, CompletionInputHint,
};
use super::named::Completers;

const UNKNOWN_COMPLETER: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/completion/unknown-completer",
    "Completer not defined",
    "A Values hint takes its values from the completer of that name. An unregistered name leaves the input with no values at Tab time and no run to say why, so the graph build reports it even on an input whose closed set wins at Tab time.",
);

/// Checks all hints at graph build, including on inputs whose schemas take precedence at Tab.
pub(super) fn check_completers(graph: &CommandGraph, completers: &Completers) -> Result<(), Error> {
    for option in &graph.globals {
        check_option(option, None, completers)?;
    }
    check_command(&graph.root, completers)
}

fn check_command(command: &CommandNode, completers: &Completers) -> Result<(), Error> {
    for option in &command.options {
        check_option(option, Some(command), completers)?;
    }
    for argument in &command.arguments {
        if let Some(CompletionArgumentHint::Values(name)) =
            read_extension(argument, &COMPLETION_ARGUMENT)?
            && !completers.contains_key(&name)
        {
            return Err(missing_completer(
                &name,
                "Argument",
                &argument.name,
                Some(command),
            ));
        }
    }
    for child in &command.children {
        check_command(child, completers)?;
    }
    Ok(())
}

fn check_option(
    option: &OptionNode,
    command: Option<&CommandNode>,
    completers: &Completers,
) -> Result<(), Error> {
    if let Some(CompletionInputHint::Values(name)) = read_extension(option, &COMPLETION_INPUT)?
        && !completers.contains_key(&name)
    {
        return Err(missing_completer(&name, "Option", option.name(), command));
    }
    Ok(())
}

fn missing_completer(name: &str, kind: &str, input: &str, command: Option<&CommandNode>) -> Error {
    let input = quoted(input);
    let subject = match command {
        None => format!("Global option {input}"),
        Some(command) if command.path.is_empty() => format!("{kind} {input} of the root Command"),
        Some(command) => format!(
            "{kind} {input} of Command {}",
            quoted(&command.path.join(" "))
        ),
    };
    let name = quoted(name);
    DeclarationError::new(
        UNKNOWN_COMPLETER,
        DiagnosticParts::new(format!(
            "{subject} names completer {name}, which the completion plugin does not register."
        ))
        .correction(format!(
            "Register a completer named {name} with completion().completer, or name one it registers."
        )),
    )
    .into()
}

fn quoted(text: &str) -> String {
    format!("\"{}\"", escape_control_characters(text))
}
