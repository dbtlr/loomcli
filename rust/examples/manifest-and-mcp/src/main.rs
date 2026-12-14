//! Expose one validated command through the manifest and MCP: `--length` is bounded once, and the CLI, the manifest, and the MCP tool all read that bound.

use loomcli_core::{Application, Context, Inputs, Outcome};
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::mcp::extension::{MCP_COMMAND, McpAnnotations, McpCommandFacts};
use loomcli_plugins::mcp::mcp;
use loomcli_validators::integer;

/// What the ruler reads.
#[derive(Inputs)]
struct RulerInputs {
    /// How many dashes to print.
    #[option(validate = integer().min(1).max(20))]
    length: i64,
}

async fn draw(context: Context<RulerInputs>) -> Outcome {
    let length = usize::try_from(context.inputs.length)?;
    context.out.print(&"-".repeat(length)).await
}

fn main() -> std::process::ExitCode {
    Application::new("ruler")
        .description("Print a ruler of dashes.")
        .version("1.0.0")
        // The root Command is the tool: it is read-only and touches nothing outside the process.
        .extend([MCP_COMMAND.value(McpCommandFacts::annotations(
            McpAnnotations::new().open_world(false).read_only(true),
        ))])
        .plugins((manifest(), mcp()))
        .inputs::<RulerInputs>()
        .action(draw)
        .main()
}
