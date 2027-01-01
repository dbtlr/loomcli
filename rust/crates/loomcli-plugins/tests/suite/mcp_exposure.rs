//! Who may supply an option of a tool (docs/plugins/mcp.md#who-may-supply-an-option).
//! Acceptance plan:
//! - For an application's, a set's, and a plugin's options, compare `tools/list` with `tools/call`
//!   over no exposure, each exposure, and an exposure cleared by a later edit. The plugin owns a
//!   global option and a Command, and runs beside the formatter.
//! - Name a denied, a retired, an aliased, and an excluded key. Each is refused before the action.
//! - Omit each key and read the host's value. An excluded option reads its default instead.
//! - Read an option's values in order, and refuse a value or an exposure that cannot hold.
//! - Judge name collisions, required options, and groups at the build, and leave to the run what a
//!   source may fill, with a sentence that names who can supply the value.
//! - The command line, help, and a direct call read each option as declared.

use std::sync::Arc;

use loomcli_core::{
    Application, Arg, Command, Context, ExtensionValue, Inputs, InvocationOutcome,
    InvocationValues, InvokeOptions, NoInputs, NoResult, Opt, OptionSet, OptionTarget, Plugin,
    ProcessHandle, RunOptions, State,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{HELP_INPUT, HelpInputFacts};
use loomcli_plugins::help::help;
use loomcli_plugins::mcp::extension::{
    MCP_COMMAND, MCP_INPUT, McpCommandFacts, McpExposure, McpInputFacts,
};
use loomcli_plugins::mcp::mcp;
use loomcli_testing::{MockFields, mock_process};
use serde_json::{Value, json};

use crate::mcp_support::{Launch, Observed, call, called, launch, result_of, tool_named, tools_of};

fn opted() -> ExtensionValue<loomcli_core::CommandTarget> {
    MCP_COMMAND.value(McpCommandFacts::new())
}

fn exposed(exposure: McpExposure) -> ExtensionValue<OptionTarget> {
    MCP_INPUT.value(McpInputFacts::exposed(exposure))
}

fn excluded() -> ExtensionValue<OptionTarget> {
    MCP_INPUT.value(McpInputFacts::excluded())
}

/// The names one listed tool's schema holds, in order.
fn keys(tools: &[Value], name: &str) -> Vec<String> {
    let properties = &tool_named(tools, name).unwrap()["inputSchema"]["properties"];
    properties.as_object().unwrap().keys().cloned().collect()
}

fn refusal(tool: &str, key: &str) -> Value {
    json!({
        "content": [{
            "type": "text",
            "text": format!("Tool \"{tool}\" takes no argument \"{key}\". Use a property its input schema lists."),
        }],
        "isError": true,
    })
}

/// The sentence a failed call's failure form holds.
async fn failed_message<I, R, S: State>(
    app: &Application<I, R, S>,
    tool: &str,
    arguments: Value,
) -> String {
    let result = result_of(app, tool, Some(arguments)).await;
    assert_eq!(result["isError"], true, "{result}");
    let message = &result["structuredContent"]["failure"]["message"];
    message.as_str().unwrap().to_owned()
}

#[derive(Clone, Inputs)]
struct RegionGlobals {
    /// Choose a region.
    #[option(env = "KIT_REGION")]
    region: Option<String>,
}

/// A plugin that owns a global option and a Command, whose action reads the option by the name the
/// plugin declares.
fn region() -> Plugin<RegionGlobals> {
    let mark = Command::new("mark")
        .description("Mark the region.")
        .extend([opted()])
        .option("loud", Opt::boolean())
        .action(|ctx: Context| async move {
            let globals: RegionGlobals = ctx.globals()?;
            let region = globals.region.unwrap_or_else(|| "none".into());
            ctx.out.print(&format!("region={region}")).await
        });
    Plugin::new("@fixture/region")
        .options::<RegionGlobals>()
        .commands([mark])
}

/// Three options of a set, a typed one with a visible alias, one without CLI input, and one the
/// plugin excludes, each bound to a variable and holding a default.
fn selectors() -> OptionSet {
    OptionSet::new()
        .option(
            "connection",
            Opt::string()
                .description("The account to read with.")
                .env(["KIT_CONNECTION"])
                .visible_aliases(["account"]),
        )
        .option("workspace", Opt::string().cli(false).env(["KIT_WORKSPACE"]))
        .option(
            "token",
            Opt::string()
                .env(["KIT_TOKEN"])
                .default("unset")
                .extend([excluded()]),
        )
}

/// A tool that reports the set's values and the zone, and prints them.
fn reading(name: &str, set: &OptionSet, seen: &Observed) -> Command {
    let seen = seen.clone();
    Command::new(name)
        .extend([opted()])
        .options(set)
        .action(move |ctx: Context| {
            let seen = seen.clone();
            async move {
                let mut line = Vec::new();
                for name in ["connection", "workspace", "token", "zone"] {
                    let value: Option<String> = ctx.option(name)?;
                    line.push(format!("{name}={}", value.as_deref().unwrap_or("none")));
                }
                let line = line.join(" ");
                seen.report(line.clone());
                ctx.out.print(&line).await
            }
        })
}

/// One tool for each exposure of the set's options, and one whose edits are cleared again, beside
/// help, the formatter, and the plugin whose option the application renames and denies.
fn desk(seen: &Observed) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    let base = selectors();
    let stating = |set: &OptionSet, exposure: McpExposure| {
        set.with_options(|edits| {
            edits.named("connection").extend([exposed(exposure)]);
            edits.named("workspace").extend([exposed(exposure)]);
        })
    };
    let allowed = stating(&base, McpExposure::Allow);
    let denied = stating(&base, McpExposure::Deny);
    let cleared = stating(&denied, McpExposure::Inherit);
    let renamed = allowed.with_options(|edits| {
        edits.named("workspace").rename("space");
    });
    let app = Application::new("desk")
        .version("1.0.0")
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
        .command(reading("plain", &base, seen))
        .command(reading("allow", &allowed, seen))
        .command(reading("deny", &denied, seen))
        .command(reading("clear", &cleared, seen));
    app.command(
        Command::new("rename")
            .extend([opted()])
            .options(&renamed)
            .action(|ctx: Context| async move {
                let space: Option<String> = ctx.option("space")?;
                ctx.out.print(space.as_deref().unwrap_or("none")).await
            }),
    )
}

/// A plugin's global option and its Command's own options take each exposure, and a later edit
/// gives each back. The plugin runs beside the formatter, which adds to the same Command.
#[tokio::test]
async fn a_plugins_options_take_an_exposure_and_give_it_back() {
    let plugin = || {
        let regions = Command::new("regions")
            .extend([opted()])
            .option("area", Opt::string())
            .option("scope", Opt::string().cli(false))
            .action(|ctx: Context| async move {
                let region: Option<String> = ctx.option("region")?;
                let area: Option<String> = ctx.option("area")?;
                let scope: Option<String> = ctx.option("scope")?;
                let read = [region, area, scope].map(|value| value.unwrap_or("none".into()));
                ctx.out.print(&read.join("/")).await
            });
        Plugin::new("@fixture/regions")
            .options::<RegionGlobals>()
            .commands([regions])
    };
    let state = |plugin: Plugin<RegionGlobals>, [region, area, scope]: [McpExposure; 3]| {
        plugin.with_options(|edits| {
            edits.region.extend([exposed(region)]);
            edits.named("area").extend([exposed(area)]);
            edits.named("scope").extend([exposed(scope)]);
        })
    };
    use McpExposure::{Allow, Deny, Inherit};
    let closed = || state(plugin(), [Deny, Deny, Allow]);
    for (installed, listed) in [
        (plugin(), &["area", "region"][..]),
        (closed(), &["scope"][..]),
        (state(closed(), [Inherit; 3]), &["area", "region"][..]),
    ] {
        let app = Application::new("kit")
            .plugins((format(), mcp(), installed))
            .action(|_: Context| async { Ok(()) });
        assert_eq!(keys(&tools_of(&app).await, "regions"), listed);
        for (at, key) in ["region", "area", "scope"].into_iter().enumerate() {
            let result = result_of(&app, "regions", Some(json!({ key: "client" }))).await;
            if listed.contains(&key) {
                let mut read = ["none"; 3];
                read[at] = "client";
                assert_eq!(
                    result["content"][0]["text"],
                    format!("{}\n", read.join("/"))
                );
            } else {
                assert_eq!(result, refusal("regions", key));
            }
        }
    }
}

fn environment() -> Vec<(String, String)> {
    ["CONNECTION", "WORKSPACE", "TOKEN", "REGION"]
        .iter()
        .map(|name| {
            (
                format!("KIT_{name}"),
                format!("host-{}", name.to_lowercase()),
            )
        })
        .collect()
}

#[tokio::test]
async fn the_listing_and_the_call_take_the_same_keys_under_every_exposure() {
    let seen = Observed::default();
    let app = desk(&seen);
    let tools = tools_of(&app).await;
    let every = [
        "connection",
        "account",
        "workspace",
        "space",
        "token",
        "zone",
        "region",
        "format",
        "fields",
        "help",
        "loud",
    ];
    for (tool, listed) in [
        ("plain", &["connection"][..]),
        ("allow", &["connection", "workspace"][..]),
        ("deny", &[][..]),
        ("clear", &["connection"][..]),
        ("rename", &["connection", "space"][..]),
        ("mark", &["loud"][..]),
    ] {
        assert_eq!(keys(&tools, tool), listed, "{tool}");
        for key in every {
            let value = if key == "loud" {
                json!(true)
            } else {
                json!("x")
            };
            let result = result_of(&app, tool, Some(json!({ key: value }))).await;
            if listed.contains(&key) {
                assert_eq!(result["isError"], false, "{tool} {key} {result}");
            } else {
                assert_eq!(result, refusal(tool, key), "{tool} {key}");
            }
        }
    }
    // Each call the schema refused stopped before its action: one line per accepted key.
    assert_eq!(
        seen.lines(),
        [
            "connection=x workspace=none token=unset zone=none",
            "connection=x workspace=none token=unset zone=none",
            "connection=none workspace=x token=unset zone=none",
            "connection=x workspace=none token=unset zone=none",
        ]
    );
}

#[tokio::test]
async fn an_omitted_option_reads_the_hosts_value_and_an_excluded_one_its_default() {
    let seen = Observed::default();
    let mut session = launch(
        &desk(&seen),
        Launch {
            env: environment(),
            ..Launch::default()
        },
    );
    for (tool, arguments, text) in [
        (
            "deny",
            json!({}),
            "connection=host-connection workspace=host-workspace token=unset zone=host-region\n",
        ),
        (
            "allow",
            json!({ "connection": "mine", "workspace": "ours" }),
            "connection=mine workspace=ours token=unset zone=host-region\n",
        ),
        ("mark", json!({}), "region=host-region\n"),
    ] {
        session.send(&call(1, tool, Some(arguments)));
        let answer = session.next().await;
        assert_eq!(answer["result"]["content"][0]["text"], text, "{tool}");
    }
    session.close().await;
}

/// One command line of the desk, with its exit code, stdout, and stderr.
async fn typed(words: &[&str], env: &[(String, String)]) -> (u8, String, String) {
    let mut fields = MockFields::new().argv(words.to_vec());
    for (name, value) in env {
        fields = fields.env(name, value);
    }
    let process = mock_process(fields);
    let code = desk(&Observed::default())
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    (code.get(), process.stdout_text(), process.stderr_text())
}

#[tokio::test]
async fn the_command_line_help_and_a_direct_call_read_each_option_as_declared() {
    for spelling in ["--connection", "--account"] {
        assert_eq!(
            typed(&["deny", spelling, "a", "--zone", "z"], &[]).await,
            (
                0,
                "connection=a workspace=none token=unset zone=z\n".into(),
                String::new()
            )
        );
    }
    // The command line never takes an option without CLI input, and reads the excluded one's source.
    let (code, _, stderr) = typed(&["allow", "--workspace", "w"], &[]).await;
    assert_eq!(code, 2);
    assert!(
        stderr.contains(r#"Unknown option "--workspace""#),
        "{stderr}"
    );
    assert_eq!(
        typed(&["deny"], &environment()).await.1,
        "connection=host-connection workspace=host-workspace token=host-token zone=host-region\n"
    );
    let plain = typed(&["plain", "--help"], &[]).await.1;
    for tool in ["allow", "deny", "clear"] {
        let page = typed(&[tool, "--help"], &[]).await.1;
        assert_eq!(page.replace(&format!("desk {tool}"), "desk plain"), plain);
    }
    let outcome = desk(&Observed::default())
        .invoke(
            &["deny"],
            InvocationValues::new()
                .option("connection", "direct")
                .option("workspace", "direct")
                .option("token", "direct")
                .option("zone", "direct"),
            InvokeOptions::new(),
            Some(mock_process(MockFields::new())),
        )
        .await;
    let InvocationOutcome::Completed { output, .. } = outcome else {
        panic!("{outcome:?}")
    };
    assert_eq!(
        output,
        "connection=direct workspace=direct token=direct zone=direct\n"
    );
}

/// The schema one option's tool lists for it after these values, its declaration's and then one
/// edit for each of the others.
async fn listed_after(facts: Vec<McpInputFacts>) -> Value {
    let mut facts = facts.into_iter();
    let option = Opt::string().description("Core words.");
    let option = match facts.next() {
        None => option,
        Some(facts) => option.extend([MCP_INPUT.value(facts)]),
    };
    let mut set = OptionSet::new().option("name", option);
    for facts in facts {
        set = set.with_options(|edits| {
            edits.named("name").extend([MCP_INPUT.value(facts)]);
        });
    }
    let app = Application::new("kit").plugins([mcp()]).command(
        Command::new("show")
            .extend([opted()])
            .options(&set)
            .action(|_: Context| async { Ok(()) }),
    );
    let tools = tools_of(&app).await;
    let schema = &tool_named(&tools, "show").unwrap()["inputSchema"];
    schema["properties"]
        .get("name")
        .cloned()
        .unwrap_or_default()
}

#[tokio::test]
async fn the_last_description_and_the_last_exposure_win_and_one_exclusion_holds() {
    use McpExposure::{Allow, Deny, Inherit};
    let described = McpInputFacts::described;
    let exposed = McpInputFacts::exposed;
    let words = |text: &str| json!({ "type": "string", "description": text });
    for (values, expected) in [
        (vec![], words("Core words.")),
        (vec![described("One."), exposed(Deny)], Value::Null),
        (
            vec![described("One."), exposed(Deny), exposed(Inherit)],
            words("One."),
        ),
        (
            vec![described("One.").exposure(Deny), described("Two.")],
            Value::Null,
        ),
        (
            vec![
                described("One.").exposure(Deny),
                described("Two.").exposure(Allow),
            ],
            words("Two."),
        ),
        (
            vec![
                McpInputFacts::excluded(),
                described("Two."),
                exposed(Inherit),
            ],
            Value::Null,
        ),
        // The application excludes with one edit what a set allows.
        (vec![exposed(Allow), McpInputFacts::excluded()], Value::Null),
        // A later choice replaces the one that contradicts the exclusion.
        (
            vec![McpInputFacts::excluded(), exposed(Allow), exposed(Deny)],
            Value::Null,
        ),
    ] {
        assert_eq!(listed_after(values.clone()).await, expected, "{values:?}");
    }
}

/// The rule and the sentence of the fault that stops a build.
fn fault<I, R, S: State>(app: &Application<I, R, S>) -> (&'static str, String) {
    let fault = app.inspect().expect_err("a build fault");
    (
        fault.rule().map(|rule| rule.identity()).unwrap(),
        fault.sentence().to_owned(),
    )
}

/// What corrects the fault that stops a build.
fn correction<I, R, S: State>(app: &Application<I, R, S>) -> String {
    let fault = app.inspect().expect_err("a build fault");
    fault.correction().join(" ")
}

fn kit(command: Command) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    Application::new("kit").plugins([mcp()]).command(command)
}

/// An opted-in `login` Command that declares this set.
fn login(set: &OptionSet) -> Command {
    Command::new("login")
        .extend([opted()])
        .options(set)
        .action(|_: Context| async { Ok(()) })
}

#[test]
fn a_value_that_mixes_or_lacks_its_facts_is_rejected_where_it_is_carried() {
    let mut denied_exclusion = McpInputFacts::excluded();
    denied_exclusion.exposure = Some(McpExposure::Deny);
    let mut described_exclusion = McpInputFacts::described("Words.");
    described_exclusion.exclude = Some(true);
    let mut unexcluded = McpInputFacts::exposed(McpExposure::Deny);
    unexcluded.exclude = Some(false);
    for facts in [
        denied_exclusion,
        described_exclusion,
        unexcluded,
        McpInputFacts::default(),
    ] {
        let option = Opt::string().extend([MCP_INPUT.value(facts)]);
        let carried = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            Command::new("login").option("user", option)
        }));
        let message = carried
            .err()
            .and_then(|payload| payload.downcast_ref::<String>().cloned())
            .unwrap_or_default();
        assert!(
            message.contains("@loomcli/core/invalid-extension-value"),
            "{message}"
        );
        assert!(
            message.contains(
                "Supply a description, an exposure, or both, or exclude: true alone, because an excluded option has no property."
            ),
            "{message}"
        );
    }
}

const CONFLICT: &str = "@loomcli/plugins/mcp/exposure-conflict";
const EXCLUDED: &str = "@loomcli/plugins/mcp/required-input-excluded";

#[test]
fn an_allow_on_an_option_no_tool_lists_fails_the_build_of_an_opted_in_command_alone() {
    let allow = || exposed(McpExposure::Allow);
    let revived = OptionSet::new()
        .option("user", Opt::string().extend([excluded()]))
        .with_options(|edits| {
            edits.named("user").extend([allow()]);
        });
    for (set, sentence, corrected) in [
        (
            OptionSet::new().option("user", Opt::string().hidden().extend([allow()])),
            r#"allows option "user" to callers of its MCP tool and hides it."#,
            "Remove hidden from the option, or remove the exposure from its mcpInput value.",
        ),
        (
            OptionSet::new().option("user", Opt::string().control().extend([allow()])),
            r#"allows option "user" to callers of its MCP tool and makes it a control option."#,
            "Remove control from the option, or remove the exposure from its mcpInput value.",
        ),
        (
            revived,
            r#"excludes option "user" from its MCP tool and then allows it to callers of the tool."#,
            "Remove exclude from its mcpInput value, or remove the exposure stated after it.",
        ),
    ] {
        assert_eq!(
            fault(&kit(login(&set))),
            (CONFLICT, format!("Command \"login\" {sentence}"))
        );
        assert_eq!(correction(&kit(login(&set))), corrected);
        // A Command that is no tool makes no promise to a tool's caller.
        let local = Command::new("local")
            .options(&set)
            .action(|_: Context| async { Ok(()) });
        assert!(kit(local).inspect().is_ok(), "{sentence}");
    }
    // The conflict is reported ahead of the name the option would take from an argument.
    let both = Command::new("login")
        .extend([opted()])
        .argument("user", Arg::string())
        .option(
            "user",
            Opt::string().extend([MCP_INPUT.value(McpInputFacts::described("Who."))]),
        )
        .option("zone", Opt::string().hidden().extend([allow()]))
        .action(|_: Context| async { Ok(()) });
    assert_eq!(fault(&kit(both)).0, CONFLICT);
    let global = Application::new("kit")
        .plugins([mcp()])
        .global_option("zone", Opt::string().hidden().extend([allow()]))
        .command(login(&OptionSet::new()));
    assert_eq!(
        fault(&global).1,
        "Command \"login\" allows global option \"zone\" to callers of its MCP tool and hides it."
    );
}

#[test]
fn an_allowed_option_renamed_onto_an_argument_is_a_name_collision() {
    let set = OptionSet::new()
        .option(
            "workspace",
            Opt::string()
                .cli(false)
                .extend([exposed(McpExposure::Allow)]),
        )
        .with_options(|edits| {
            edits.named("workspace").rename("path");
        });
    let build = |set: &OptionSet| {
        kit(Command::new("read")
            .extend([opted()])
            .argument("path", Arg::string())
            .options(set)
            .action(|_: Context| async { Ok(()) }))
    };
    assert_eq!(
        fault(&build(&set)).0,
        "@loomcli/plugins/mcp/property-name-taken"
    );
    // A denied option is no property, so it takes no name from the argument.
    let denied = set.with_options(|edits| {
        edits
            .named("workspace")
            .extend([exposed(McpExposure::Deny)]);
    });
    assert!(build(&denied).inspect().is_ok());
}

#[tokio::test]
async fn a_command_that_never_opted_in_is_no_tool_whatever_its_options_allow() {
    let set = OptionSet::new().option("user", Opt::string().extend([exposed(McpExposure::Allow)]));
    let app = kit(Command::new("local")
        .options(&set)
        .action(|_: Context| async { Ok(()) }));
    assert!(tools_of(&app).await.is_empty());
    let answer = called(&app, "local", Some(json!({ "user": "a" }))).await;
    assert_eq!(
        answer["error"]["message"],
        "Unknown tool \"local\". Call tools/list for the tool names."
    );
}

fn denied() -> loomcli_core::StringOpt {
    Opt::string().extend([exposed(McpExposure::Deny)])
}

#[test]
fn a_required_value_nobody_can_supply_to_a_tool_fails_the_build() {
    let host = || Opt::string().cli(false);
    let three = || {
        OptionSet::new()
            .option("user", denied())
            .option("host", Opt::string())
            .option("port", Opt::string())
    };
    for (set, sentence, corrected) in [
        (
            OptionSet::new().option("user", denied().required()),
            r#"requires option "user" and denies it to callers of its MCP tool, and no source supplies it, which leaves every call without a value."#,
            "Make the option optional, bind a source, or let the tool's caller supply it.",
        ),
        (
            OptionSet::new()
                .option("user", denied())
                .option("host", denied())
                .one_required(&["user", "host"]),
            r#"requires one of options "user" and "host", denies "user" and "host" to callers of its MCP tool, and no source supplies them, which leaves every call without a value."#,
            "Bind a source for one of them, or let the tool's caller supply it.",
        ),
        (
            OptionSet::new()
                .option("user", denied())
                .option("host", host())
                .option("port", Opt::string().extend([excluded()]))
                .one_required(&["user", "host", "port"]),
            r#"requires one of options "user", "host", and "port", denies "user" to callers of its MCP tool, gives "host" no CLI input, excludes "port" from its MCP tool, and no source supplies them, which leaves every call without a value."#,
            "Bind a source for one of them, or let the tool's caller supply it.",
        ),
        (
            three().required_together(&["host", "user"]),
            r#"requires options "host" and "user" together and denies "user" to callers of its MCP tool, and no source supplies it, so a call that supplies the rest always fails."#,
            "Bind a source for \"user\", or let the tool's caller supply it.",
        ),
        (
            three().requires("port", &["host", "user"]),
            r#"makes option "port" require options "host" and "user" and denies "user" to callers of its MCP tool, and no source supplies it, so a call that supplies "port" always fails."#,
            "Bind a source for \"user\", or let the tool's caller supply it.",
        ),
        // A removal left the group one member.
        (
            three()
                .one_required(&["user", "host"])
                .with_options(|edits| edits.named("host").disable()),
            r#"requires option "user" and denies it to callers of its MCP tool, and no source supplies it, which leaves every call without a value."#,
            "Make the option optional, bind a source, or let the tool's caller supply it.",
        ),
        (
            OptionSet::new()
                .option("user", Opt::string().extend([excluded()]))
                .option("host", Opt::string())
                .one_required(&["user", "host"])
                .with_options(|edits| edits.named("host").disable()),
            r#"requires option "user" and excludes it from its MCP tool, which leaves every call without a value."#,
            "Make the option optional, or remove exclude from its mcpInput value.",
        ),
    ] {
        assert_eq!(
            fault(&kit(login(&set))),
            (EXCLUDED, format!("Command \"login\" {sentence}"))
        );
        assert_eq!(correction(&kit(login(&set))), corrected);
    }
}

/// A configuration source whose `KEY` extension links an option, and which holds no value.
fn source() -> Plugin {
    use loomcli_core::{ConfigurationSource, SourceContext};
    Plugin::new("@kit/source").source(ConfigurationSource::new(
        &KEY,
        |_: SourceContext<NoInputs>| async { Ok(std::collections::BTreeMap::new()) },
    ))
}

const KEY: loomcli_core::Extension<OptionTarget, String> =
    loomcli_core::Extension::new("@kit/source/key");

#[test]
fn a_value_a_source_might_supply_and_a_rule_that_cannot_apply_stay_with_the_run() {
    let required = || denied().required();
    // One call carries every value of a declaration.
    let beside = |value| {
        Opt::string()
            .required()
            .extend([exposed(McpExposure::Deny), value])
    };
    let keyed = || OptionSet::new().option("user", beside(KEY.value("user".into())));
    let described = HELP_INPUT.value(HelpInputFacts::placeholder("name"));
    for set in [
        OptionSet::new().option("user", required().env(["KIT_USER"])),
        OptionSet::new().option("user", required().hidden()),
        // The trigger has no value in any call, so the requirement never applies.
        OptionSet::new()
            .option("user", denied())
            .option("host", denied())
            .requires("user", &["host"]),
        // Every member is closed, so no call supplies the rest.
        OptionSet::new()
            .option("user", denied())
            .option("host", Opt::string().extend([excluded()]))
            .required_together(&["user", "host"]),
    ] {
        assert!(kit(login(&set)).inspect().is_ok());
    }
    let sourced = |set: &OptionSet| {
        Application::new("kit")
            .plugins((mcp(), source()))
            .command(login(set))
    };
    assert!(sourced(&keyed()).inspect().is_ok());
    // Without a source nothing reads the key, and help's facts bind none beside one.
    assert_eq!(fault(&kit(login(&keyed()))).0, EXCLUDED);
    let helped = OptionSet::new().option("user", beside(described));
    assert_eq!(fault(&sourced(&helped)).0, EXCLUDED);
}

#[tokio::test]
async fn a_missing_value_names_who_can_supply_it_in_this_call() {
    let allowed = Opt::string()
        .cli(false)
        .env(["KIT_WORKSPACE"])
        .required()
        .extend([exposed(McpExposure::Allow)]);
    let set = OptionSet::new()
        .option("connection", denied().required().env(["KIT_CONNECTION"]))
        .option("workspace", allowed)
        .option(
            "trace",
            Opt::string().required().hidden().env(["KIT_TRACE"]),
        )
        .option("user", denied().env(["KIT_USER"]))
        .option("profile", Opt::string())
        .one_required(&["user", "profile"]);
    let app = kit(login(&set));
    assert_eq!(
        failed_message(&app, "login", json!({})).await,
        r#"Option "connection" is required. Set "KIT_CONNECTION" in the environment.
Option "workspace" is required. Supply a value.
Option "trace" is required. Set "KIT_TRACE" in the environment.
One of options "user" and "profile" is required. Supply "profile".
The host can supply "user" through the "KIT_USER" environment variable."#
    );
    let tools = tools_of(&app).await;
    let schema = &tool_named(&tools, "login").unwrap()["inputSchema"];
    // The host may fill the allowed option, and a source the denied member of the group.
    assert_eq!(
        schema,
        &json!({
            "type": "object",
            "properties": { "workspace": { "type": "string" }, "profile": { "type": "string" } },
            "additionalProperties": false,
        })
    );
}

#[tokio::test]
async fn an_allowed_member_joins_the_groups_the_schema_states() {
    let set = OptionSet::new()
        .option("json", Opt::boolean())
        .option(
            "limit",
            Opt::string()
                .cli(false)
                .extend([exposed(McpExposure::Allow)]),
        )
        .exclusive(&["json", "limit"]);
    let app = kit(login(&set));
    let tools = tools_of(&app).await;
    assert_eq!(
        tool_named(&tools, "login").unwrap()["inputSchema"]["allOf"],
        json!([{ "not": { "allOf": [
            { "properties": { "json": { "const": true } }, "required": ["json"] },
            { "required": ["limit"] },
        ] } }])
    );
    assert_eq!(
        failed_message(&app, "login", json!({ "json": true, "limit": "5" })).await,
        r#"Options "json" and "limit" cannot be used together. Supply only one of them."#
    );
}

#[tokio::test]
async fn an_allowed_content_list_lists_no_minimum_the_host_may_fill() {
    let files = |variable: &str| {
        Opt::content()
            .multiple()
            .cli(false)
            .env([variable])
            .env_delimiter(",")
            .extend([exposed(McpExposure::Allow)])
    };
    let set = OptionSet::new()
        .option("file", files("KIT_FILE").required())
        .option("pair", files("KIT_PAIR").min(2));
    let tools = tools_of(&kit(login(&set))).await;
    let schema = &tool_named(&tools, "login").unwrap()["inputSchema"];
    assert_eq!(schema["properties"]["file"]["minItems"], 0);
    assert_eq!(schema["properties"]["pair"]["minItems"], 2);
    assert!(schema.get("required").is_none());
}
