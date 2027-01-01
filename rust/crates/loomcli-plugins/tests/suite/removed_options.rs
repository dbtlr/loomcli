//! First-party plugins without one of their options, over
//! `docs/core/plugin-contract.md#a-removed-option`, `docs/plugins/help.md#help-variants`, and
//! `docs/plugins/config.md`.
//!
//! - The formatter without `fields`, beside an application's and another plugin's option of that
//!   name, and without `format`.
//! - Help without its option: the help Command is the route each hint names, in every listing and on
//!   a held error, and no hint is left without it. A replacement marks its own Command.
//! - A group of one member, as help, the man page, and the manifest state it.
//! - Each plugin whose sentences or spawned commands name an option, without that option.
//! - A run-wide control removed from its plugin leaves the run as it is without the option.

use std::sync::Arc;

use loomcli_core::{
    AnyPlugin, Application, Command, Context, Group, InvocationOutcome, InvocationValues,
    InvokeOptions, NoInputs, NoResult, Opt, OptionSet, Plugin, RowViews, RowsResult, WithOptions,
};
use loomcli_plugins::completion::completion;
use loomcli_plugins::config::{ConfigurationSettings, Strict, configuration};
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{CommandExample, HELP_COMMAND, HelpCommandFacts};
use loomcli_plugins::help::help;
use loomcli_plugins::help::views::{HelpPage, HelpVariant, help_page};
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::manpage::test_support::man_pages;
use loomcli_plugins::suggestions::suggestions;
use loomcli_testing::{MockFields, ProgramAnswer};
use loomcli_validators::one_of;
use serde_json::{Value, json};

use crate::help_support::{Outcome, run, run_with};

type App = Application<NoInputs, NoResult, Group>;

fn hints(outcome: &Outcome) -> Vec<&str> {
    outcome
        .stdout
        .lines()
        .chain(outcome.stderr.lines())
        .filter(|line| line.starts_with("Run "))
        .collect()
}

// The formatter.

/// Two notes, kept to those whose title holds the `fields` text another option supplies.
fn list() -> Command<NoInputs, RowsResult<Value>> {
    Command::new("list")
        .rows(RowViews::<Value>::new().view(
            "text",
            loomcli_core::View::new(|rows: &[Value], _: &loomcli_core::ViewContext| {
                format!("{}\n", rows.len())
            }),
        ))
        .action(|ctx: Context<NoInputs, RowsResult<Value>>| async move {
            let text: Option<String> = ctx.option("fields")?;
            let rows = ["Groceries", "Ideas"]
                .into_iter()
                .filter(|title| text.as_ref().is_none_or(|text| title.contains(text)))
                .map(|title| json!({ "id": title.len(), "title": title }))
                .collect::<Vec<_>>();
            ctx.out.results(rows).await
        })
}

/// A plugin with a global option and a Command of its own, which meets the formatter on each.
fn notes_plugin() -> Plugin {
    Plugin::new("@acme/notes")
        .option("trace", Opt::boolean())
        .commands([list()])
        .on_command_attach(|command| {
            if command.name() == Some("list") {
                command.option("fields", Opt::string())?;
            }
            Ok(())
        })
}

#[tokio::test]
async fn the_formatter_encodes_without_fields_and_ignores_the_option_that_took_its_name() {
    let without = || format().with_options(|edits| edits.named("fields").disable());
    let app = Application::new("notes").plugins([notes_plugin().into(), without()]);
    let all = "[{\"id\":9,\"title\":\"Groceries\"},{\"id\":5,\"title\":\"Ideas\"}]";
    let lines = "{\"id\":9,\"title\":\"Groceries\"}\n{\"id\":5,\"title\":\"Ideas\"}\n";
    let json = run(&app, &["list", "--format", "json"]).await;
    let value: Value = serde_json::from_str(&json.stdout).unwrap();
    assert_eq!(value.to_string(), all);
    assert_eq!(
        run(&app, &["list", "--format", "jsonl"]).await.stdout,
        lines
    );
    // The option is the application's: it filters rows, and selects no column.
    let kept = run(
        &app,
        &["--trace", "list", "--fields", "Gro", "--format", "jsonl"],
    )
    .await;
    assert_eq!(kept.stdout, "{\"id\":9,\"title\":\"Groceries\"}\n");
    assert_eq!(kept.stderr, "");
    assert_eq!(run(&app, &["list", "--fields", "id"]).await.stdout, "0\n");

    // Nobody claims the key.
    let show = Command::new("show")
        .rows(RowViews::<Value>::new().view(
            "text",
            loomcli_core::View::new(|_: &[Value], _: &loomcli_core::ViewContext| String::new()),
        ))
        .action(|ctx: Context<NoInputs, RowsResult<Value>>| async move {
            ctx.out.results(Vec::<Value>::new()).await
        });
    let app = Application::new("notes")
        .plugins([without(), help().into()])
        .command(show);
    let refused = run(&app, &["show", "--format", "json", "--fields", "id"]).await;
    assert_eq!(refused.status, 2);
    assert!(
        refused.stderr.contains("Unknown option \\\"--fields\\\""),
        "{}",
        refused.stderr
    );
    let page = run(&app, &["show", "--help"]).await;
    assert!(!page.stdout.contains("fields"), "{}", page.stdout);
}

#[tokio::test]
async fn a_selection_never_names_a_format_option_that_is_gone() {
    let app = Application::new("notes")
        .plugins([format().with_options(|edits| edits.named("format").disable())])
        .command(
            Command::new("list")
                .rows(RowViews::<Value>::new().view(
                    "text",
                    loomcli_core::View::new(|_: &[Value], _: &loomcli_core::ViewContext| {
                        String::new()
                    }),
                ))
                .action(|ctx: Context<NoInputs, RowsResult<Value>>| async move {
                    ctx.out.results(Vec::<Value>::new()).await
                }),
        );
    let typed = run(&app, &["list", "--fields", "id"]).await;
    assert_eq!(
        typed.stderr,
        "notes: Option \"--fields\" applies only to the json and jsonl output the formatter provides. Remove the option.\n"
    );
    let values = InvocationValues::new().option("fields", "id");
    let outcome = app
        .invoke(&["list"], values, InvokeOptions::new(), None)
        .await;
    let InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("the call fails")
    };
    let text = loomcli_core::FailureFacts::message(failure.failure().unwrap()).to_owned();
    assert!(text.ends_with("Remove the option."), "{text}");
}

// Help.

fn kit(plugins: Vec<AnyPlugin>) -> App {
    let facts = HelpCommandFacts::new()
        .details("Read the report.")
        .examples([CommandExample::new("report")]);
    Application::new("kit")
        .plugins(plugins)
        .command(
            Command::new("report")
                .option("layout", Opt::string().validate(one_of(["wide", "narrow"])))
                .extend([HELP_COMMAND.value(facts)])
                .command(Command::new("send").action(|_: Context| async { Ok(()) }))
                .action(|_: Context| async { Ok(()) }),
        )
        .command(
            Command::new("box").command(Command::new("open").action(|_: Context| async { Ok(()) })),
        )
        .command(Command::new("page").action(|ctx: Context| async move {
            let report = Arc::clone(ctx.graph.command(&["report"]).unwrap());
            let page = HelpPage::new(report, Arc::clone(&ctx.graph), HelpVariant::Compact);
            ctx.out.render(&page, &help_page()).await
        }))
}

fn without_option(command: bool) -> AnyPlugin {
    help()
        .command(command)
        .with_options(|edits| edits.named("help").disable())
}

#[tokio::test]
async fn each_hint_names_the_help_command_once_the_option_is_gone() {
    let app = kit(vec![without_option(true), suggestions().into()]);
    for (argv, hint) in [
        (&["help"][..], "Run kit help <command> for command details."),
        (
            &["help", "report"],
            "Run kit help report <command> for command details.",
        ),
        (
            &["help", "box"],
            "Run kit help box <command> for command details.",
        ),
    ] {
        let page = run(&app, argv).await;
        assert_eq!(page.status, 0, "{}", page.stderr);
        assert_eq!(hints(&page), [hint]);
        assert!(!page.stdout.contains("--help"), "{}", page.stdout);
    }
    assert_eq!(
        hints(&run(&app, &["page"]).await),
        [
            "Run kit help report <command> for command details.",
            "Run kit help report for details and examples.",
        ]
    );
    for (argv, hint) in [
        (&["--help"][..], "Run \"kit help\" to see the usage."),
        (&["nope"], "Run \"kit help\" to see the usage."),
        (&["box"], "Run \"kit help box\" to see the usage."),
        (
            &["box", "open", "-h"],
            "Run \"kit help box open\" to see the usage.",
        ),
        (
            &["report", "--layout", "tall"],
            "Run \"kit help report\" to see the usage.",
        ),
        (&["help", "--bogus"], "Run \"kit help\" to see the usage."),
    ] {
        let failed = run(&app, argv).await;
        assert_eq!(failed.status, 2, "{argv:?}");
        assert_eq!(hints(&failed), [hint], "{argv:?}");
        assert!(
            !failed.stderr.contains("Did you mean \"--help\""),
            "{}",
            failed.stderr
        );
    }
    // A hidden or unspelled option is no route either, and the option wins while it has a spelling.
    let closed = help().command(true).with_options(|edits| {
        edits.named("help").cli(false);
    });
    let failed = run(&kit(vec![closed]), &["box"]).await;
    assert_eq!(hints(&failed), ["Run \"kit help box\" to see the usage."]);
    let failed = run(&kit(vec![help().command(true).into()]), &["box"]).await;
    assert_eq!(hints(&failed), ["Run \"kit box --help\" to see the usage."]);
}

#[tokio::test]
async fn no_hint_is_left_when_neither_route_is_there() {
    let app = kit(vec![without_option(false)]);
    for argv in [&["page"][..], &["box"], &["report", "--help"]] {
        assert_eq!(hints(&run(&app, argv).await), Vec::<&str>::new());
    }
    // Another owner's Boolean `help` is the last resort of the page alone.
    let plain = Plugin::new("@acme/plain").option("help", Opt::boolean());
    let named = kit(vec![without_option(false), plain.into()]);
    assert_eq!(
        hints(&run(&named, &["page"]).await),
        [
            "Run kit report <command> --help for command details.",
            "Run kit report --help for details and examples.",
        ]
    );
    assert_eq!(hints(&run(&named, &["box"]).await), Vec::<&str>::new());
}

#[tokio::test]
async fn a_replacement_marks_its_own_visible_command() {
    let guide = |hidden: bool| {
        let command = Command::new("guide");
        let command = if hidden {
            command.hidden()
        } else {
            command.description("Read on.")
        };
        let command = command
            .extend([HELP_COMMAND.value(HelpCommandFacts::new().opens_help())])
            .action(|_: Context| async { Ok(()) });
        Plugin::new("@acme/guide").commands([command])
    };
    let page = run(&kit(vec![guide(false).into()]), &["page"]).await;
    assert_eq!(
        hints(&page),
        [
            "Run kit guide report <command> for command details.",
            "Run kit guide report for details and examples.",
        ]
    );
    let page = run(&kit(vec![guide(true).into()]), &["page"]).await;
    assert_eq!(hints(&page), Vec::<&str>::new());
}

#[tokio::test]
async fn the_hint_that_names_the_help_command_is_a_phrase_of_its_own() {
    use loomcli_core::Phrasebook;
    struct German;
    impl loomcli_plugins::phrasebooks::Help for German {
        fn command_usage_hint(&self, command: &[&str]) -> Option<String> {
            Some(format!("Siehe \"{}\".", command.join(" ")))
        }
    }
    let german = || {
        let book = Phrasebook::new().module(loomcli_plugins::phrasebooks::help(German));
        loomcli_plugins::localization::localization().language("de", book)
    };
    for (plugin, expected) in [
        (without_option(true), "Siehe \"kit help box\".\n"),
        (
            help().command(true).into(),
            "Run \"kit box --help\" to see the usage.\n",
        ),
    ] {
        let app = kit(vec![plugin, german().into()]);
        let fields = MockFields::new().argv(["box"]).env("LANG", "de");
        let (failed, _) = run_with(&app, fields, None).await;
        assert!(failed.stderr.ends_with(expected), "{}", failed.stderr);
    }
}

// Listings.

#[tokio::test]
async fn every_listing_states_a_group_of_one_member_and_no_removed_option() {
    let encodings = OptionSet::new()
        .option("json", Opt::boolean())
        .option("yaml", Opt::boolean())
        .one_required(&["json", "yaml"])
        .exclusive(&["json", "yaml"])
        .with_options(|edits| edits.named("yaml").disable());
    let app = Application::new("notes")
        .plugins((help(), manifest(), completion()))
        .command(
            Command::new("export")
                .options(&encodings)
                .action(|_: Context| async { Ok(()) }),
        );
    let page = run(&app, &["export", "--help"]).await;
    assert!(
        page.stdout.contains("\n  Supply --json.\n"),
        "{}",
        page.stdout
    );
    let manifest = run(&app, &["export", "--manifest"]).await;
    let text: String = manifest.stdout.split_whitespace().collect();
    assert!(
        text.contains(r#"{"kind":"oneRequired","options":["json"]}"#),
        "{text}"
    );
    let words = run(&app, &["completion", "__complete", "--", "export", "-"]).await;
    assert!(words.stdout.contains("--json"), "{}", words.stdout);
    let pages = format!("{:?}", man_pages(&app.inspect().unwrap()).unwrap());
    assert!(pages.contains("Supply "), "{pages}");
    for listing in [&page.stdout, &manifest.stdout, &words.stdout, &pages] {
        assert!(!listing.contains("yaml"), "{listing}");
        assert!(!listing.contains("at least one of"), "{listing}");
    }
}

/// A tool's caller and the server's environment are two more routes to an option.
#[tokio::test]
async fn an_mcp_tool_lists_no_removed_option_and_refuses_its_key() {
    use crate::mcp_support::{Launch, call, launch, tool_named, tools_of};
    use loomcli_plugins::mcp::extension::{MCP_COMMAND, McpCommandFacts};
    let show = Command::new("show")
        .description("Show the region.")
        .extend([MCP_COMMAND.value(McpCommandFacts::new())])
        .option("region", Opt::string().env(["KIT_REGION"]))
        .option("json", Opt::boolean().description("Print JSON."))
        .option("yaml", Opt::boolean())
        .one_required(&["json", "yaml"])
        .action(|ctx: Context| async move {
            let region: Option<String> = ctx.option("region")?;
            ctx.out.print(region.as_deref().unwrap_or("none")).await
        });
    let plugin = Plugin::new("@acme/show")
        .commands([show])
        .with_options(|edits| {
            edits.named("region").disable();
            edits.named("yaml").disable();
        });
    let app = Application::new("kit")
        .version("1.0.0")
        .plugins((loomcli_plugins::mcp::mcp(), plugin))
        .action(|_: Context| async { Ok(()) });
    let tools = tools_of(&app).await;
    let schema = &tool_named(&tools, "show").unwrap()["inputSchema"];
    let keys: Vec<&String> = schema["properties"].as_object().unwrap().keys().collect();
    assert_eq!(keys, ["json"]);
    assert!(!schema.to_string().contains("yaml"), "{schema}");

    let mut session = launch(
        &app,
        Launch {
            env: vec![("KIT_REGION".into(), "from-env".into())],
            ..Launch::default()
        },
    );
    session.send(&call(1, "show", Some(json!({ "json": true }))));
    let answer = session.next().await.to_string();
    assert!(
        answer.contains("none") && !answer.contains("from-env"),
        "{answer}"
    );
    session.send(&call(
        2,
        "show",
        Some(json!({ "json": true, "region": "eu" })),
    ));
    let refused = session.next().await;
    assert_eq!(refused["result"]["isError"], json!(true), "{refused}");
    session.send(&call(3, "show", Some(json!({}))));
    let missing = session.next().await.to_string();
    assert!(
        missing.contains("is required. Supply a value."),
        "{missing}"
    );
    session.close().await;
}

// Sentences and commands of the other plugins.

#[tokio::test]
async fn a_configuration_failure_names_no_removed_option() {
    let space = crate::config_support::Workspace::new();
    space.write(".kit.json", "{");
    space.write("broken.json", "{");
    #[derive(Default, serde::Deserialize, serde::Serialize)]
    #[serde(default)]
    struct Kit {
        title: Option<String>,
    }
    let app = |removed: bool| {
        let config = configuration::<Kit>(
            ConfigurationSettings::new(None)
                .strict(Strict::ALL)
                .env("KIT_FILE"),
        );
        let provider = config.provider;
        let plugin = if removed {
            config.plugin.with_options(|edits| {
                edits.named("config").disable();
                edits.named("no-config").disable();
            })
        } else {
            config.plugin
        };
        Application::new("kit")
            .plugins([plugin])
            .global_option("other", Opt::string())
            .command(
                Command::new("pack")
                    .uses([&provider])
                    .action(|_: Context| async { Ok(()) }),
            )
    };
    for variable in [None, Some("broken.json")] {
        let fields = || {
            let fields = MockFields::new()
                .cwd(&space.project)
                .home(&space.home)
                .argv(["pack"]);
            match variable {
                Some(file) => fields.env("KIT_FILE", file),
                None => fields,
            }
        };
        let (kept, _) = run_with(&app(false), fields(), None).await;
        let (gone, _) = run_with(&app(true), fields(), None).await;
        assert_eq!((kept.status, gone.status), (2, 2), "{}", gone.stderr);
        assert!(!gone.stderr.contains("config\""), "{}", gone.stderr);
        // The sentence still says all it knows about the file.
        let told = kept.stderr.replace("Option \"--config\": ", "");
        assert_eq!(gone.stderr, told);

        let call = app(true)
            .invoke(
                &["pack"],
                InvocationValues::new(),
                InvokeOptions::new(),
                Some(loomcli_testing::mock_process(fields())),
            )
            .await;
        let InvocationOutcome::Failed { failure, .. } = call else {
            panic!("the call fails")
        };
        let input = failure
            .failure()
            .and_then(|failure| failure.downcast_ref::<loomcli_core::InputError>())
            .unwrap();
        assert!(input.problems().is_empty());
    }
}

#[tokio::test]
async fn hooks_mcp_and_skills_leave_out_each_step_that_needs_a_removed_option() {
    use crate::skills_support::{Scenario, run_application, sandbox, skill_of};
    use loomcli_plugins::skills::skills;
    let machine = crate::agent_hooks_support::machine(&["claude"]);
    let hooks = loomcli_plugins::agent_hooks::agent_hooks([crate::agent_hooks_support::guide()])
        .with_options(|edits| edits.named("agent").disable());
    let app = Application::new("notes").plugins([hooks]);
    let fields = MockFields::new()
        .argv(["hooks", "status"])
        .cwd(&machine.home)
        .home(&machine.home)
        .platform("linux");
    let (status, _) = run_with(&app, fields, None).await;
    assert_eq!(status.status, 0, "{}", status.stderr);
    assert!(status.stdout.contains("missing"), "{}", status.stdout);
    assert!(!status.stdout.contains("--agent"), "{}", status.stdout);

    let box_ = sandbox();
    let mcp = loomcli_plugins::mcp::mcp().with_options(|edits| {
        edits.named("force").disable();
        edits.named("http").disable();
    });
    let app = Application::new("notes").plugins((help(), mcp));
    let page = run(&app, &["mcp", "--help"]).await;
    assert!(!page.stdout.contains("--http"), "{}", page.stdout);
    let fields = MockFields::new()
        .argv(["mcp", "install", "--agent", "codex"])
        .home(&box_.home)
        .cwd(&box_.repo)
        .platform("linux")
        .program(["/home/me/.local/bin/notes"])
        .script("codex", |_| async { Ok(ProgramAnswer::new()) });
    let (reply, _) = run_with(&app, fields, None).await;
    assert_eq!(reply.status, 1);
    assert!(!reply.stderr.contains("--force"), "{}", reply.stderr);

    let settings = skills(vec![skill_of(
        &crate::skills_support::notes(),
        &box_.loaded,
    )]);
    let plugin = settings.plugin().with_options(|edits| {
        for name in ["agent", "force", "project"] {
            edits.named(name).disable();
        }
    });
    let app = Application::new("notes")
        .plugins((plugin,))
        .command(Command::new("ping").action(|_: Context| async { Ok(()) }));
    let scenario = Scenario::default();
    let folder = crate::skills_support::folder_of(&box_, "claude", "notes");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("SKILL.md"), "Someone's own.\n").unwrap();
    for argv in [
        &["skills", "status"][..],
        &["skills", "install", "--directory", "."],
        &["skills", "install"],
    ] {
        let ran = run_application(&app, &box_, argv, &scenario).await;
        let shown = format!("{}{}", ran.stdout, ran.stderr);
        for gone in ["--agent", "--force", "--project"] {
            assert!(!shown.contains(gone), "{argv:?}: {shown}");
        }
    }
}

#[tokio::test]
async fn a_run_wide_control_removed_from_its_plugin_leaves_the_run_as_it_was() {
    use loomcli_plugins::{color, interaction, verbose, version};
    let bare = |plugins: Vec<AnyPlugin>| {
        Application::new("kit")
            .version("1.2.3")
            .plugins(plugins)
            .command(Command::new("list").action(|ctx: Context| async move {
                ctx.out.info("listed").await?;
                ctx.out.print(&ctx.interactive.to_string()).await
            }))
    };
    let expected = run(&bare(Vec::new()), &["list"]).await;
    let plugins: Vec<(AnyPlugin, &[&str])> = vec![
        (verbose::verbose().into(), &["verbose", "quiet"]),
        (color::color().into(), &["color"]),
        (interaction::interaction().into(), &["input"]),
        (version::version().into(), &["version"]),
        (manifest().into(), &["manifest"]),
    ];
    for (plugin, names) in plugins {
        let plugin = plugin.with_options(|edits| {
            for name in names {
                edits.named(name).disable();
            }
        });
        let app = bare(vec![plugin]);
        assert!(app.inspect().unwrap().globals.is_empty(), "{names:?}");
        assert_eq!(run(&app, &["list"]).await, expected, "{names:?}");
        for name in names {
            let word = format!("--{name}");
            assert_eq!(run(&app, &["list", &word]).await.status, 2, "{word}");
        }
    }
}
