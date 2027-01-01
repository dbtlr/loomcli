//! The help page of one routed Command, derived from the graph, the routed node, and the variant,
//! and nothing else.
//!
//! The page is a sequence of blocks separated by one blank line: the masthead, Details (extended
//! alone), USAGE, the Command sections, ARGUMENTS, INPUT, the option sections, the option-group
//! sentences, EXAMPLES (extended alone), the hints, and the epilogs. A block with nothing to show
//! is omitted. Every graph and extension string is escaped before it is styled or measured.

use std::sync::Arc;

use loomcli_core::style::nowrap;
use loomcli_core::{
    CommandGraph, CommandNode, Error, OptionNode, ViewContext, read_extension, reported_spelling,
};

use super::accepted::accepted;
use super::cells::{
    Fact, OptionHelp, ROW_INDENT, Row, UsageStyle, UsageWriter, argument_facts, argument_form,
    column, command_alias_line, command_facts, named_in_usage, option_alias_fact, option_cell,
    option_facts, option_form, right_cell, single_line,
};
use super::details::render_details;
use super::extension::{CommandExample, HELP_ARGUMENT, HELP_COMMAND, HELP_INPUT, HelpCommandFacts};
use super::layout::{Hang, continuation, hang_lines, on_terminal, prose, signed, spaces};
use super::messages::{self, CHILD_NAME_ESCAPE, TERMINAL_NEED_LABEL, TERMINAL_NEED_TEXT};
use super::sections::{SectionMember, section_blocks};
use super::views::{HelpPage, HelpVariant};
use crate::config::extension::CONFIG_INPUT;

/// The help facts one Command carries.
pub(crate) fn command_help(command: &CommandNode) -> Result<HelpCommandFacts, Error> {
    Ok(read_extension(command, &HELP_COMMAND)?.unwrap_or_default())
}

/// The facts help reads from one option's extensions.
fn option_help(option: &OptionNode) -> Result<(OptionHelp, Option<Vec<String>>), Error> {
    let help = read_extension(option, &HELP_INPUT)?.unwrap_or_default();
    let config = read_extension(option, &CONFIG_INPUT)?;
    Ok((
        OptionHelp {
            placeholder: help.placeholder,
            accepts: help.accepts,
            hide_bindings: help.hide_bindings == Some(true),
            config_path: config.map(|facts| facts.path),
        },
        help.section,
    ))
}

/// An option with the facts help read for it.
pub(crate) struct ReadOption {
    pub(crate) node: Arc<OptionNode>,
    pub(crate) help: OptionHelp,
    pub(crate) section: Option<Vec<String>>,
}

/// The visible options with the facts help reads for each, in declaration order.
pub(crate) fn read_options(options: &[Arc<OptionNode>]) -> Result<Vec<ReadOption>, Error> {
    options
        .iter()
        .filter(|option| crate::option_groups::visible_option(option))
        .map(|option| {
            let (help, section) = option_help(option)?;
            Ok(ReadOption {
                node: Arc::clone(option),
                help,
                section,
            })
        })
        .collect()
}

/// The routed path: the application name, then the route to the node, space-separated.
pub(crate) fn path_of(graph: &CommandGraph, command: &CommandNode) -> String {
    std::iter::once(graph.name.as_str())
        .chain(command.path.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The indent of the deprecation line.
const LABELED_INDENT: &str = "  ";

/// Where a masthead description continues when its hang after the path cannot fit.
const MASTHEAD_BASE: i64 = 2;

/// A masthead line wraps its text after the label, keeping each line in one style span.
fn labeled(
    label: &str,
    message: &str,
    paint: impl Fn(&str) -> String,
    context: &ViewContext,
) -> Vec<String> {
    let style = &context.style;
    let label = style.escape(label);
    let text = style.escape(message);
    let Some(columns) = super::layout::columns(context) else {
        return vec![format!(
            "{LABELED_INDENT}{}",
            paint(&format!("{label}{text}"))
        )];
    };
    let base = signed(context.width(LABELED_INDENT));
    let hung = hang_lines(
        &text,
        &Hang {
            base,
            columns,
            lead: base + signed(context.width(&label)),
        },
        context,
    );
    let indent = spaces(hung.indent);
    std::iter::once(format!(
        "{LABELED_INDENT}{}",
        paint(&format!("{label}{}", hung.first))
    ))
    .chain(
        hung.rest
            .iter()
            .map(|line| continuation(&paint(line), &indent, context)),
    )
    .collect()
}

/// The canonical path and description, then the Command's alias, terminal, and deprecation lines.
fn masthead(path: &str, command: &CommandNode, context: &ViewContext) -> Vec<String> {
    let style = &context.style;
    let name = style.highlight().bold().apply(&style.escape(path));
    let mut lines = match command.description.as_deref().map(single_line) {
        None => vec![name],
        Some(description) => prose(
            &style.primary().apply(&style.escape(&description)),
            Some(MASTHEAD_BASE),
            &format!("{name} {} ", style.dim().apply("·")),
            context,
        ),
    };
    if let Some((label, names)) = command_alias_line(command) {
        lines.extend(labeled(
            &context.localize(&label),
            &names,
            |text| style.dim().apply(text),
            context,
        ));
    }
    if command.needs_terminal {
        lines.extend(labeled(
            &context.localize(&TERMINAL_NEED_LABEL),
            &context.localize(&TERMINAL_NEED_TEXT),
            |text| style.dim().apply(text),
            context,
        ));
    }
    if let Some(deprecated) = command.deprecated.as_deref().map(single_line) {
        lines.extend(labeled(
            &context.localize(&messages::DEPRECATION_LABEL),
            &deprecated,
            |text| style.warning().apply(text),
            context,
        ));
    }
    lines
}

/// The action form and the children form of the USAGE block, as their styled strings.
pub(crate) fn usage_forms(
    command: &CommandNode,
    graph: &CommandGraph,
    options: &[ReadOption],
    any_visible_child: bool,
    writer: &dyn UsageStyle,
) -> Vec<String> {
    let path = writer.path(&path_of(graph, command));
    let mut forms = Vec::new();
    if command.has_action {
        let mut parts: Vec<String> = command
            .arguments
            .iter()
            .map(|argument| argument_form(argument, writer))
            .collect();
        parts.extend(
            options
                .iter()
                .filter(|option| named_in_usage(&option.node))
                .map(|option| option_form(&option.node, &option.help, writer)),
        );
        parts.push(writer.word("[options]"));
        if command.passthrough.is_some() {
            parts.push(writer.word("[-- <args>...]"));
        }
        forms.push(format!("{path} {}", parts.join(" ")));
    }
    let group = !command.has_action && !command.children.is_empty();
    if any_visible_child || group {
        forms.push(format!(
            "{path} {} {}",
            writer.word("<command>"),
            writer.word("[options]")
        ));
    }
    forms
}

/// The USAGE block: one line per form, the action form of a node whose stdin is required opening
/// with `<producer> | `.
fn usage(
    command: &CommandNode,
    graph: &CommandGraph,
    options: &[ReadOption],
    any_visible_child: bool,
    context: &ViewContext,
) -> Vec<String> {
    let style = &context.style;
    let writer = UsageWriter::new(context);
    let forms = usage_forms(command, graph, options, any_visible_child, &writer);
    if forms.is_empty() {
        return Vec::new();
    }
    let producer = command.stdin.as_ref().is_some_and(|stdin| stdin.required) && command.has_action;
    std::iter::once(
        style
            .dim()
            .apply(&context.localize(&messages::USAGE_HEADING)),
    )
    .chain(forms.iter().enumerate().map(|(index, form)| {
        if producer && index == 0 {
            format!("  {} | {form}", style.dim().italic().apply("<producer>"))
        } else {
            format!("  {form}")
        }
    }))
    .collect()
}

/// The form a child row names after the child's name: `<command>` for a group, `[command]` for a
/// Command with an action and children, and none for a leaf.
pub(crate) fn child_suffix(child: &CommandNode) -> Option<&'static str> {
    if child.children.is_empty() {
        None
    } else if child.has_action {
        Some("[command]")
    } else {
        Some("<command>")
    }
}

/// One child row: its name and form, its description, and its facts.
fn child_row(child: &CommandNode, context: &ViewContext) -> Row {
    let style = &context.style;
    let name = style
        .highlight()
        .apply(&style.escape(child.name.as_deref().unwrap_or("")));
    let left = match child_suffix(child) {
        None => name,
        Some(suffix) => format!("{name} {}", style.dim().italic().apply(suffix)),
    };
    Row {
        left,
        right: right_cell(
            child.description.as_deref(),
            None,
            &command_facts(child),
            context,
        ),
    }
}

/// The Command section blocks: the visible children under COMMANDS unless an authored section
/// holds one, in the order the routed Command's `command_sections` names.
fn commands(
    order: Option<&[Vec<String>]>,
    children: &[Arc<CommandNode>],
    context: &ViewContext,
) -> Result<Vec<Vec<String>>, Error> {
    let members = children
        .iter()
        .map(|child| {
            Ok(SectionMember {
                fallback: messages::COMMANDS_HEADING,
                path: command_help(child)?.section,
                row: child_row(child, context),
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    Ok(section_blocks(order, members, context))
}

/// Whether help and the man page describe escaping a child name into an argument.
pub(crate) fn notes_escape(command: &CommandNode, has_visible_children: bool) -> bool {
    has_visible_children && !command.arguments.is_empty() && command.passthrough.is_none()
}

/// The parts of a row in the ARGUMENTS block before presentation.
pub(crate) struct ArgumentRow<'a> {
    /// The delimiter and its following space, if any, printed before the word.
    pub(crate) lead: &'static str,
    /// The argument name or passthrough placeholder. The escape row has no word.
    pub(crate) word: &'a str,
    /// The author's description or help's explanation of the escape.
    pub(crate) description: Option<&'a str>,
    /// The accepted-values sentence, if one applies.
    pub(crate) accepts: Option<loomcli_core::MessageText>,
    /// The facts printed after the description and accepted values.
    pub(crate) facts: Vec<Fact>,
}

static CHILD_DESCRIPTION: loomcli_core::Phrase = CHILD_NAME_ESCAPE;

/// The declared arguments, followed by the passthrough or child-name escape row when applicable.
pub(crate) fn argument_rows(
    command: &CommandNode,
    has_visible_children: bool,
) -> Result<Vec<ArgumentRow<'_>>, Error> {
    let mut rows = command
        .arguments
        .iter()
        .map(|argument| {
            let authored =
                read_extension(argument.as_ref(), &HELP_ARGUMENT)?.and_then(|facts| facts.accepts);
            Ok(ArgumentRow {
                lead: "",
                word: &argument.name,
                description: argument.description.as_deref(),
                accepts: accepted(authored.as_deref(), &argument.schema),
                facts: argument_facts(argument),
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    let delimiter = if let Some(mode) = &command.passthrough {
        Some(("-- ", "<args>...", mode.description.as_deref()))
    } else if notes_escape(command, has_visible_children) {
        Some(("--", "", Some(CHILD_DESCRIPTION.text())))
    } else {
        None
    };
    if let Some((lead, word, description)) = delimiter {
        rows.push(ArgumentRow {
            lead,
            word,
            description,
            accepts: None,
            facts: Vec::new(),
        });
    }
    Ok(rows)
}

/// The ARGUMENTS block with help's styles and column layout.
fn arguments(
    command: &CommandNode,
    has_visible_children: bool,
    context: &ViewContext,
) -> Result<Vec<String>, Error> {
    let style = &context.style;
    let rows: Vec<_> = argument_rows(command, has_visible_children)?
        .into_iter()
        .map(|row| {
            let mut left = row.lead.to_owned();
            if !row.word.is_empty() {
                left.push_str(&style.dim().italic().apply(&style.escape(row.word)));
            }
            Row {
                left,
                right: {
                    let escape = (row.lead == "--").then(|| context.localize(&CHILD_NAME_ESCAPE));
                    right_cell(
                        escape.as_deref().or(row.description),
                        row.accepts.as_ref(),
                        &row.facts,
                        context,
                    )
                },
            }
        })
        .collect();
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let mut lines = vec![
        context
            .style
            .dim()
            .apply(&context.localize(&messages::ARGUMENTS_HEADING)),
    ];
    lines.extend(column(&rows, context, ROW_INDENT));
    Ok(lines)
}

/// The sentence an option row prints for the values it accepts. A Boolean or counted option takes
/// no value and prints none.
pub(crate) fn option_accepts(option: &ReadOption) -> Option<loomcli_core::MessageText> {
    match option.node.as_ref() {
        OptionNode::String(node) => accepted(option.help.accepts.as_deref(), &node.schema),
        OptionNode::Content(node) => accepted(option.help.accepts.as_deref(), &node.schema),
        _ => None,
    }
}

/// The description an option row prints.
pub(crate) fn option_description(option: &OptionNode) -> Option<&str> {
    match option {
        OptionNode::String(node) => node.description.as_deref(),
        OptionNode::Content(node) => node.description.as_deref(),
        OptionNode::Boolean(node) => node.description.as_deref(),
        OptionNode::Count(node) => node.description.as_deref(),
        _ => None,
    }
}

/// One option row: its spellings and placeholder, then its description, accepted values, and
/// facts. A Boolean or counted option takes no value and prints no accepted values.
fn option_row(option: &ReadOption, context: &ViewContext) -> Row {
    let mut facts = option_facts(&option.node, &option.help);
    if let Some(alias) = option_alias_fact(&option.node) {
        facts.insert(0, alias);
    }
    Row {
        left: option_cell(&option.node, &option.help, context),
        right: right_cell(
            option_description(&option.node),
            option_accepts(option).as_ref(),
            &facts,
            context,
        ),
    }
}

/// The option section blocks: the visible local options under OPTIONS, then the visible globals
/// under GLOBAL OPTIONS, or under OPTIONS on the root of an Application with no children, unless
/// an authored section holds one.
fn options(
    order: Option<&[Vec<String>]>,
    locals: &[ReadOption],
    globals: &[ReadOption],
    folds: bool,
    context: &ViewContext,
) -> Vec<Vec<String>> {
    let global_heading = if folds {
        messages::OPTIONS_HEADING
    } else {
        messages::GLOBAL_OPTIONS_HEADING
    };
    let members = locals
        .iter()
        .map(|option| (messages::OPTIONS_HEADING, option))
        .chain(
            globals
                .iter()
                .map(|option| (global_heading.clone(), option)),
        )
        .map(|(fallback, option)| SectionMember {
            fallback,
            path: option.section.clone(),
            row: option_row(option, context),
        })
        .collect();
    section_blocks(order, members, context)
}

/// One example: the invocation, which stays whole, then its note on the next line indented two
/// more spaces, which wraps on a terminal.
fn example_lines(name: &str, example: &CommandExample, context: &ViewContext) -> Vec<String> {
    let style = &context.style;
    let mut lines = vec![format!(
        "  {} {} {}",
        style.dim().apply("$"),
        style.highlight().apply(&style.escape(name)),
        style.primary().apply(&style.escape(&example.command))
    )];
    if let Some(note) = &example.note {
        lines.extend(prose(
            &style.dim().apply(&style.escape(note)),
            None,
            "    ",
            context,
        ));
    }
    lines
}

/// The EXAMPLES block.
fn examples(name: &str, help: &HelpCommandFacts, context: &ViewContext) -> Vec<String> {
    let lines: Vec<String> = help
        .examples
        .iter()
        .flatten()
        .flat_map(|example| example_lines(name, example, context))
        .collect();
    if lines.is_empty() {
        return lines;
    }
    std::iter::once(
        context
            .style
            .dim()
            .apply(&context.localize(&messages::EXAMPLES_HEADING)),
    )
    .chain(lines)
    .collect()
}

/// One hint: `Run`, the command it names, which stays whole on a terminal, and what it shows.
fn hint(command: &str, child: bool, context: &ViewContext) -> Vec<String> {
    let style = &context.style;
    let named = if on_terminal(context) {
        nowrap(command)
    } else {
        command.to_owned()
    };
    let phrase = if child {
        messages::child_hint(named, style)
    } else {
        messages::extended_hint(named, style)
    };
    prose(&context.localize(&phrase), None, "", context)
}

/// How the page's hints reach help for another Command.
enum HelpRoute {
    /// The help option, after the Command.
    Option {
        /// The short spelling, or the long one when the option has no short spelling.
        compact: String,
        /// The long spelling.
        extended: String,
    },
    /// The help Command of this name, before the Command.
    Command(String),
}

impl HelpRoute {
    fn option(option: &OptionNode) -> Self {
        let extended = reported_spelling(option);
        Self::Option {
            compact: option
                .short()
                .map_or_else(|| extended.clone(), str::to_owned),
            extended,
        }
    }
}

/// The route the graph offers: the global option marked `opensHelp`, then the visible child of the
/// root marked so, and then an unmarked Boolean option named `help`. An option without CLI input is
/// no route, and a page with none prints no hint.
fn help_route(graph: &CommandGraph) -> Result<Option<HelpRoute>, Error> {
    let mut unmarked = Vec::new();
    let mut marked = None;
    for option in &graph.globals {
        let facts = read_extension(option.as_ref(), &HELP_INPUT)?;
        if facts.is_some_and(|facts| facts.opens_help == Some(true)) {
            marked = marked.or(Some(option));
        } else {
            unmarked.push(option);
        }
    }
    if let Some(option) = marked.filter(|option| option.cli()) {
        return Ok(Some(HelpRoute::option(option)));
    }
    for child in graph.root.children.iter().filter(|child| !child.hidden) {
        if command_help(child)?.opens_help == Some(true) {
            return Ok(child.name.clone().map(HelpRoute::Command));
        }
    }
    let named = unmarked.into_iter().find(|option| {
        option.cli() && matches!(option.as_ref(), OptionNode::Boolean(node) if node.name == "help")
    });
    Ok(named.map(|option| HelpRoute::option(option)))
}

/// The closing hints: the child hint when the page printed child rows, spelled as the variant's own
/// help option, and on the compact page the pointer to the extended page when it omitted a block.
fn hints(
    route: &HelpRoute,
    (graph, command): (&CommandGraph, &CommandNode),
    any_visible_child: bool,
    omitted: bool,
    variant: HelpVariant,
    context: &ViewContext,
) -> Vec<String> {
    let style = &context.style;
    let highlight = |text: &str| style.highlight().apply(&style.escape(text));
    let child = style.dim().italic().apply("<command>");
    let path = match route {
        HelpRoute::Option { .. } => path_of(graph, command),
        HelpRoute::Command(name) => [graph.name.as_str(), name]
            .into_iter()
            .chain(command.path.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" "),
    };
    let mut lines = Vec::new();
    if any_visible_child {
        let named = match route {
            HelpRoute::Option { compact, extended } => {
                let spelling = if variant == HelpVariant::Compact {
                    compact
                } else {
                    extended
                };
                format!("{} {child} {}", highlight(&path), highlight(spelling))
            }
            HelpRoute::Command(_) => format!("{} {child}", highlight(&path)),
        };
        lines.extend(hint(&named, true, context));
    }
    if variant == HelpVariant::Compact && omitted {
        let named = match route {
            HelpRoute::Option { extended, .. } => {
                format!("{} {}", highlight(&path), highlight(extended))
            }
            HelpRoute::Command(_) => highlight(&path),
        };
        lines.extend(hint(&named, false, context));
    }
    lines
}

/// The unstyled lines of help's standalone stdin block.
pub(crate) struct StdinParts {
    /// The author's description on one line, if given.
    pub(crate) summary: Option<String>,
    /// Whether stdin is required and what kind of input it reads.
    pub(crate) sentence: loomcli_core::Phrase,
    /// An example piping input to the Command.
    pub(crate) example: loomcli_core::Phrase,
}

/// The input lines of a Command that declares standalone stdin.
pub(crate) fn stdin_parts(command: &CommandNode, path: &str) -> Option<StdinParts> {
    let input = command.stdin.as_ref()?;
    Some(StdinParts {
        summary: input.description.as_deref().map(single_line),
        sentence: if input.required {
            messages::STDIN_REQUIRED
        } else {
            messages::STDIN_OPTIONAL
        },
        example: messages::stdin_example(path),
    })
}

/// The INPUT block with help's styles and prose wrapping.
fn stdin_input(command: &CommandNode, path: &str, context: &ViewContext) -> Vec<String> {
    let style = &context.style;
    let Some(parts) = stdin_parts(command, path) else {
        return Vec::new();
    };
    let mut lines = vec![
        style
            .dim()
            .apply(&context.localize(&messages::INPUT_HEADING)),
    ];
    if let Some(summary) = parts.summary {
        lines.extend(prose(
            &style.primary().apply(&style.escape(&summary)),
            None,
            "  ",
            context,
        ));
    }
    lines.extend(prose(
        &style.primary().apply(&context.localize(&parts.sentence)),
        None,
        "  ",
        context,
    ));
    lines.push(format!(
        "  {}",
        style
            .primary()
            .apply(&style.escape(&context.localize(&parts.example)))
    ));
    lines
}

/// The plain sentence for each option group whose members are all visible.
pub(crate) fn option_group_sentences(
    command: &CommandNode,
) -> impl Iterator<Item = loomcli_core::Phrase> + '_ {
    crate::option_groups::visible_option_groups(command).filter_map(|group| {
        let nodes: Vec<_> = group
            .members()
            .filter_map(|name| command.options.iter().find(|node| node.name() == name))
            .collect();
        let names: Vec<String> = nodes.iter().map(|node| reported_spelling(node)).collect();
        let accepts_stdin = nodes
            .iter()
            .any(|node| matches!(node.as_ref(), OptionNode::Content(content) if content.stdin));
        use crate::messages as common;
        use loomcli_core::OptionGroupKind;
        Some(match group.kind() {
            OptionGroupKind::Exclusive => common::exclusive_group(&names, accepts_stdin),
            OptionGroupKind::OneRequired => common::one_required_group(&names, accepts_stdin),
            OptionGroupKind::RequiredTogether => {
                common::required_together_group(&names, accepts_stdin)
            }
            OptionGroupKind::Requires => {
                let (option, requires) = names.split_first()?;
                common::requires_group(option, requires, accepts_stdin)
            }
            _ => return None,
        })
    })
}

fn group_sentences(command: &CommandNode, context: &ViewContext) -> Vec<String> {
    let style = &context.style;
    option_group_sentences(command)
        .flat_map(|sentence| {
            let sentence = style
                .primary()
                .apply(&style.escape(&context.localize(&sentence)));
            prose(&sentence, None, "  ", context)
        })
        .collect()
}

/// The ancestors of `command`, its parent first and the root last, reached through its path.
fn ancestors_of(graph: &CommandGraph, command: &CommandNode) -> Vec<Arc<CommandNode>> {
    let mut ancestors = Vec::new();
    let mut reached = Arc::clone(&graph.root);
    for name in &command.path {
        ancestors.insert(0, Arc::clone(&reached));
        let Some(child) = reached
            .children
            .iter()
            .find(|child| child.name.as_deref() == Some(name.as_str()))
            .cloned()
        else {
            break;
        };
        reached = child;
    }
    ancestors
}

/// The epilogs a page of `command` ends with: its own first, then each ancestor's, the root's last.
pub(crate) fn epilogs_of(
    graph: &CommandGraph,
    command: &CommandNode,
) -> Result<Vec<String>, Error> {
    let mut epilogs = Vec::new();
    if let Some(epilog) = command_help(command)?.epilog {
        epilogs.push(epilog);
    }
    for ancestor in ancestors_of(graph, command) {
        if let Some(epilog) = command_help(&ancestor)?.epilog {
            epilogs.push(epilog);
        }
    }
    Ok(epilogs)
}

/// The help page of one routed Command, with no line terminator at either end. A stored help value
/// the descriptors cannot read is the read's own declaration fault.
pub(super) fn render_page(page: &HelpPage, context: &ViewContext) -> Result<String, Error> {
    let HelpPage {
        command,
        graph,
        variant,
    } = page;
    let path = path_of(graph, command);
    let help = command_help(command)?;
    let children: Vec<Arc<CommandNode>> = command
        .children
        .iter()
        .filter(|child| !child.hidden)
        .cloned()
        .collect();
    let any_visible_child = !children.is_empty();
    let locals = read_options(&command.options)?;
    let globals = read_options(&graph.globals)?;
    let detail_lines = help
        .details
        .as_deref()
        .map(|source| render_details(source, context))
        .unwrap_or_default();
    let listed = examples(&graph.name, &help, context);
    let extended = *variant == HelpVariant::Extended;
    let omitted = !extended && !(detail_lines.is_empty() && listed.is_empty());
    let folds = graph.root.children.is_empty();

    let mut blocks: Vec<Vec<String>> = vec![masthead(&path, command, context)];
    if extended {
        blocks.push(detail_lines);
    }
    blocks.push(usage(command, graph, &locals, any_visible_child, context));
    blocks.extend(commands(
        help.command_sections.as_deref(),
        &children,
        context,
    )?);
    blocks.push(arguments(command, any_visible_child, context)?);
    blocks.push(stdin_input(command, &path, context));
    blocks.extend(options(
        help.option_sections.as_deref(),
        &locals,
        &globals,
        folds,
        context,
    ));
    blocks.push(group_sentences(command, context));
    if extended {
        blocks.push(listed);
    }
    if let Some(route) = help_route(graph)? {
        blocks.push(hints(
            &route,
            (graph, command),
            any_visible_child,
            omitted,
            *variant,
            context,
        ));
    }
    for epilog in epilogs_of(graph, command)? {
        blocks.push(render_details(&epilog, context));
    }
    let text = blocks
        .into_iter()
        .filter(|block| !block.is_empty())
        .map(|block| block.join("\n"))
        .collect::<Vec<_>>()
        .join("\n\n");
    // On a terminal the page holds no tab, so a literal's tab expands from its line's start.
    Ok(if on_terminal(context) {
        context.expand_tabs(&text)
    } else {
        text
    })
}
