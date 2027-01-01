//! What each route to a tool's options reaches (docs/plugins/mcp.md#who-may-supply-an-option).
//! Acceptance plan:
//! - Removal. A removed option is on no tool's schema and no command line, and the server's variable
//!   reaches neither, beside a denied option and an excluded one that the command line still takes.
//! - Refusals. A refused tool call and a refused command line load no provider, whichever way the
//!   option is closed to that caller.

#![allow(clippy::unwrap_used)]

use std::sync::{Arc, Mutex};

use loomcli_core::{
    Application, Command, Context, Error, GroupApplication, Inputs, Opt, OptionSet, Plugin,
    Provider, ProviderContext,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::mcp::extension::{
    MCP_COMMAND, MCP_INPUT, McpCommandFacts, McpExposure, McpInputFacts,
};
use loomcli_plugins::mcp::mcp;
use loomcli_testing::MockFields;
use serde_json::{Value, json};

use crate::help_support::{Outcome, run_with};
use crate::mcp_support::{Launch, call, launch, tools_of};

/// Each load of the provider the tool needs.
type Loads = Arc<Mutex<Vec<&'static str>>>;

fn ledger(loads: &Loads) -> Provider<String> {
    let loads = Arc::clone(loads);
    Provider::new("ledger", move |_: ProviderContext| {
        loads.lock().unwrap().push("ledger");
        async { Ok::<_, Error>("open".to_owned()) }
    })
}

const ENV: [(&str, &str); 4] = [
    ("SHOP_AISLE", "host"),
    ("SHOP_BIN", "host"),
    ("SHOP_SHELF", "host"),
    ("SHOP_TILL", "host"),
];

fn stock() -> OptionSet {
    OptionSet::new()
        .option("aisle", Opt::string().env(["SHOP_AISLE"]))
        .option("bin", Opt::string().env(["SHOP_BIN"]))
        .option("shelf", Opt::string().env(["SHOP_SHELF"]))
}

#[derive(Inputs)]
struct TillOptions {
    /// The till to use.
    #[option(env = "SHOP_TILL")]
    till: Option<String>,
}

/// A plugin that owns a global option and a Command, installed beside the formatter. The
/// application removes the option.
fn tills() -> Plugin<TillOptions> {
    let tills = Command::new("tills")
        .extend([MCP_COMMAND.value(McpCommandFacts::new())])
        .action(|ctx: Context| async move {
            let globals: TillOptions = ctx.globals()?;
            ctx.out
                .print(globals.till.as_deref().unwrap_or("none"))
                .await
        });
    Plugin::new("@fixture/tills")
        .options::<TillOptions>()
        .commands([tills])
}

fn shop(loads: &Loads) -> GroupApplication {
    let provider = ledger(loads);
    let count = Command::new("count")
        .extend([MCP_COMMAND.value(McpCommandFacts::new())])
        .uses([&provider])
        .options(&stock().with_options(|edits| {
            edits.named("aisle").disable();
            edits
                .named("bin")
                .extend([MCP_INPUT.value(McpInputFacts::excluded())]);
            edits
                .named("shelf")
                .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Deny))]);
        }))
        .action(move |ctx: Context| {
            let provider = provider.clone();
            async move {
                let ledger = ctx.provided(&provider)?;
                let bin: Option<String> = ctx.option("bin")?;
                let shelf: Option<String> = ctx.option("shelf")?;
                let read = [bin, shelf].map(|value| value.unwrap_or("none".into()));
                ctx.out
                    .print(&format!("{}/{}", ledger.as_str(), read.join("/")))
                    .await
            }
        });
    Application::new("shop")
        .version("1.0.0")
        .plugins((
            help(),
            format(),
            mcp(),
            tills().with_options(|edits| edits.till.disable()),
        ))
        .command(count)
}

fn environment() -> Vec<(String, String)> {
    ENV.iter()
        .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
        .collect()
}

/// One tool call's result, from a server whose environment sets every variable.
async fn asked(app: &GroupApplication, tool: &str, arguments: Value) -> Value {
    let mut session = launch(
        app,
        Launch {
            env: environment(),
            ..Launch::default()
        },
    );
    session.send(&call(1, tool, Some(arguments)));
    let answer = session.next().await;
    session.close().await;
    answer["result"].clone()
}

/// One command line, with every variable set.
async fn typed(app: &GroupApplication, words: &[&str]) -> Outcome {
    let mut fields = MockFields::new().argv(words.iter().copied());
    for (name, value) in ENV {
        fields = fields.env(name, value);
    }
    run_with(app, fields, None).await.0
}

fn unknown(spelling: &str, command: &str) -> String {
    format!(
        "shop: Unknown option \"{spelling}\". Supply a declared option; prefix a hyphenated path with \"./\".\nRun \"shop {command} --help\" to see the usage.\n"
    )
}

#[tokio::test]
async fn a_removed_option_is_on_no_route_beside_denied_and_excluded_ones_the_command_line_takes() {
    let app = shop(&Loads::default());
    for tool in tools_of(&app).await {
        assert_eq!(tool["inputSchema"]["properties"], json!({}), "{tool}");
    }
    for (tool, text) in [("count", "open/none/host\n"), ("tills", "none\n")] {
        let result = asked(&app, tool, json!({})).await;
        assert_eq!(result["content"][0]["text"], text, "{tool}");
        assert_eq!(result["isError"], false, "{tool}");
    }
    for (words, stdout) in [
        (
            &["count", "--bin", "typed", "--shelf", "typed"][..],
            "open/typed/typed\n",
        ),
        (&["count"][..], "open/host/host\n"),
        (&["tills"][..], "none\n"),
    ] {
        let outcome = typed(&app, words).await;
        assert_eq!((outcome.status, outcome.stdout.as_str()), (0, stdout));
    }
}

#[tokio::test]
async fn a_refused_tool_call_loads_no_provider() {
    let loads = Loads::default();
    let app = shop(&loads);
    for key in ["aisle", "bin", "shelf", "till"] {
        let result = asked(&app, "count", json!({ key: "client" })).await;
        assert_eq!(
            result["content"][0]["text"],
            format!(
                "Tool \"count\" takes no argument \"{key}\". Use a property its input schema lists."
            ),
        );
        assert_eq!(result["isError"], true, "{key}");
    }
    assert!(loads.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_refused_command_line_loads_no_provider() {
    let loads = Loads::default();
    let app = shop(&loads);
    for spelling in ["--aisle", "--till"] {
        let outcome = typed(&app, &["count", spelling, "typed"]).await;
        assert_eq!(
            (outcome.status, outcome.stderr),
            (2, unknown(spelling, "count"))
        );
    }
    assert!(loads.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_tool_only_option_on_the_command_line_loads_no_provider() {
    let loads = Loads::default();
    let provider = ledger(&loads);
    let count = Command::new("count")
        .extend([MCP_COMMAND.value(McpCommandFacts::new())])
        .uses([&provider])
        .options(&stock().with_options(|edits| {
            edits
                .named("shelf")
                .cli(false)
                .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Allow))])
                .rename("rack");
        }))
        .action(move |ctx: Context| {
            let provider = provider.clone();
            async move {
                let ledger = ctx.provided(&provider)?;
                let rack: Option<String> = ctx.option("rack")?;
                ctx.out
                    .print(&format!(
                        "{}/{}",
                        ledger.as_str(),
                        rack.as_deref().unwrap_or("none")
                    ))
                    .await
            }
        });
    let app = Application::new("shop")
        .version("1.0.0")
        .plugins((help(), mcp()))
        .command(count);
    for spelling in ["--rack", "--shelf"] {
        let outcome = typed(&app, &["count", spelling, "typed"]).await;
        assert_eq!(
            (outcome.status, outcome.stderr),
            (2, unknown(spelling, "count"))
        );
    }
    assert!(loads.lock().unwrap().is_empty());
    let result = asked(&app, "count", json!({ "rack": "client" })).await;
    assert_eq!(result["content"][0]["text"], "open/client\n");
    assert_eq!(*loads.lock().unwrap(), ["ledger"]);
}
