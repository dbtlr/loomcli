//! The build faults of the opted-in Commands, judged by the plugin's `on_graph_built` hook on every
//! build, a run that never serves a tool included.

use std::collections::HashMap;
use std::sync::Arc;

use loomcli_core::{
    CommandGraph, CommandNode, DeclarationError, DiagnosticParts, DiagnosticRule, Error,
    OptionGroupKind, OptionNode, diagnostic_rule, escape_control_characters, read_extension,
};

use super::extension::{MCP_COMMAND, McpExposure};
use super::tools::{
    Property, group_members, has_no_source, is_control, policy_of, properties_of, required_in_call,
    tool_entries,
};

/// Two opted-in Commands that give one MCP tool name, the root included.
const TOOL_NAME_TAKEN: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/tool-name-taken",
    "MCP tool name taken",
    "An MCP client calls a tool by its name: the Command path joined with underscores, or the application name for the root, with each hyphen written as an underscore. Two Commands that give one name leave the client no way to call either one.",
);

/// `MCP_COMMAND` on a Command that registers no action.
const TOOL_WITHOUT_ACTION: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/tool-without-action",
    "MCP tool without an action",
    "An MCP tool call runs the Command's action, so a Command with no action, such as a group, has nothing to run when a client calls it.",
);

/// An opted-in Command that always fails an invocation by name.
const TOOL_NEEDS_TERMINAL: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/tool-needs-terminal",
    "MCP tool needs a terminal",
    "An MCP tool call is an invocation by name, which has no terminal, so a Command that declares it needs a terminal fails every call a client makes.",
);

/// An `MCP_COMMAND` view the Command's result does not declare.
const TOOL_VIEW_NOT_DECLARED: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/tool-view-not-declared",
    "MCP tool view not declared",
    "An MCP tool call renders the view that its Command's mcpCommand value names, so a name the Command's result does not declare, or a name on a Command that declares no result, leaves every call with no view to render. The plugin reads the built graph after every plugin has added its views, so a view such as the formatter's json counts.",
);

/// An argument and an option one MCP tool would list under one name.
const PROPERTY_NAME_TAKEN: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/property-name-taken",
    "MCP property name taken",
    "An MCP tool takes its arguments and options as one object keyed by declared name, so an argument and an option that share a name leave the client no way to supply each one.",
);

/// A required local option, or what a group needs, that no call of the tool can receive.
const REQUIRED_INPUT_EXCLUDED: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/required-input-excluded",
    "Required MCP input excluded",
    "An excluded option is off its Command's MCP tool, and a tool call reads no source for it, so a required option that is excluded, a one-required group whose every member is excluded, a required-together group that excludes some of its members, and a requirement that excludes an option it needs and not its option leave calls of the tool missing a value the Command needs. An option the tool's caller may not supply, and that no variable or configuration key can supply either, leaves the same gap.",
);

/// An exposure of `allow` on an option no tool can list.
const EXPOSURE_CONFLICT: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/mcp/exposure-conflict",
    "MCP exposure cannot hold",
    "An exposure of allow lets a tool's caller supply an option that has no CLI input. An option that is hidden, is a control option, or is excluded from every tool stays off the tool whatever its exposure says, so the exposure would promise an input no client can send.",
);

/// One fault under a rule, with its sentence and correction.
fn fault(rule: DiagnosticRule, sentence: String, correction: &str) -> DeclarationError {
    DeclarationError::new(rule, DiagnosticParts::new(sentence).correction(correction))
}

/// A Command as a sentence that opens with it names it: its quoted path, or the root Command.
fn opening(command: &CommandNode) -> String {
    if command.path.is_empty() {
        "The root Command".to_owned()
    } else {
        format!("Command \"{}\"", command.path.join(" "))
    }
}

/// The pair of Commands in a name collision, the earlier in graph order first. The root comes
/// first in graph order, so only the earlier can be the root, when a child is named like the
/// application.
fn pair(earlier: &CommandNode, later: &CommandNode) -> String {
    if earlier.path.is_empty() {
        return format!("The root Command and Command \"{}\"", later.path.join(" "));
    }
    format!(
        "Commands \"{}\" and \"{}\"",
        earlier.path.join(" "),
        later.path.join(" ")
    )
}

/// The first argument and listed option that share a name, if any.
fn shared_name(properties: &[Property]) -> Option<(&str, &Property)> {
    properties.iter().find_map(|argument| {
        let Property::Argument(node) = argument else {
            return None;
        };
        properties
            .iter()
            .find(|each| matches!(each, Property::Option { .. }) && each.name() == node.name)
            .map(|option| (node.name.as_str(), option))
    })
}

/// The Developer Diagnostic sentence for a view a tool names that the Command's result does not
/// declare, each name escaped. A Command with no result declares none.
fn view_sentence(path: &[String], view: &str, has_result: bool) -> String {
    let command = if path.is_empty() {
        "The root Command".to_owned()
    } else {
        let words: Vec<String> = path
            .iter()
            .map(|word| escape_control_characters(word))
            .collect();
        format!("Command \"{}\"", words.join(" "))
    };
    let view = escape_control_characters(view);
    if has_result {
        format!(
            "{command} names view \"{view}\" for its MCP tool, which its result does not declare."
        )
    } else {
        format!("{command} names view \"{view}\" for its MCP tool and declares no result.")
    }
}

/// The fault, if any, of the view an opted-in Command names for its tool.
fn view_fault(command: &CommandNode) -> Result<Option<DeclarationError>, Error> {
    let Some(view) = read_extension(command, &MCP_COMMAND)?.and_then(|facts| facts.view) else {
        return Ok(None);
    };
    let Some(result) = &command.result else {
        return Ok(Some(fault(
            TOOL_VIEW_NOT_DECLARED,
            view_sentence(&command.path, &view, false),
            "Remove .view(..) from McpCommandFacts, or declare a result with that view.",
        )));
    };
    if result.views.contains(&view) {
        return Ok(None);
    }
    let correction = if result.views.is_empty() {
        "Remove .view(..) from McpCommandFacts, or declare a result with that view.".to_owned()
    } else {
        format!(
            "Name a view from {}, or remove .view(..) from McpCommandFacts.",
            result.views.join(", ")
        )
    };
    Ok(Some(fault(
        TOOL_VIEW_NOT_DECLARED,
        view_sentence(&command.path, &view, true),
        &correction,
    )))
}

/// The fault, if any, of one opted-in Command's inputs.
fn property_fault(
    graph: &CommandGraph,
    command: &CommandNode,
) -> Result<Option<DeclarationError>, Error> {
    let properties = properties_of(graph, command)?;
    let Some((argument, option)) = shared_name(&properties) else {
        return Ok(None);
    };
    let subject = match option {
        Property::Option { global: true, .. } => "global option",
        _ => "option",
    };
    Ok(Some(fault(
        PROPERTY_NAME_TAKEN,
        format!(
            "{} declares argument \"{argument}\" and {subject} \"{}\", which one MCP tool lists under one name.",
            opening(command),
            option.name()
        ),
        "Rename one of them, or remove mcpCommand.",
    )))
}

/// Why no call of a tool receives a value for an option.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Closed {
    /// The author excluded it, so a call reads no source for it either.
    Excluded,
    /// The tool's caller is denied it, and nothing on the server fills it.
    Denied,
    /// It has no CLI input for the caller to inherit, and nothing on the server fills it.
    WithoutCli,
}

impl Closed {
    /// What the Command does to `options`, as the clause that follows what it requires.
    fn closes(self, options: &str) -> String {
        match self {
            Closed::Excluded => format!("excludes {options} from its MCP tool"),
            Closed::Denied => format!("denies {options} to callers of its MCP tool"),
            Closed::WithoutCli => format!("gives {options} no CLI input"),
        }
    }

    /// The same for one option, with what the exclusion of its sources leaves unsaid: a call reads
    /// no source for an excluded option, and any other might have had one.
    fn clause(self, option: &str) -> String {
        let closes = self.closes(option);
        match self {
            Closed::Excluded => closes,
            Closed::Denied | Closed::WithoutCli => {
                format!("{closes}, and no source supplies it")
            }
        }
    }
}

/// Why no call of a tool receives a value for the option, if none does. A hidden or a control
/// option stays a rule the run checks.
fn closed(graph: &CommandGraph, option: &OptionNode) -> Result<Option<Closed>, Error> {
    let policy = policy_of(option)?;
    if policy.excluded {
        return Ok(Some(Closed::Excluded));
    }
    if policy.listed || option.hidden() || is_control(option) || !has_no_source(graph, option) {
        return Ok(None);
    }
    Ok(Some(if policy.exposure == McpExposure::Deny {
        Closed::Denied
    } else {
        Closed::WithoutCli
    }))
}

/// The fault of an option every call needs and no call can receive.
fn unsupplied_fault(command: &CommandNode, option: &OptionNode, why: Closed) -> DeclarationError {
    fault(
        REQUIRED_INPUT_EXCLUDED,
        format!(
            "{} requires option \"{}\" and {}, which leaves every call without a value.",
            opening(command),
            option.name(),
            why.clause("it"),
        ),
        match why {
            Closed::Excluded => {
                "Make the option optional, or remove exclude from its mcpInput value."
            }
            Closed::Denied | Closed::WithoutCli => {
                "Make the option optional, bind a source, or let the tool's caller supply it."
            }
        },
    )
}

/// The fault, if any, of a required local option that no call of the tool can receive.
fn required_fault(
    graph: &CommandGraph,
    command: &CommandNode,
) -> Result<Option<DeclarationError>, Error> {
    for option in &command.options {
        if required_in_call(option)
            && let Some(why) = closed(graph, option)?
        {
            return Ok(Some(unsupplied_fault(command, option, why)));
        }
    }
    Ok(None)
}

/// The fault, if any, of an exposure of `allow` on an option that stays off the tool whatever its
/// exposure says.
fn exposure_fault(
    graph: &CommandGraph,
    command: &CommandNode,
) -> Result<Option<DeclarationError>, Error> {
    let scopes = [
        (&command.options, "option"),
        (&graph.globals, "global option"),
    ];
    for (options, subject) in scopes {
        for option in options {
            let policy = policy_of(option)?;
            if policy.exposure != McpExposure::Allow || policy.listed {
                continue;
            }
            let subject = format!("{subject} \"{}\"", option.name());
            let allows = format!(
                "{} allows {subject} to callers of its MCP tool",
                opening(command)
            );
            let (sentence, correction) = if policy.excluded {
                (
                    format!(
                        "{} excludes {subject} from its MCP tool and then allows it to callers of the tool.",
                        opening(command)
                    ),
                    "Remove exclude from its mcpInput value, or remove the exposure stated after it.",
                )
            } else if option.hidden() {
                (
                    format!("{allows} and hides it."),
                    "Remove hidden from the option, or remove the exposure from its mcpInput value.",
                )
            } else {
                (
                    format!("{allows} and makes it a control option."),
                    "Remove control from the option, or remove the exposure from its mcpInput value.",
                )
            };
            return Ok(Some(fault(EXPOSURE_CONFLICT, sentence, correction)));
        }
    }
    Ok(None)
}

/// Quoted option names joined for a sentence.
fn names_of(names: &[&str]) -> String {
    let quoted: Vec<String> = names.iter().map(|name| format!("\"{name}\"")).collect();
    match quoted.as_slice() {
        [only] => only.clone(),
        [first, second] => format!("{first} and {second}"),
        [rest @ .., last] => format!("{}, and {last}", rest.join(", ")),
        [] => String::new(),
    }
}

/// The correction that gives a call a value for `option` again.
fn reopen(option: &OptionNode) -> String {
    format!(
        "Bind a source for \"{}\", or let the tool's caller supply it.",
        option.name()
    )
}

/// A trigger no call receives makes a requirement inert. If the trigger remains, even a hidden
/// trigger can be supplied from server sources, so a closed dependency is a build fault.
fn requirement_fault(
    command: &CommandNode,
    members: &[(&OptionNode, Option<Closed>)],
) -> Option<DeclarationError> {
    let ((option, None), needed) = members.split_first()? else {
        return None;
    };
    let (member, why) = needed
        .iter()
        .find_map(|(member, why)| Some((member, (*why)?)))?;
    let names: Vec<&str> = needed.iter().map(|(member, _)| member.name()).collect();
    let noun = if names.len() == 1 {
        "option"
    } else {
        "options"
    };
    let quoted = format!("\"{}\"", member.name());
    let correction = match why {
        Closed::Excluded => format!(
            r#"Exclude "{}" from the tool as well, or remove exclude from the mcpInput value of "{}"."#,
            option.name(),
            member.name(),
        ),
        Closed::Denied | Closed::WithoutCli => reopen(member),
    };
    Some(fault(
        REQUIRED_INPUT_EXCLUDED,
        format!(
            r#"{} makes option "{}" require {noun} {} and {}, so a call that supplies "{}" always fails."#,
            opening(command),
            option.name(),
            names_of(&names),
            why.clause(&quoted),
            option.name(),
        ),
        &correction,
    ))
}

/// Each way the members are closed, in their order, with the options it closes.
fn closures_of(members: &[(&str, Closed)]) -> Vec<String> {
    let mut ways: Vec<(Closed, Vec<&str>)> = Vec::new();
    for (name, why) in members {
        match ways.iter_mut().find(|(way, _)| way == why) {
            Some((_, names)) => names.push(name),
            None => ways.push((*why, vec![name])),
        }
    }
    ways.into_iter()
        .map(|(why, names)| why.closes(&names_of(&names)))
        .collect()
}

/// The fault, if any, of a one-required group whose every member is closed. A group a removal
/// reduced to one option requires that option.
fn one_required_fault(
    command: &CommandNode,
    members: &[(&OptionNode, Option<Closed>)],
) -> Option<DeclarationError> {
    if let [(only, why)] = members {
        return why.map(|why| unsupplied_fault(command, only, why));
    }
    let closed: Vec<(&str, Closed)> = members
        .iter()
        .map(|(member, why)| Some((member.name(), (*why)?)))
        .collect::<Option<_>>()?;
    let names: Vec<&str> = closed.iter().map(|(name, _)| *name).collect();
    let requires = format!(
        "{} requires one of options {}",
        opening(command),
        names_of(&names)
    );
    let (sentence, correction) = if closed.iter().all(|(_, why)| *why == Closed::Excluded) {
        (
            format!(
                "{requires} and excludes every one from its MCP tool, which leaves every call without a value."
            ),
            "Remove exclude from the mcpInput value of one of them.",
        )
    } else {
        (
            format!(
                "{requires}, {}, and no source supplies them, which leaves every call without a value.",
                closures_of(&closed).join(", ")
            ),
            "Bind a source for one of them, or let the tool's caller supply it.",
        )
    };
    Some(fault(REQUIRED_INPUT_EXCLUDED, sentence, correction))
}

/// The fault, if any, of a required-together group with some members closed and not all.
fn together_fault(
    command: &CommandNode,
    members: &[(&OptionNode, Option<Closed>)],
) -> Option<DeclarationError> {
    if members.iter().all(|(_, why)| why.is_some()) {
        return None;
    }
    let (member, why) = members
        .iter()
        .find_map(|(member, why)| Some((member, (*why)?)))?;
    let names: Vec<&str> = members.iter().map(|(member, _)| member.name()).collect();
    let quoted = format!("\"{}\"", member.name());
    let correction = match why {
        Closed::Excluded => "Exclude every option of the group from the tool, or none.".to_owned(),
        Closed::Denied | Closed::WithoutCli => reopen(member),
    };
    Some(fault(
        REQUIRED_INPUT_EXCLUDED,
        format!(
            "{} requires options {} together and {}, so a call that supplies the rest always fails.",
            opening(command),
            names_of(&names),
            why.clause(&quoted),
        ),
        &correction,
    ))
}

/// The first group whose closed members make a valid tool call impossible when its rule applies.
fn group_fault(
    graph: &CommandGraph,
    command: &CommandNode,
) -> Result<Option<DeclarationError>, Error> {
    for group in &command.option_groups {
        let mut members = Vec::new();
        for member in group_members(command, group) {
            members.push((member, closed(graph, member)?));
        }
        let found = match group.kind() {
            OptionGroupKind::Requires => requirement_fault(command, &members),
            OptionGroupKind::OneRequired => one_required_fault(command, &members),
            OptionGroupKind::RequiredTogether => together_fault(command, &members),
            _ => None,
        };
        if found.is_some() {
            return Ok(found);
        }
    }
    Ok(None)
}

/// The fault, if any, of one opted-in Command alone: a tool needs an action to run.
fn action_fault(command: &CommandNode) -> Option<DeclarationError> {
    (!command.has_action).then(|| {
        fault(
            TOOL_WITHOUT_ACTION,
            format!(
                "{} carries mcpCommand and registers no action.",
                opening(command)
            ),
            "Remove mcpCommand, or opt in the Commands under it.",
        )
    })
}

/// The fault, if any, of a tool name an earlier opted-in Command already serves.
fn name_fault(
    earlier: Option<&Arc<CommandNode>>,
    command: &CommandNode,
    name: &str,
) -> Option<DeclarationError> {
    earlier.map(|earlier| {
        fault(
            TOOL_NAME_TAKEN,
            format!(
                "{} both serve the MCP tool \"{name}\".",
                pair(earlier, command)
            ),
            "Rename one Command, or remove mcpCommand from one of them.",
        )
    })
}

/// Judges the opted-in Commands of every build, a run that never serves a tool included: each has
/// an action, no two give one tool name, no tool lists an argument and an option under one name,
/// every call can receive a required local option and what a group needs, no option a tool cannot
/// list is allowed to its callers, and a view a tool names is one its result declares.
///
/// # Errors
///
/// The first fault, in graph order, as a `DeclarationError` under its rule.
pub(super) fn judge_tools(graph: &CommandGraph) -> Result<(), Error> {
    let mut named: HashMap<String, Arc<CommandNode>> = HashMap::new();
    for entry in tool_entries(graph)? {
        if let Some(found) =
            entry_fault(graph, named.get(&entry.name), &entry.command, &entry.name)?
        {
            return Err(found.into());
        }
        named.insert(entry.name, entry.command);
    }
    Ok(())
}

/// The first fault of one opted-in Command, in the order the rules are judged.
fn entry_fault(
    graph: &CommandGraph,
    earlier: Option<&Arc<CommandNode>>,
    command: &CommandNode,
    name: &str,
) -> Result<Option<DeclarationError>, Error> {
    if let Some(found) = action_fault(command) {
        return Ok(Some(found));
    }
    if command.needs_terminal {
        return Ok(Some(fault(
            TOOL_NEEDS_TERMINAL,
            super::messages::tool_needs_terminal(&command.path)
                .text()
                .to_owned(),
            "Remove mcpCommand, or remove needs_terminal() from the Command.",
        )));
    }
    if let Some(found) = view_fault(command)? {
        return Ok(Some(found));
    }
    if let Some(found) = name_fault(earlier, command, name) {
        return Ok(Some(found));
    }
    if let Some(found) = exposure_fault(graph, command)? {
        return Ok(Some(found));
    }
    if let Some(found) = property_fault(graph, command)? {
        return Ok(Some(found));
    }
    if let Some(found) = required_fault(graph, command)? {
        return Ok(Some(found));
    }
    group_fault(graph, command)
}
