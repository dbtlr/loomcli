//! The manifest and the MCP tools an agent reads and calls, over a fixed roster of agents.
#![forbid(unsafe_code)]

mod roster;

use loomcli_core::{
    Application, Command, Content, Context, GroupCommand, Inputs, LogFields, NoInputs, ResultViews,
    RowView, RowViews, RowsResult, ValueResult, View, ViewContext, escape_control_characters,
};
use loomcli_plugins::color::color;
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{
    CommandExample as HelpExample, HELP_COMMAND, HelpCommandFacts,
};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::extension::{
    CommandExample, MANIFEST_COMMAND, ManifestCommandFacts,
};
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::mcp::extension::{
    MCP_COMMAND, MCP_INPUT, McpAnnotations, McpCommandFacts, McpInputFacts,
};
use loomcli_plugins::mcp::mcp;
use loomcli_plugins::verbose::verbose;
use loomcli_validators::{integer, text};

use crate::roster::{Agent, ROSTER, find_agent, in_role, lookup_failures};

const DEFAULT_PRIORITY: i64 = 2;

/// The hints every tool that only reads the roster carries.
fn read_only() -> McpAnnotations {
    McpAnnotations::new().open_world(false).read_only(true)
}

/// One agent per line, as `list` and `roster` print it.
fn agent_rows() -> RowViews<Agent> {
    RowViews::new().view(
        "text",
        RowView::new(|agent: &Agent, _, _| format!("{}  {}\n", agent.name, agent.role)),
    )
}

/// What `show` reads.
#[derive(Inputs)]
struct ShowInputs {
    /// The agent to show.
    #[argument]
    name: String,
}

/// A value result whose tool renders the formatter's `json` view, so a call carries the object as
/// structured content.
fn show() -> Command<ShowInputs, ValueResult<Agent>> {
    Command::new("show")
        .description("Show one agent.")
        .extend([
            MANIFEST_COMMAND.value(
                ManifestCommandFacts::new()
                    .details("Names are lowercase.")
                    .failures(lookup_failures()),
            ),
            HELP_COMMAND.value(
                HelpCommandFacts::new()
                    .details("Prints the agent, its role, and its open tasks.")
                    .examples(vec![HelpExample::new("show ada")]),
            ),
            MCP_COMMAND.value(McpCommandFacts::annotations(read_only()).view("json")),
        ])
        .inputs::<ShowInputs>()
        .result(ResultViews::new().view(
            "text",
            View::new(|agent: &Agent, _: &ViewContext| {
                format!("{}  {}  {} tasks\n", agent.name, agent.role, agent.tasks)
            }),
        ))
        .action(
            |context: Context<ShowInputs, ValueResult<Agent>>| async move {
                let Context {
                    inputs, out, log, ..
                } = context;
                log.debug(
                    "Looking up {name}.",
                    LogFields::new().field("name", &inputs.name),
                );
                out.results(find_agent(&inputs.name)?).await
            },
        )
}

/// What `list` and `team role count` read.
#[derive(Inputs)]
struct RoleInputs {
    /// The role to keep. Omit it for every agent.
    #[argument]
    role: Option<String>,
}

/// A rows result whose tool renders `json`, so a call's structured content is an array. A pipe
/// reads `jsonl`, and `ls` routes here while no projection advertises it.
fn list() -> Command<RoleInputs, RowsResult<Agent>> {
    Command::new("list")
        .description("List the agents, or those in one role.")
        .extend([MCP_COMMAND.value(McpCommandFacts::annotations(read_only()).view("json"))])
        .alias("ls")
        .inputs::<RoleInputs>()
        .rows(agent_rows().piped_view("jsonl"))
        .action(
            |context: Context<RoleInputs, RowsResult<Agent>>| async move {
                let rows = in_role(context.inputs.role.as_deref());
                context.out.results(rows).await
            },
        )
}

/// The former spelling of `list`, which opts in to no tool.
fn roster_command() -> Command<NoInputs, RowsResult<Agent>> {
    Command::new("roster")
        .deprecated("Use list instead.")
        .description("List the agents.")
        .rows(agent_rows())
        .action(|context: Context<NoInputs, RowsResult<Agent>>| async move {
            context.out.results(ROSTER.to_vec()).await
        })
}

/// The urgency of an assignment: urgent, or a priority, never both.
#[derive(Inputs)]
#[inputs(option_set, exclusive("urgent", "priority"))]
struct Priority {
    /// Set the priority, from 0 to 8.
    #[option(default = DEFAULT_PRIORITY.to_string(), validate = integer().min(0).max(8))]
    priority: i64,
    /// Mark the tasks urgent.
    #[option]
    urgent: bool,
}

/// What `assign` reads.
#[derive(Inputs)]
struct AssignInputs {
    /// The agent who takes the tasks.
    #[option]
    agent: String,
    /// A task to assign. Repeat it for several.
    // A task names work, so the empty string never names one.
    #[option(required, validate = text())]
    task: Vec<String>,
    /// The urgency options.
    #[inputs(flatten)]
    priority: Priority,
    /// Leave the level out of the answer.
    // Described for `--no-level`, so the tool's listing says to send false for it.
    #[option(polarity = "negative")]
    level: bool,
    /// Announce the assignment on stderr.
    // An announcement is for a person at the command line, so no tool call can ask for one.
    #[option(extensions = [MCP_INPUT.value(McpInputFacts::excluded())])]
    notify: bool,
}

/// Assign tasks to an agent.
fn assign() -> Command<AssignInputs> {
    Command::new("assign")
        .description("Assign tasks to an agent.")
        .extend([
            MANIFEST_COMMAND.value(ManifestCommandFacts::new().failures(lookup_failures())),
            MCP_COMMAND.value(McpCommandFacts::annotations(
                McpAnnotations::new().destructive(false).open_world(false),
            )),
        ])
        .inputs::<AssignInputs>()
        .action(|context: Context<AssignInputs>| async move {
            let Context {
                inputs, out, style, ..
            } = context;
            let agent = find_agent(&inputs.agent)?;
            let tasks = style.escape(&escape_control_characters(&inputs.task.join(", ")));
            let level = if !inputs.level {
                String::new()
            } else if inputs.priority.urgent {
                " as urgent".to_owned()
            } else {
                format!(" at priority {}", inputs.priority.priority)
            };
            out.print(&format!("Assigned {tasks} to {}{level}.", agent.name))
                .await?;
            if inputs.notify {
                out.info(&format!("Told {} about the tasks.", agent.name))
                    .await?;
            }
            Ok(())
        })
}

/// What `brief` reads.
#[derive(Inputs)]
struct BriefInputs {
    /// The brief to print. Omit it to read piped text.
    #[option(short = 'f', stdin)]
    file: Content,
}

/// A content option an agent names by path, and that a tool call cannot read from stdin.
fn brief() -> Command<BriefInputs> {
    Command::new("brief")
        .description("Print a brief for the team.")
        .extend([MCP_COMMAND.value(McpCommandFacts::annotations(read_only()))])
        .inputs::<BriefInputs>()
        .action(|context: Context<BriefInputs>| async move {
            let Context {
                inputs, out, style, ..
            } = context;
            let contents = inputs.file.text().await?;
            let contents = contents.strip_suffix('\n').unwrap_or(&contents);
            out.print(&style.escape(contents)).await
        })
}

/// What `team role count` reads.
#[derive(Inputs)]
struct CountInputs {
    /// The role to count. Omit it for every agent.
    #[argument]
    role: Option<String>,
}

/// `team role count` sits three levels below the root, so its tool name joins the path.
fn team() -> GroupCommand {
    let count = Command::new("count")
        .description("Count the agents in one role, or every agent.")
        .extend([MCP_COMMAND.value(McpCommandFacts::annotations(read_only()))])
        .inputs::<CountInputs>()
        .action(|context: Context<CountInputs>| async move {
            let count = in_role(context.inputs.role.as_deref()).len();
            context.out.print(&count.to_string()).await
        });
    let role = Command::new("role")
        .description("Report on roles.")
        .command(count);
    Command::new("team")
        .description("Report on the team.")
        .command(role)
}

/// A hidden Command routes and prints its own manifest, and opts in to no tool.
fn dump() -> Command {
    Command::new("dump")
        .description("Print the roster as one JSON line.")
        .hidden()
        .action(|context: Context| async move {
            let line = serde_json::to_string(&ROSTER)?;
            context.out.print(&line).await
        })
}

fn main() -> std::process::ExitCode {
    Application::new("agents")
        .plugins((
            help(),
            format(),
            manifest().short('M'),
            color(),
            verbose(),
            mcp(),
        ))
        .description("Assign work to a small roster of agents.")
        .version(env!("CARGO_PKG_VERSION"))
        .extend([
            MANIFEST_COMMAND.value(ManifestCommandFacts::new().examples([
                CommandExample::new("show ada"),
                CommandExample::new("list builder"),
            ])),
            MCP_COMMAND.value(McpCommandFacts::annotations(read_only())),
        ])
        .command(show())
        .command(list())
        .command(roster_command())
        .command(assign())
        .command(brief())
        .command(team())
        .command(dump())
        .action(|context: Context| async move {
            let names: Vec<&str> = ROSTER.iter().map(|agent| agent.name).collect();
            context.out.print(&names.join("\n")).await?;
            context.out.info(&format!("{} agents.", ROSTER.len())).await
        })
        .main()
}
