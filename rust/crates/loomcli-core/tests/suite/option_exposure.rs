//! Options supplied by the host (docs/core/options.md#options-supplied-by-the-host).
//! Acceptance plan:
//! - Compare inspection, argv and direct calls, including a hidden control case.
//! - Preserve a set's configured spellings across a rename and recheck collisions on restoration.
//! - Check the installed source, environment and named values, missing input, and activation.
//! - A redirected stream never supplies the option, even beside a configured file.
//! - Apply graph checks after edits and attachments. Keep satisfiable groups in the run.
use crate::support::{Ran, fields, run, run_with, usage};
use loomcli_core::{
    Application, Context, InvocationOutcome, InvocationValues, InvokeOptions, Opt, Polarity,
    reported_spelling,
};
use loomcli_testing::mock_process;

fn printed(text: &str) -> Ran {
    Ran {
        status: 0,
        stdout: format!("{text}\n"),
        stderr: String::new(),
    }
}

#[tokio::test]
async fn a_host_option_keeps_its_key_but_no_spelling() {
    let app = Application::new("kit")
        .option(
            "sign",
            Opt::boolean()
                .polarity(Polarity::Both)
                .short('s')
                .aliases(["stamp"])
                .visible_aliases(["seal"])
                .env(["KIT_SIGN"])
                .cli(false),
        )
        .option("trace", Opt::boolean().hidden())
        .action(|ctx: Context| async move {
            let sign: bool = ctx.option("sign")?;
            let trace: bool = ctx.option("trace")?;
            ctx.out.print(&format!("sign={sign} trace={trace}")).await
        });
    let graph = app.inspect().unwrap();
    let options = &graph.root.options;
    let sign = &options[0];
    assert!(!sign.cli());
    assert!(!sign.hidden());
    assert_eq!(serde_json::to_value(sign).unwrap()["cli"], false);
    assert!(
        serde_json::to_value(&options[1])
            .unwrap()
            .get("cli")
            .is_none()
    );
    assert_eq!(sign.name(), "sign");
    assert_eq!(reported_spelling(sign), "sign");
    assert_eq!(sign.long(), None);
    assert_eq!(sign.short(), None);
    assert!(sign.aliases().is_empty() && sign.visible_aliases().is_empty());
    assert!(options[1].cli());
    for word in [
        "--sign",
        "-s",
        "--stamp",
        "--seal",
        "--no-sign",
        "--no-seal",
    ] {
        let ran = run_with(&app, fields(&[word], &[("KIT_SIGN", "true")])).await;
        assert_eq!(ran.status, 2, "{word}: {ran:?}");
        assert!(
            ran.stderr
                .starts_with(&format!("kit: Unknown option \"{word}\"")),
            "{ran:?}"
        );
        assert!(ran.stdout.is_empty());
    }
    assert_eq!(
        run_with(&app, fields(&["--trace"], &[("KIT_SIGN", "true")])).await,
        printed("sign=true trace=true")
    );
    assert_eq!(run(&app, &[]).await, printed("sign=false trace=false"));
    let InvocationOutcome::Completed { output, .. } = app
        .invoke(
            &[],
            InvocationValues::new().option("sign", true),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], &[]))),
        )
        .await
    else {
        panic!("named call failed")
    };
    assert_eq!(output, "sign=true trace=false\n");
}

#[derive(loomcli_core::Inputs)]
#[inputs(option_set)]
struct Profiles {
    #[option(cli = false, env = "KIT_PROFILE", short = 'p', aliases = ["account"])]
    profile: Option<String>,
}

#[tokio::test]
async fn a_rename_keeps_the_restriction_and_restoring_it_rechecks_configured_forms() {
    use crate::support::faults::{panic_message, panic_rule};
    use loomcli_core::{EditOptions, OptionSet};
    let renamed = Profiles::with_options(|edits| {
        edits.profile.rename("connection");
    });
    let show = |set: &OptionSet| {
        Application::new("kit")
            .options(set)
            .action(|ctx: Context| async move {
                let value: Option<String> = ctx.option("connection")?;
                ctx.out.print(value.as_deref().unwrap_or("missing")).await
            })
    };
    assert_eq!(
        run_with(&show(&renamed), fields(&[], &[("KIT_PROFILE", "home")])).await,
        printed("home")
    );
    assert_eq!(
        run(&show(&renamed), &["--connection", "other"])
            .await
            .status,
        2
    );
    let exposed = renamed.with_options(|edits| {
        edits.named("profile").cli(true);
    });
    for word in ["--connection", "--account", "-p"] {
        assert_eq!(
            run(&show(&exposed), &[word, "other"]).await,
            printed("other")
        );
    }
    let reused = renamed.option("account", Opt::boolean().short('p'));
    let message = panic_message(|| {
        drop(reused.with_options(|edits| {
            edits.named("profile").cli(true);
        }));
    });
    assert_eq!(panic_rule(&message), "spelling-taken", "{message}");
}

const CONFIG: loomcli_core::Extension<loomcli_core::OptionTarget, String> =
    loomcli_core::Extension::new("@kit/config/input");

fn config() -> loomcli_core::Plugin {
    use loomcli_core::{ConfigurationSource, NoInputs, Plugin, SourceAnswer, SourceContext};
    Plugin::new("@kit/config").source(ConfigurationSource::new(
        &CONFIG,
        |ctx: SourceContext<NoInputs>| async move {
            let mut answers = std::collections::BTreeMap::new();
            if ctx.host.env.contains_key("KIT_SETTINGS") {
                answers.insert(
                    "connection".to_owned(),
                    SourceAnswer::new(
                        loomcli_core::SourceValue::String("saved".into()),
                        "configuration",
                    ),
                );
            }
            Ok(answers)
        },
    ))
}

#[tokio::test]
async fn a_required_option_without_cli_input_names_a_real_source_even_in_a_named_call() {
    let option = Opt::string()
        .required()
        .cli(false)
        .extend([CONFIG.value("profile".into())])
        .env(["KIT_PROFILE", "KIT_FALLBACK"]);
    let app = Application::new("kit")
        .plugins([config()])
        .option("connection", option)
        .action(|ctx: Context| async move {
            let value: Option<String> = ctx.option("connection")?;
            ctx.out.print(&value.unwrap()).await
        });
    let message = r#"kit: Option "connection" is required. Set "KIT_PROFILE" in the environment or set the option in the configuration."#;
    assert_eq!(run(&app, &[]).await, usage(message));
    let InvocationOutcome::Failed { messages, .. } = app
        .invoke(
            &[],
            InvocationValues::new(),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], &[]))),
        )
        .await
    else {
        panic!("the required source is absent")
    };
    assert_eq!(messages, format!("{message}\n"));
    assert_eq!(
        run_with(&app, fields(&[], &[("KIT_SETTINGS", "on")])).await,
        printed("saved")
    );
    assert_eq!(
        run_with(
            &app,
            fields(&[], &[("KIT_SETTINGS", "on"), ("KIT_PROFILE", "live")])
        )
        .await,
        printed("live")
    );
    assert_eq!(
        run_with(&app, fields(&[], &[("KIT_PROFILE", "next")])).await,
        printed("next")
    );
}

#[tokio::test]
async fn a_restricted_content_option_keeps_bound_files_and_never_adds_piped_stdin() {
    use loomcli_core::Content;
    let root = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"));
    std::fs::write(root.join("profile.txt"), "from file").unwrap();
    let app = Application::new("kit")
        .option(
            "file",
            Opt::content()
                .multiple()
                .stdin()
                .cli(false)
                .env(["KIT_FILE"])
                .env_delimiter(":"),
        )
        .action(|ctx: Context| async move {
            let files: Vec<Content> = ctx.option("file")?;
            let mut text = Vec::new();
            for file in files {
                text.push(file.text().await?);
            }
            ctx.out.print(&format!("files: {text:?}")).await
        });
    let piped = || fields(&[], &[]).cwd(root).stdin("from pipe");
    assert_eq!(run_with(&app, piped()).await, printed("files: []"));
    assert_eq!(
        run_with(&app, piped().env("KIT_FILE", "profile.txt")).await,
        printed(r#"files: ["from file"]"#)
    );
    assert_eq!(
        run_with(&app, piped().env("KIT_FILE", "-")).await,
        usage(
            r#"kit: Option "file" (from KIT_FILE) at 0: This input accepts file paths only. Use ./- for a file named -."#
        )
    );
}

#[test]
fn graph_build_checks_whether_required_inputs_and_groups_have_sources_after_edits() {
    use crate::support::faults::{rule_name, rule_text};
    use loomcli_core::{Command, Plugin};
    let unbound = || Opt::string().cli(false);
    let pair = || {
        Command::new("list")
            .option("profile", unbound())
            .option("region", Opt::string())
    };
    for (command, rule, names) in [
        (
            Command::new("list").option(
                "profile",
                unbound()
                    .required()
                    .extend([CONFIG.value("profile".to_owned())]),
            ),
            "a required option",
            r#""profile""#,
        ),
        (
            Command::new("list").option("profile", unbound().required_when_non_interactive()),
            "a required option",
            r#""profile""#,
        ),
        (
            Command::new("list")
                .option("input", Opt::content().stdin().multiple().min(1).cli(false)),
            "a required option",
            r#""input""#,
        ),
        (
            Command::new("list")
                .option("profile", unbound())
                .option("region", unbound())
                .one_required(&["region", "profile"]),
            "oneRequired",
            r#""region", "profile""#,
        ),
        (
            pair().required_together(&["profile", "region"]),
            "requiredTogether",
            r#""profile""#,
        ),
        (
            pair().requires("region", &["profile"]),
            "requires",
            r#""profile""#,
        ),
    ] {
        let app = Application::new("kit").command(command.action(|_: Context| async { Ok(()) }));
        let fault = app.inspect().unwrap_err();
        assert_eq!(rule_name(&fault), "option-without-source");
        assert_eq!(
            rule_text(&fault),
            format!(
                r#"Command "list" cannot satisfy {rule} because no source supplies {names}. Enable CLI input or bind an environment variable or configuration key."#
            )
        );
    }

    let attached = Plugin::new("@kit/profiles")
        .on_command_attach(|command| {
            if command.has_action() {
                command.option("profile", Opt::string().required())?;
            }
            Ok(())
        })
        .with_options(|edits| {
            edits.named("profile").cli(false).rename("connection");
        });
    let app = Application::new("kit")
        .plugins([attached])
        .action(|_: Context| async { Ok(()) });
    assert_eq!(rule_name(&app.check()[0]), "option-without-source");
    assert_eq!(
        app.inspect().unwrap_err().sentence(),
        r#"The root Command cannot satisfy a required option because no source supplies "connection"."#
    );
}

#[tokio::test]
async fn a_plugin_sees_its_own_option_and_activates_on_fills_but_not_defaults() {
    use crate::support::validators::OneOf;
    use loomcli_core::{Activation, Plugin};
    let plugin = Plugin::new("@kit/audit")
        .option(
            "level",
            Opt::string()
                .env(["KIT_LEVEL"])
                .default("info")
                .validate(OneOf(&["info", "trace"], "Use info or trace.")),
        )
        .middleware(Activation::options(["level"]), |ctx, next| async move {
            assert!(ctx.spellings.get("level").is_none());
            let option = ctx.own_option("level").unwrap();
            assert_eq!(option.name(), "detail");
            assert!(!option.cli());
            if let Ok(Some(level)) = ctx.own_options.option::<Option<String>>("level") {
                ctx.out.print(&format!("middleware: {level}")).await?;
            }
            next.run().await.map(|_| ())
        })
        .with_options(|edits| {
            edits.named("level").cli(false);
        })
        .with_options(|edits| {
            edits.named("level").rename("detail");
        });
    let app = Application::new("kit")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let value: Option<String> = ctx.option("detail")?;
            ctx.out.print(&format!("action: {}", value.unwrap())).await
        });
    assert_eq!(run(&app, &[]).await, printed("action: info"));
    assert_eq!(
        run_with(&app, fields(&[], &[("KIT_LEVEL", "trace")])).await,
        printed("middleware: trace\naction: trace")
    );
    assert_eq!(
        run_with(&app, fields(&[], &[("KIT_LEVEL", "invalid")])).await,
        usage(r#"kit: Option "detail" (from KIT_LEVEL): Use info or trace."#)
    );
    assert_eq!(run(&app, &["--detail", "trace"]).await.status, 2);
    let InvocationOutcome::Completed { output, .. } = app
        .invoke(
            &[],
            InvocationValues::new().option("detail", "trace"),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], &[("KIT_LEVEL", "info")]))),
        )
        .await
    else {
        panic!("named call failed")
    };
    assert_eq!(output, "middleware: trace\naction: trace\n");
}

#[tokio::test]
async fn a_group_keeps_its_host_member_and_named_values_keep_the_highest_priority() {
    use loomcli_core::Plugin;
    let plugin = Plugin::new("@kit/connection")
        .on_command_attach(|command| {
            command
                .option("profile", Opt::string().env(["KIT_PROFILE"]))?
                .one_required(&["profile", "region"])?
                .exclusive(&["profile", "region"])?;
            Ok(())
        })
        .with_options(|edits| {
            edits.named("profile").cli(false).rename("connection");
        });
    let app = Application::new("kit")
        .plugins([plugin])
        .option("region", Opt::string())
        .action(|ctx: Context| async move {
            let value: Option<String> = ctx.option("connection")?;
            let region: Option<String> = ctx.option("region")?;
            ctx.out.print(&format!("{value:?} {region:?}")).await
        });
    assert_eq!(app.inspect().unwrap().root.option_groups.len(), 2);
    let settings = || fields(&[], &[("KIT_PROFILE", "address")]);
    assert_eq!(
        run_with(&app, settings()).await,
        printed(r#"Some("address") None"#)
    );
    assert_eq!(
        run(&app, &[]).await,
        usage(
            r#"kit: One of options "connection" and "--region" is required. Supply at least one of them.
kit: The host can supply "connection" through the "KIT_PROFILE" environment variable."#
        )
    );
    let InvocationOutcome::Completed { output, .. } = app
        .invoke(
            &[],
            InvocationValues::new().option("region", "east"),
            InvokeOptions::new(),
            Some(mock_process(settings())),
        )
        .await
    else {
        panic!("named call failed")
    };
    assert_eq!(output, "None Some(\"east\")\n");
}

#[tokio::test]
async fn one_required_lists_available_host_sources_in_group_order() {
    let app = Application::new("kit")
        .plugins([config()])
        .option(
            "user",
            Opt::string()
                .cli(false)
                .env(["KIT_USER", "KIT_FALLBACK"])
                .extend([CONFIG.value("user".into())]),
        )
        .option("unused", Opt::string().cli(false))
        .option("token", Opt::string().cli(false).env(["KIT_TOKEN"]))
        .option(
            "connection",
            Opt::string()
                .cli(false)
                .extend([CONFIG.value("profile".into())]),
        )
        .one_required(&["token", "unused", "user", "connection"])
        .action(|_: Context| async { Ok(()) });
    let expected = r#"kit: One of options "token", "unused", "user", and "connection" is required. Have the host supply at least one of them.
kit: The host can supply "token" through the "KIT_TOKEN" environment variable.
kit: The host can supply "user" through the "KIT_USER" environment variable or the configuration.
kit: The host can supply "connection" through the configuration."#;
    assert_eq!(run(&app, &[]).await, usage(expected));
    let InvocationOutcome::Failed { messages, .. } = app
        .invoke(
            &[],
            InvocationValues::new(),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], &[]))),
        )
        .await
    else {
        panic!("no source supplied a group member")
    };
    assert_eq!(messages, format!("{expected}\n"));
}

#[tokio::test]
async fn required_together_lists_host_sources_for_only_the_missing_members() {
    let app = Application::new("kit")
        .option("user", Opt::string().cli(false).env(["KIT_USER"]))
        .option("token", Opt::string().cli(false).env(["KIT_TOKEN"]))
        .required_together(&["user", "token"])
        .action(|_: Context| async { Ok(()) });
    let settings = || fields(&[], &[("KIT_USER", "reader")]);
    let expected = r#"kit: Options "user" (from KIT_USER) and "token" must be supplied together. Have the host supply "token", or omit the whole group.
kit: The host can supply "token" through the "KIT_TOKEN" environment variable."#;
    assert_eq!(run_with(&app, settings()).await, usage(expected));
    let InvocationOutcome::Failed { messages, .. } = app
        .invoke(
            &[],
            InvocationValues::new(),
            InvokeOptions::new(),
            Some(mock_process(settings())),
        )
        .await
    else {
        panic!("only one source supplied a group member")
    };
    assert_eq!(messages, format!("{expected}\n"));
}

#[tokio::test]
async fn a_requirement_names_a_host_source_for_the_needed_option() {
    let app = Application::new("kit")
        .option("local", Opt::boolean())
        .option("user", Opt::string().cli(false).env(["KIT_USER"]))
        .requires("local", &["user"])
        .action(|_: Context| async { Ok(()) });
    let hint = r#"kit: The host can supply "user" through the "KIT_USER" environment variable."#;
    assert_eq!(
        run(&app, &["--local"]).await,
        usage(&format!(
            "kit: Option \"--local\" requires option \"user\". Remove \"--local\", or have the host supply \"user\".\n{hint}"
        ))
    );
    let InvocationOutcome::Failed { messages, .. } = app
        .invoke(
            &[],
            InvocationValues::new().option("local", true),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], &[]))),
        )
        .await
    else {
        panic!("the required source is absent")
    };
    assert_eq!(
        messages,
        format!(
            "kit: Option \"local\" requires option \"user\". Remove \"local\", or have the host supply \"user\".\n{hint}\n"
        )
    );
}

#[tokio::test]
async fn a_configuration_binding_alone_is_a_route_to_a_required_option() {
    let app = Application::new("kit")
        .plugins([config()])
        .option(
            "connection",
            Opt::string()
                .cli(false)
                .required()
                .extend([CONFIG.value("profile".to_owned())]),
        )
        .action(|ctx: Context| async move {
            let value: Option<String> = ctx.option("connection")?;
            ctx.out.print(&value.unwrap()).await
        });
    assert_eq!(
        run(&app, &[]).await,
        usage(r#"kit: Option "connection" is required. Set it in the configuration."#)
    );
    assert_eq!(
        run_with(&app, fields(&[], &[("KIT_SETTINGS", "on")])).await,
        printed("saved")
    );
}

#[tokio::test]
async fn a_requirement_distinguishes_cli_and_host_values() {
    let app = Application::new("kit")
        .option("remote", Opt::boolean())
        .option("region", Opt::string().cli(false).env(["REGION"]))
        .option("port", Opt::string())
        .requires("remote", &["region", "port"])
        .action(|_: Context| async { Ok(()) });
    assert_eq!(
        run(&app, &["--remote"]).await,
        usage(
            r#"kit: Option "--remote" requires options "region" and "--port". Supply "--port" and have the host supply "region", or remove "--remote".
kit: The host can supply "region" through the "REGION" environment variable."#
        )
    );
}
