//! An application whose MCP tools offer their callers other options than its command line offers an
//! operator.

use loomcli_core::{
    Application, CommandTarget, Context, ExtensionValue, Inputs, Opt, OptionSet, OptionTarget,
    Plugin,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::mcp::extension::{
    MCP_COMMAND, MCP_INPUT, McpCommandFacts, McpExposure, McpInputFacts,
};
use loomcli_plugins::mcp::mcp;

#[derive(Clone, Inputs)]
struct RegionGlobals {
    /// Choose a region.
    #[option(env = "EXPOSURE_REGION")]
    region: Option<String>,
}

/// A plugin whose global option the application renames and denies to a tool's caller.
fn region() -> Plugin<RegionGlobals> {
    Plugin::new("@fixture/region").options::<RegionGlobals>()
}

fn tool() -> ExtensionValue<CommandTarget> {
    MCP_COMMAND.value(McpCommandFacts::new())
}

fn exposed(exposure: McpExposure) -> ExtensionValue<OptionTarget> {
    MCP_INPUT.value(McpInputFacts::exposed(exposure))
}

fn selectors() -> OptionSet {
    OptionSet::new()
        .option(
            "connection",
            Opt::string()
                .description("The account to read with.")
                .env(["EXPOSURE_CONNECTION"])
                .required()
                .visible_aliases(["account"])
                .extend([
                    MCP_INPUT.value(McpInputFacts::described("Ask the operator which account."))
                ]),
        )
        .option(
            "workspace",
            Opt::string()
                .cli(false)
                .description("The workspace to read.")
                .extend([exposed(McpExposure::Allow)]),
        )
        .option(
            "token",
            Opt::string()
                .description("The access token.")
                .env(["EXPOSURE_TOKEN"])
                .extend([MCP_INPUT.value(McpInputFacts::excluded())]),
        )
}

/// The set with one option's exposure edited.
fn stating(set: &OptionSet, name: &str, exposure: McpExposure) -> OptionSet {
    set.with_options(|edits| {
        edits.named(name).extend([exposed(exposure)]);
    })
}

/// Prints one line per option, as `<name>=<value or none>`.
async fn print_each(context: &Context, names: &[&str]) -> Result<(), loomcli_core::Error> {
    let mut lines = Vec::new();
    for name in names {
        let value = match *name {
            "json" => context.option::<bool>(name)?.to_string(),
            _ => context
                .option::<Option<String>>(name)?
                .unwrap_or_else(|| "none".into()),
        };
        lines.push(format!("{name}={value}"));
    }
    context.out.print(&lines.join("\n")).await
}

async fn read(context: Context) -> Result<(), loomcli_core::Error> {
    print_each(&context, &["connection", "workspace", "token", "zone"]).await
}

async fn read_groups(context: Context) -> Result<(), loomcli_core::Error> {
    print_each(&context, &["user", "profile", "json", "limit", "zone"]).await
}

fn main() -> std::process::ExitCode {
    use loomcli_core::Command;
    let base = selectors();
    let denied = stating(&base, "connection", McpExposure::Deny);
    Application::new("exposure")
        .version("1.0.0")
        .description("Show who may supply an option.")
        .plugins((
            help(),
            format(),
            mcp(),
            region().with_options(|edits| {
                edits
                    .region
                    .rename("zone")
                    .extend([exposed(McpExposure::Deny)]);
            }),
        ))
        .command(
            Command::new("inherit")
                .description("Follow the command line.")
                .extend([tool()])
                .options(&stating(&base, "workspace", McpExposure::Inherit))
                .action(read),
        )
        .command(
            Command::new("deny")
                .description("Keep the connection for the host.")
                .extend([tool()])
                .options(&denied)
                .action(read),
        )
        .command(
            Command::new("back")
                .description("Give the connection back to the caller.")
                .extend([tool()])
                .options(&stating(&denied, "connection", McpExposure::Inherit))
                .action(read),
        )
        .command(
            Command::new("groups")
                .description("Read options in groups.")
                .extend([tool()])
                .option(
                    "user",
                    Opt::string()
                        .description("The user to read as.")
                        .env(["EXPOSURE_USER"])
                        .extend([exposed(McpExposure::Deny)]),
                )
                .option(
                    "profile",
                    Opt::string().description("The profile to read with."),
                )
                .option("json", Opt::boolean().description("Read JSON."))
                .option(
                    "limit",
                    Opt::string()
                        .cli(false)
                        .description("The most items to read.")
                        .extend([exposed(McpExposure::Allow)]),
                )
                .one_required(&["user", "profile"])
                .exclusive(&["json", "limit"])
                .action(read_groups),
        )
        .command(
            Command::new("local")
                .description("Read from the command line alone.")
                .options(&base)
                .action(read),
        )
        .main()
}
