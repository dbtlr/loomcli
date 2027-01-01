//! The application: one option set, edited for each Command's callers.

use loomcli_core::{
    Application, Command, Context, EditOptions, ExtensionValue, GroupApplication, Inputs,
    OptionSetInputs,
};
use loomcli_plugins::help::help;
use loomcli_plugins::mcp::extension::{
    MCP_COMMAND, MCP_INPUT, McpAnnotations, McpCommandFacts, McpExposure, McpInputFacts,
};
use loomcli_plugins::mcp::mcp;

use crate::service::{self, Ticket};

/// The two selectors as an operator would type them. Each Command edits them for its callers.
#[derive(Inputs)]
#[inputs(option_set)]
struct Selectors {
    /// The connection profile to read with.
    #[option(env = "DESK_CONNECTION")]
    connection: String,
    /// The workspace to read: inbox or archive-2026. All of them by default.
    #[option(env = "DESK_WORKSPACE")]
    workspace: Option<String>,
}

// A tool only reads the fake service, which lives in this process.
fn tool() -> [ExtensionValue<loomcli_core::CommandTarget>; 1] {
    let annotations = McpAnnotations::new().open_world(false).read_only(true);
    [MCP_COMMAND.value(McpCommandFacts::annotations(annotations))]
}

fn lines(tickets: &[Ticket]) -> String {
    tickets
        .iter()
        .map(|ticket| format!("{}\t{}\t{}", ticket.id, ticket.subject, ticket.workspace))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Builds the application without running it.
pub(crate) fn application() -> GroupApplication {
    // Case 1: the command line cannot name the connection, and the tool inherits that.
    // `disable()` removes the workspace, so no route supplies it.
    let list = Command::new("list")
        .description("List every ticket.")
        .extend(tool())
        .options(&Selectors::with_options(|edits| {
            edits.connection.cli(false);
            edits.workspace.disable();
        }))
        .action(|context: Context| async move {
            let connection: Option<String> = context.option("connection")?;
            let tickets = service::open(connection.as_deref())?.read(None)?;
            context.out.print(&lines(&tickets)).await
        });

    // Case 2: a tool's caller alone may choose the workspace, under the public name `folder`.
    let browse = Command::new("browse")
        .description("List the tickets of one folder, or of all of them.")
        .extend(tool())
        .options(&Selectors::with_options(|edits| {
            edits.connection.cli(false);
            edits
                .workspace
                .cli(false)
                .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Allow))])
                .rename("folder");
        }))
        .action(|context: Context| async move {
            let connection: Option<String> = context.option("connection")?;
            let folder: Option<String> = context.option("folder")?;
            let tickets = service::open(connection.as_deref())?.read(folder.as_deref())?;
            context.out.print(&lines(&tickets)).await
        });

    // Case 3: the command line alone may choose the connection.
    // The workspace is excluded from the tool, so a call never reads DESK_WORKSPACE.
    let review = Command::new("review")
        .description("List the tickets for a review.")
        .extend(tool())
        .options(&Selectors::with_options(|edits| {
            edits
                .connection
                .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Deny))]);
            edits
                .workspace
                .extend([MCP_INPUT.value(McpInputFacts::excluded())]);
        }))
        .action(|context: Context| async move {
            let connection: Option<String> = context.option("connection")?;
            let workspace: Option<String> = context.option("workspace")?;
            let tickets = service::open(connection.as_deref())?.read(workspace.as_deref())?;
            context.out.print(&lines(&tickets)).await
        });

    // No `MCP_COMMAND`: this Command is no tool, whatever its options would allow.
    let count = Command::new("count")
        .description("Count the tickets.")
        .options(&Selectors::option_set())
        .action(|context: Context| async move {
            let connection: Option<String> = context.option("connection")?;
            let workspace: Option<String> = context.option("workspace")?;
            let tickets = service::open(connection.as_deref())?.read(workspace.as_deref())?;
            context.out.print(&tickets.len().to_string()).await
        });

    Application::new("desk")
        .description("Read support tickets.")
        .version("1.0.0")
        .plugins((help(), mcp()))
        .command(list)
        .command(browse)
        .command(review)
        .command(count)
}
