//! An application's edits of every option a plugin contributes, and the names each piece of code
//! then reads options by.
//!
//! Acceptance plan, over `docs/core/plugin-contract.md#editing-a-plugins-options`,
//! `docs/core/plugin-contract.md#a-plugins-own-names`, and
//! `docs/core/providers.md#a-plugins-provider`. The plugin, `@acme/audit`, has no support for
//! customization. The application takes the names it releases.
//!
//! - Two installations. One plugin in two applications, edited in one alone.
//! - Two owners of one name. Middleware and actions keep both values apart on success, on a routing
//!   failure, under a held fault, and by name.
//! - Activation. A host fill under the declared variable activates, and a default alone does not.
//! - A plugin's Command and its child: every read of the action, a question's link, a validator, a
//!   group a hook declares, a remap word, and a set the Command applies.
//! - A configuration source, a provider, and a failure hook.
//! - Typed editors, and plugin code that has none.
//! - Faults. A collision names both owners where the unedited one would fault.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use crate::support::faults::{panic_message, panic_rule, rule_name, rule_text, thrown};
use crate::support::validators::OneOf;
use crate::support::{Ran, fields, record_json, run, run_with, usage};
use loomcli_core::{
    Activation, AnyPlugin, AnyProvider, Application, Arg, AttachedCommand, Command,
    ConfigurationSource, Context, Declarations, Extension, FailureHookContext, GlobalInputs, Group,
    InputProblem, InputValues, Inputs, InvocationOutcome, InvocationValues, InvokeOptions, Issue,
    MiddlewareContext, NoInputs, NoOptions, NoResult, Opt, OptionClaim, OptionSet, OptionTarget,
    Outcome, Plugin, Provider, ProviderContext, SourceAnswer, SourceContext, SourceValue, State,
    ValidationContext, Validator, ValueLink, WithOptions, missing_input_error, reported_spelling,
    validate_linked_value,
};
use loomcli_testing::{
    ActionValues, FailureHookValues, MiddlewareValues, ProviderValues, action_context,
    failure_hook_context, middleware_context, provider_context,
};
use serde_json::{Value, json};

const AUDIT: &str = "@acme/audit";

type App = Application<NoInputs, NoResult, Group>;
type Seen = Arc<Mutex<Vec<Value>>>;

fn seen(notes: &Seen) -> Vec<Value> {
    std::mem::take(&mut *notes.lock().unwrap())
}

#[derive(Inputs)]
struct AuditOptions {
    /// Record what the run did.
    #[option(short = 'a', env = "KIT_AUDIT")]
    audit: bool,
    /// Choose how much to record.
    #[option(default = "info", validate = OneOf(&["info", "debug"], "Supply info or debug."))]
    level: String,
}

/// The local options of `report`, whose action reads them typed.
#[derive(Inputs)]
struct ReportInputs {
    #[option]
    config: Option<String>,
    #[option(short = 'f')]
    force: bool,
}

/// Accepts a name that ends in `.json`, and records what its context calls each option.
struct JsonFile(Seen);

impl Validator for JsonFile {
    type Output = String;

    fn validate(&self, input: &str, context: &ValidationContext) -> Result<String, Vec<Issue>> {
        self.0.lock().unwrap().push(json!({
            "input": context.input.name,
            "public": context.public_name,
            "supplied": context.supplied.as_ref().map(|supplied| record_json(&supplied.options)),
        }));
        if input.ends_with(".json") {
            Ok(input.to_owned())
        } else {
            let issue = format!("Name a .json file for {}.", context.public_name);
            Err(vec![Issue::new(issue)])
        }
    }
}

/// Everything a plugin Command's action can read an option through.
async fn report(ctx: Context<ReportInputs>) -> Outcome {
    let globals: AuditOptions = ctx.globals()?;
    let nodes = ["config", "audit", "layout"]
        .map(|name| ctx.own_option(name).map(|node| node.name().to_owned()));
    let line = json!({
        "typed": [ctx.inputs.config, ctx.inputs.force],
        "named": ctx.option::<Option<String>>("config")?,
        "globals": [globals.audit, globals.level],
        "supplied": record_json(&ctx.supplied.options),
        "nodes": nodes,
    });
    ctx.out.print(&line.to_string()).await
}

/// A third-party plugin that knows nothing of edits. Its middleware records each name it reads.
fn audit(notes: &Seen) -> Plugin<AuditOptions> {
    let read = Arc::clone(notes);
    let send = Command::new("send")
        .option(
            "config",
            Opt::string().validate(JsonFile(Arc::clone(notes))),
        )
        .action(|ctx: Context| async move {
            let config: Option<String> = ctx.option("config")?;
            ctx.out.print(&format!("send: {config:?}")).await
        });
    Plugin::new(AUDIT)
        .options::<AuditOptions>()
        .commands([Command::new("report")
            .inputs::<ReportInputs>()
            .command(send)
            .action(report)])
        .middleware(
            Activation::options(["audit"]),
            move |ctx: MiddlewareContext<AuditOptions>, next| {
                let notes = Arc::clone(&read);
                async move {
                    let own = |name: &str| {
                        ctx.own_options
                            .option::<Option<String>>(name)
                            .ok()
                            .flatten()
                    };
                    let nodes = ["audit", "config", "trace"]
                        .map(|name| ctx.own_option(name).map(|node| node.name().to_owned()));
                    let note = json!({
                        "options": ctx.options.as_ref().map(|own| json!([own.audit, own.level])),
                        "level": ctx.option::<Option<String>>("level")?,
                        "own": [own("level"), own("config")],
                        "spelling": ctx.spellings.get("audit"),
                        "nodes": nodes,
                    });
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        )
}

/// The edits of the application that takes `audit` and `config` for itself.
fn edited(notes: &Seen) -> Plugin<AuditOptions> {
    audit(notes).with_options(|edits| {
        edits.audit.rename("trace");
        edits.level.rename("detail");
        edits.named("config").rename("layout");
    })
}

async fn pack(ctx: Context) -> Outcome {
    let line = json!({
        "audit": ctx.option::<Option<String>>("audit")?,
        "config": ctx.option::<Option<String>>("config")?,
        "trace": ctx.option::<bool>("trace")?,
        "detail": ctx.option::<Option<String>>("detail")?,
    });
    ctx.out.print(&line.to_string()).await
}

fn kit(plugin: impl Into<AnyPlugin>) -> App {
    Application::new("kit")
        .plugins([plugin.into()])
        .global_option("audit", Opt::string())
        .global_option("config", Opt::string().env(["KIT_CONFIG"]))
        .command(Command::new("pack").action(pack))
}

fn printed(stdout: &str) -> Ran {
    Ran {
        status: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

fn names<I, R, S: State>(app: &Application<I, R, S>, path: &[&str]) -> [Vec<String>; 2] {
    let graph = app.inspect().unwrap();
    let list = |options: &[Arc<loomcli_core::OptionNode>]| {
        options.iter().map(|node| node.name().to_owned()).collect()
    };
    [
        list(&graph.globals),
        list(&graph.command(path).unwrap().options),
    ]
}

// Two installations.

#[test]
fn one_plugin_serves_an_edited_and_an_untouched_application() {
    let notes = Seen::default();
    let plain = Application::new("plain").plugins([audit(&notes)]);
    let edited = kit(edited(&notes));
    for _ in 0..2 {
        assert_eq!(
            names(&plain, &["report"]),
            [vec!["audit", "level"], vec!["config", "force"]]
        );
        assert_eq!(names(&plain, &["report", "send"])[1], ["config"]);
        assert_eq!(
            names(&edited, &["report"]),
            [
                vec!["audit", "config", "trace", "detail"],
                vec!["layout", "force"]
            ]
        );
        assert_eq!(names(&edited, &["report", "send"])[1], ["layout"]);
    }
}

// Two owners of one name.

#[tokio::test]
async fn both_owners_keep_their_values_on_an_applications_command() {
    let notes = Seen::default();
    let app = kit(edited(&notes));
    let ran = run(
        &app,
        &[
            "pack", "--audit", "Ada", "--config", "ci", "--trace", "--detail", "debug",
        ],
    )
    .await;
    assert_eq!(
        ran,
        printed(r#"{"audit":"Ada","config":"ci","trace":true,"detail":"debug"}"#)
    );
    let note = json!({
        "options": [true, "debug"], "level": "debug", "own": ["debug", null],
        "spelling": "--trace", "nodes": ["trace", null, null],
    });
    assert_eq!(seen(&notes), [note]);
    // The application's option alone never activates the plugin.
    assert_eq!(run(&app, &["pack", "--audit", "Ada"]).await.status, 0);
    assert_eq!(seen(&notes), Vec::<Value>::new());
}

#[tokio::test]
async fn an_invocation_by_name_takes_public_names_and_keeps_both_owners_apart() {
    let notes = Seen::default();
    let app = kit(edited(&notes));
    let values = InvocationValues::new()
        .option("audit", "Ada")
        .option("trace", true)
        .option("config", "ci")
        .option("layout", "wide");
    let outcome = app
        .invoke(&["report"], values, InvokeOptions::new(), None)
        .await;
    let InvocationOutcome::Completed { output, .. } = outcome else {
        panic!("the call completes");
    };
    let line: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(line["typed"], json!(["wide", false]));
    assert_eq!(line["globals"], json!([true, "info"]));
    assert_eq!(seen(&notes).len(), 1);
    let released = InvocationValues::new().option("level", "debug");
    assert!(matches!(
        app.invoke(&["report"], released, InvokeOptions::new(), None)
            .await,
        InvocationOutcome::Failed { .. }
    ));
}

#[tokio::test]
async fn both_owners_stay_apart_on_a_routing_failure_and_under_a_held_fault() {
    let notes = Seen::default();
    let app = kit(edited(&notes));
    let globals = ["--audit", "Ada", "--trace", "--detail", "debug"];
    let with = |words: &[&'static str]| [&globals[..], words].concat();
    let unknown = run(&app, &with(&["pack", "--bogus"])).await;
    assert_eq!(
        unknown,
        usage(
            "kit: Unknown option \"--bogus\". Supply a declared option; prefix a hyphenated path with \"./\"."
        )
    );
    let note = |options: Value, own: Value| {
        json!({
            "options": options, "level": options.get(1).unwrap_or(&Value::Null), "own": own,
            "spelling": "--trace", "nodes": ["trace", "layout", null],
        })
    };
    assert_eq!(seen(&notes)[0]["options"], json!([true, "debug"]));
    // A value of the Command's own reaches the middleware whatever else failed.
    let held = run(&app, &with(&["report", "--layout", "wide", "--bogus"])).await;
    assert_eq!(held.status, 2);
    assert_eq!(
        seen(&notes),
        [note(json!([true, "debug"]), json!(["debug", "wide"]))]
    );
    let rejected = run(&app, &["--trace", "--detail", "all", "report"]).await;
    assert_eq!(
        rejected,
        usage("kit: Option \"--detail\": Supply info or debug.")
    );
    assert_eq!(seen(&notes), [note(Value::Null, json!([null, null]))]);
}

#[tokio::test]
async fn an_unknown_command_reads_the_plugins_own_global_option_by_its_declared_name() {
    let notes = Seen::default();
    let read = Arc::clone(&notes);
    let plugin = Plugin::new(AUDIT)
        .option("audit", Opt::string())
        .middleware(
            Activation::Always,
            move |ctx: MiddlewareContext<NoOptions>, next| {
                let notes = Arc::clone(&read);
                async move {
                    let routed = |name: &str| ctx.routing_option::<Option<String>>(name);
                    let note = json!([routed("audit")?, routed("trace")?, routed("config")?]);
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        )
        .with_options(|edits| {
            edits.named("audit").rename("trace");
        });
    let app = Application::new("kit")
        .plugins([plugin])
        .global_option("audit", Opt::string())
        .global_option("config", Opt::string())
        .command(Command::new("pack").action(|_: Context| async { Ok(()) }));
    let words = ["--audit", "Ada", "--trace", "all", "--config", "ci", "nope"];
    assert_eq!(run(&app, &words).await.status, 2);
    assert_eq!(run(&app, &["--audit", "Ada", "nope"]).await.status, 2);
    assert_eq!(
        seen(&notes),
        [json!(["all", null, "ci"]), json!([null, null, null])]
    );
}

// Activation.

#[tokio::test]
async fn a_host_fill_activates_under_the_declared_variable_and_a_default_does_not() {
    let notes = Seen::default();
    let app = kit(edited(&notes));
    let ran = run_with(&app, fields(&["pack"], &[("KIT_AUDIT", "yes")])).await;
    assert!(ran.stdout.contains("\"trace\":true"), "{}", ran.stdout);
    let note = &seen(&notes)[0];
    assert_eq!(note["options"], json!([true, "info"]));
    assert_eq!(note["spelling"], Value::Null);
    assert_eq!(run(&app, &["pack"]).await.status, 0);
    assert_eq!(seen(&notes), Vec::<Value>::new());

    let quiet = Plugin::new("@acme/quiet")
        .option("level", Opt::string().default("info"))
        .middleware(
            Activation::options(["level"]),
            async |ctx: MiddlewareContext<NoOptions>, next: loomcli_core::Next| {
                ctx.out.print("active").await?;
                next.run().await?;
                Ok(())
            },
        )
        .with_options(|edits| {
            edits.named("level").rename("detail");
        });
    let app = Application::new("quiet").plugins([quiet]).action(NONE);
    assert_eq!(run(&app, &[]).await.stdout, "");
    assert_eq!(run(&app, &["--detail", "x"]).await.stdout, "active\n");
}

const NONE: fn(Context) -> std::future::Ready<Outcome> = |_| std::future::ready(Ok(()));

// A plugin's Command.

#[tokio::test]
async fn a_plugin_commands_action_reads_the_names_it_was_written_against() {
    let app = kit(edited(&Seen::default()));
    let ran = run(
        &app,
        &[
            "report", "--layout", "wide", "-f", "--config", "ci", "--trace", "--audit", "Ada",
        ],
    )
    .await;
    assert_eq!(ran.stderr, "");
    let line: Value = serde_json::from_str(&ran.stdout).unwrap();
    assert_eq!(
        line,
        json!({
            "typed": ["wide", true],
            "named": "wide",
            "globals": [true, "info"],
            "supplied": { "audit": true, "config": "wide", "force": true },
            "nodes": ["layout", "trace", null],
        })
    );
    // The released name is the application's global option there, and never answers for the plugin.
    let ran = run(&app, &["report", "--config", "ci"]).await;
    let line: Value = serde_json::from_str(&ran.stdout).unwrap();
    assert_eq!(line["named"], Value::Null);
    assert_eq!(line["supplied"], json!({}));
}

#[tokio::test]
async fn a_validator_reads_its_plugins_options_and_names_the_input_publicly() {
    let notes = Seen::default();
    let app = kit(edited(&notes));
    let words = [
        "report", "send", "--layout", "x", "--config", "ci", "--audit", "Ada",
    ];
    assert_eq!(
        run(&app, &words).await,
        usage("kit: Option \"--layout\": Name a .json file for layout.")
    );
    assert_eq!(
        seen(&notes),
        [json!({
            "input": "config", "public": "layout", "supplied": { "config": "x" },
        })]
    );
    assert_eq!(
        run(&app, &["report", "send", "--layout", "a.json"]).await,
        printed("send: Some(\"a.json\")")
    );
}

/// Accepts every value, and records the `target` its context supplies.
struct Beside(Seen);

impl Validator for Beside {
    type Output = String;

    fn validate(&self, input: &str, context: &ValidationContext) -> Result<String, Vec<Issue>> {
        let supplied = context.supplied.as_ref().unwrap();
        let target = record_json(&supplied.options).get("target").cloned();
        self.0.lock().unwrap().push(target.unwrap_or(Value::Null));
        Ok(input.to_owned())
    }
}

#[tokio::test]
async fn a_validator_never_reads_another_owners_value_under_a_held_fault() {
    let notes = Seen::default();
    // The Command declares one of the plugin's two local options, and its hook attaches the other.
    let plugin = |attached: bool| {
        let deploy = Command::new("deploy");
        let deploy = if attached {
            deploy
        } else {
            deploy.option("target", Opt::string())
        };
        Plugin::new("@acme/deploy")
            .option("note", Opt::string().validate(Beside(Arc::clone(&notes))))
            .commands([deploy.action(NONE)])
            .on_command_attach(move |command| {
                if attached && command.name() == Some("deploy") {
                    command.option("target", Opt::string())?;
                }
                Ok(())
            })
            .middleware(
                Activation::Always,
                |_: MiddlewareContext<NoOptions>, next| async move { next.run().await.map(|_| ()) },
            )
            .with_options(|edits| {
                edits.named("target").rename("place");
            })
    };
    for attached in [false, true] {
        let app = Application::new("kit")
            .plugins([plugin(attached)])
            .global_option("target", Opt::string());
        let words = ["deploy", "--note", "n", "--target", "app", "--place", "own"];
        assert_eq!(run(&app, &words).await.status, 0);
        assert_eq!(seen(&notes), ["own"]);
        for fault in ["--bogus", "extra", "--place"] {
            let ran = run(&app, &[&words[..], &[fault]].concat()).await;
            assert_eq!(ran.status, 2, "{}", ran.stderr);
            assert_eq!(seen(&notes), [Value::Null], "{fault}");
        }
    }
}

#[tokio::test]
async fn a_missing_input_and_a_linked_question_name_the_actions_own_option() {
    let notes = Seen::default();
    let asked = Arc::clone(&notes);
    let send = Command::new("send")
        .option(
            "config",
            Opt::string().validate(JsonFile(Arc::clone(&notes))),
        )
        .action(move |ctx: Context| {
            let notes = Arc::clone(&asked);
            async move {
                let link = ValueLink::option("config", "Which file?");
                let judged = validate_linked_value::<String, _, _>(&ctx, &link, "b.json")?;
                notes.lock().unwrap().push(json!(judged.is_ok()));
                Err(missing_input_error(&ctx, &link))
            }
        });
    let app = kit(Plugin::new(AUDIT).commands([send]).with_options(|edits| {
        edits.named("config").rename("layout");
    }));
    let sentence = |name: &str| {
        format!("Option \"{name}\" is required when input is not interactive. Supply a value.")
    };
    assert_eq!(
        run(&app, &["send", "--config", "ci"]).await,
        usage(&format!("kit: {}", sentence("--layout")))
    );
    assert_eq!(
        seen(&notes),
        [
            json!({ "input": "config", "public": "layout", "supplied": {} }),
            json!(true)
        ]
    );
    let outcome = app
        .invoke(
            &["send"],
            InvocationValues::new(),
            InvokeOptions::new(),
            None,
        )
        .await;
    let InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("the call fails");
    };
    let input = failure
        .failure()
        .and_then(|failure| failure.downcast_ref::<loomcli_core::InputError>())
        .unwrap();
    let InputProblem::Missing {
        input, spelling, ..
    } = &input.problems()[0]
    else {
        panic!("the input is missing");
    };
    assert_eq!(
        (input.name.as_str(), spelling.as_str()),
        ("layout", "layout")
    );
}

#[tokio::test]
async fn a_commands_groups_follow_and_a_hook_groups_and_remaps_the_commands_own_option() {
    let plugin = Plugin::new(AUDIT)
        .option("audit", Opt::string())
        .commands([Command::new("report")
            .option("config", Opt::string())
            .option("force", Opt::boolean())
            .exclusive(&["config", "force"])
            .action(|ctx: Context| async move {
                ctx.out
                    .print(&record_json(&ctx.supplied.options).to_string())
                    .await
            })])
        .on_command_attach(|command| {
            if command.name() == Some("report") {
                command
                    .option("brief", Opt::boolean())?
                    .requires("brief", &["config"])?;
            }
            Ok(())
        })
        .on_unknown_option(|option| {
            let word = match option.spelling {
                "--wide" => "--config=wide",
                "--all" => "--audit=all",
                _ => return Ok(None),
            };
            Ok(Some(OptionClaim::flag().remap([word])))
        })
        .with_options(|edits| {
            edits.named("config").rename("layout");
            edits.named("audit").rename("trace");
        });
    let app = kit(plugin);
    let graph = app.inspect().unwrap();
    assert_eq!(
        serde_json::to_value(&graph.command(&["report"]).unwrap().option_groups).unwrap(),
        json!([
            { "kind": "exclusive", "options": ["layout", "force"] },
            { "kind": "requires", "option": "brief", "requires": ["layout"] },
        ])
    );
    assert_eq!(
        run(&app, &["report", "--wide", "--all", "--brief"]).await,
        printed(r#"{"audit":"all","brief":true,"config":"wide"}"#)
    );
    assert_eq!(
        run(&app, &["report", "--brief"]).await,
        usage(
            "kit: Option \"--brief\" requires option \"--layout\". Supply it as well, or remove \"--brief\"."
        )
    );
}

/// A set, and the set under another name.
fn stamps() -> (OptionSet, OptionSet) {
    let set = OptionSet::new().option("stamp", Opt::string());
    let tags = set.with_options(|edits| {
        edits.named("stamp").rename("tag");
    });
    (set, tags)
}

async fn supplied(ctx: Context) -> Outcome {
    ctx.out
        .print(&record_json(&ctx.supplied.options).to_string())
        .await
}

#[tokio::test]
async fn one_edit_reaches_a_set_the_plugin_attaches_and_its_own_command_applies() {
    let (set, tags) = stamps();
    let plugin = Plugin::new("@acme/stamp")
        .commands([Command::new("history").options(&tags).action(supplied)])
        .on_command_attach(move |command| {
            if command.has_action() && command.name() != Some("history") {
                command.attach_options(&set)?;
            }
            Ok(())
        })
        .with_options(|edits| {
            edits.named("stamp").rename("label");
        });
    let app = Application::new("notes")
        .plugins([plugin])
        .command(Command::new("list").action(supplied));
    assert_eq!(
        run(&app, &["list", "--label", "ci"]).await,
        printed(r#"{"label":"ci"}"#)
    );
    // The action reads the name its set gave the option.
    assert_eq!(
        run(&app, &["history", "--label", "ci"]).await,
        printed(r#"{"tag":"ci"}"#)
    );
}

#[tokio::test]
async fn two_options_a_command_holds_under_one_key_stand_until_an_edit_names_it() {
    let plugin = || {
        let (set, tags) = stamps();
        Plugin::new("@acme/stamp").commands([Command::new("history")
            .options(&tags)
            .options(&set)
            .action(supplied)])
    };
    let app = Application::new("notes").plugins([plugin()]);
    assert_eq!(
        run(&app, &["history", "--tag", "a", "--stamp", "b"]).await,
        printed(r#"{"stamp":"b","tag":"a"}"#)
    );
    let edited = || {
        let _ = Application::new("notes").plugins([plugin().with_options(|edits| {
            edits.named("stamp").rename("label");
        })]);
    };
    assert_eq!(panic_rule(&panic_message(edited)), "option-declared-twice");
    assert_eq!(
        thrown(edited),
        "Plugin \"@acme/stamp\" declares option \"stamp\" on Command \"history\" and uses that name for another option of that Command. Declare one of the two options under another name in the plugin."
    );
}

#[tokio::test]
async fn a_set_the_plugin_attaches_joins_the_same_set_renamed_on_its_own_command() {
    let notes = Seen::default();
    let plugin = || {
        let read = Arc::clone(&notes);
        let (set, tags) = stamps();
        Plugin::new("@acme/stamp")
            .commands([Command::new("history").options(&tags).action(supplied)])
            .on_command_attach(move |command| {
                if command.has_action() {
                    command.attach_options(&set)?;
                }
                if command.name() == Some("history") {
                    // The hook means the option it attached, and not the one under its set's name.
                    command.exclusive(&["stamp", "force"])?;
                }
                Ok(())
            })
            .middleware(
                Activation::Always,
                move |ctx: MiddlewareContext<NoOptions>, next| {
                    let notes = Arc::clone(&read);
                    async move {
                        let own = |name: &str| ctx.own_options.option::<Option<String>>(name).ok();
                        notes
                            .lock()
                            .unwrap()
                            .push(json!([own("stamp"), own("tag")]));
                        next.run().await?;
                        Ok(())
                    }
                },
            )
    };
    let app = |plugin: Plugin| {
        let force = Plugin::new("@acme/force").on_command_attach(|command| {
            if command.name() == Some("history") {
                command.option("force", Opt::boolean())?;
            }
            Ok(())
        });
        Application::new("notes")
            .plugins([force, plugin])
            .command(Command::new("list").action(supplied))
    };
    let built = app(plugin());
    assert_eq!(
        run(&built, &["history", "--tag", "a", "--stamp", "b"]).await,
        printed(r#"{"stamp":"b","tag":"a"}"#)
    );
    assert_eq!(seen(&notes), [json!(["b", "a"])]);
    assert_eq!(
        run(&built, &["list", "--stamp", "b"]).await,
        printed(r#"{"stamp":"b"}"#)
    );
    assert_eq!(
        run(&built, &["history", "--tag", "a", "--force"])
            .await
            .status,
        0
    );
    assert_eq!(
        run(&built, &["history", "--stamp", "b", "--force"])
            .await
            .status,
        2
    );
    let edited = plugin().with_options(|edits| {
        edits.named("stamp").rename("label");
    });
    assert_eq!(
        rule_text(&app(edited).inspect().unwrap_err()),
        "Plugin \"@acme/stamp\" attaches option \"stamp\" to Command \"history\" and uses that name for an option it declares there. Declare one of the two options under another name in the plugin."
    );
}

#[test]
fn an_attached_option_never_takes_the_name_an_action_reads_another_by() {
    let plugin = || {
        let (_, tags) = stamps();
        Plugin::new("@acme/stamp")
            .commands([Command::new("history")
                .option("tag", Opt::string())
                .action(NONE)])
            .on_command_attach(move |command| {
                if command.has_action() {
                    command.attach_options(&tags)?;
                }
                Ok(())
            })
    };
    // The edit parts the public names, and the action would still read both as `tag`.
    let edited = plugin().with_options(|edits| {
        edits.named("stamp").rename("label");
    });
    for plugin in [plugin(), edited] {
        let fault = Application::new("notes")
            .plugins([plugin])
            .inspect()
            .unwrap_err();
        assert_eq!(rule_name(&fault), "option-declared-twice");
        assert_eq!(
            rule_text(&fault),
            "Plugin \"@acme/stamp\" attaches option \"tag\" to Command \"history\" and uses that name for an option it declares there. Declare one of the two options under another name in the plugin."
        );
    }
}

// A source, a provider, and a failure hook.

const LINK: Extension<OptionTarget, String> = Extension::new("@acme/files/link");

#[tokio::test]
async fn a_source_reads_its_own_options_and_answers_by_public_name() {
    let notes = Seen::default();
    let read = Arc::clone(&notes);
    let source = ConfigurationSource::new(&LINK, move |ctx: SourceContext<NoOptions>| {
        let notes = Arc::clone(&read);
        async move {
            let request = &ctx.requests[0];
            notes.lock().unwrap().push(json!({
                "file": ctx.own_option("file").map(|node| reported_spelling(&node)),
                "public": ctx.own_option("settings").is_some(),
                "request": request.name(),
            }));
            Ok(BTreeMap::from([(
                request.name().to_owned(),
                SourceAnswer::new(SourceValue::String("filled".to_owned()), "a file"),
            )]))
        }
    });
    let plugin = Plugin::new("@acme/files")
        .option("file", Opt::string())
        .source(source)
        .with_options(|edits| {
            edits.named("file").rename("settings");
        });
    let theme = Plugin::new("@acme/theme")
        .option(
            "theme",
            Opt::string().extend([LINK.value("theme".to_owned())]),
        )
        .with_options(|edits| {
            edits.named("theme").rename("look");
        });
    let app = Application::new("kit")
        .plugins([plugin, theme])
        .global_option("file", Opt::string())
        .action(|ctx: Context| async move {
            let look: Option<String> = ctx.option("look")?;
            ctx.out.print(&look.unwrap_or_default()).await
        });
    assert_eq!(run(&app, &["--file", "x"]).await, printed("filled"));
    assert_eq!(
        seen(&notes),
        [json!({ "file": "--settings", "public": false, "request": "look" })]
    );
}

#[derive(Inputs)]
struct ConfigGlobal {
    #[option]
    config: Option<String>,
}

fn pool() -> Provider<String> {
    Provider::new("acmePool", |ctx: ProviderContext| async move {
        let globals: ConfigGlobal = ctx.globals()?;
        let node = ctx.own_option("config").map(|node| node.name().to_owned());
        Ok(format!("{:?} {node:?}", globals.config))
    })
}

#[tokio::test]
async fn a_provider_reads_the_names_of_the_plugin_it_states_and_public_names_without_one() {
    let app = |provider: Provider<String>| {
        let opened = provider.clone();
        let plugin = Plugin::new("@acme/database")
            .option("config", Opt::string())
            .with_options(|edits| {
                edits.named("config").rename("database");
            });
        Application::new("kit")
            .plugins([plugin])
            .global_option("config", Opt::string())
            .command(
                Command::new("show")
                    .uses([&provider])
                    .action(move |ctx: Context| {
                        let opened = opened.clone();
                        async move { ctx.out.print(ctx.provided(&opened)?.as_str()).await }
                    }),
            )
    };
    let words = ["show", "--config", "ci", "--database", "db"];
    assert_eq!(
        run(&app(pool().plugin("@acme/database")), &words).await,
        printed("Some(\"db\") Some(\"database\")")
    );
    assert_eq!(
        run(&app(pool()), &words).await,
        printed("Some(\"ci\") Some(\"config\")")
    );
}

/// An application that renames the `config` a provider's plugin declares, on whose own Command the
/// provider is built. `taken` gives the released name to an option of the application's.
fn released(provider: &AnyProvider, taken: bool) -> App {
    let plugin = Plugin::new("@acme/database")
        .option("config", Opt::string())
        .commands([Command::new("migrate")
            .uses([provider.clone()])
            .action(NONE)])
        .with_options(|edits| {
            edits.named("config").rename("database");
        });
    let app = Application::new("kit").plugins([plugin]);
    let app = if taken {
        app.global_option("config", Opt::string())
    } else {
        app.global_option("other", Opt::string())
    };
    app.command(Command::new("up").action(|ctx: Context| async move {
        let nested = ctx
            .invoke(&["migrate"], InvocationValues::new(), InvokeOptions::new())
            .await;
        match nested {
            InvocationOutcome::Failed { failure, .. } => Err(failure),
            _ => Ok(()),
        }
    }))
}

#[tokio::test]
async fn a_provider_without_its_plugin_faults_on_a_name_the_application_released() {
    let named =
        |ctx: ProviderContext| async move { ctx.options.option::<Option<String>>("config") };
    let typed = |ctx: ProviderContext| async move { Ok(ctx.globals::<ConfigGlobal>()?.config) };
    let inner = Provider::new("pool", named);
    let outer = Provider::new("session", |_: ProviderContext| async { Ok(()) }).uses([&inner]);
    let providers: [AnyProvider; 4] = [
        inner.into(),
        Provider::new("pool", typed).into(),
        Provider::persistent("pool", named).into(),
        outer.into(),
    ];
    for provider in &providers {
        for taken in [false, true] {
            let app = released(provider, taken);
            // A run nested in another's reaches the provider through its own Command.
            for words in [&["migrate"][..], &["up"]] {
                let ran = run(&app, words).await;
                assert_eq!((ran.status, ran.stdout.as_str()), (1, ""), "{}", ran.stderr);
                assert_eq!(panic_rule(&ran.stderr), "provider-plugin");
                let text = ran.stderr.split_whitespace().collect::<Vec<_>>().join(" ");
                assert!(
                    text.contains("Provider \"pool\" reads option \"config\", which this application renamed \"database\" for plugin \"@acme/database\"."),
                    "{text}"
                );
                assert!(
                    text.ends_with("Call .plugin(\"@acme/database\") on the provider, so it reads the plugin's options by the names the plugin declares."),
                    "{text}"
                );
            }
        }
    }
}

/// Another plugin's option on a plugin's Command shares the declared name of that plugin's global
/// option once the application renames either.
#[tokio::test]
async fn an_attached_option_shares_the_declared_name_of_the_commands_own_global_option() {
    let paper = || {
        Plugin::new("@acme/paper")
            .option("format", Opt::string())
            .commands([Command::new("report").action(|ctx: Context| async move {
                let format: Option<String> = ctx.option("format")?;
                ctx.out.print(&format!("{format:?}")).await
            })])
    };
    let encoder = || {
        Plugin::new("@acme/encoder").on_command_attach(|command: &mut AttachedCommand| {
            command.option("format", Opt::string())?;
            Ok(())
        })
    };
    let stock = paper().with_options(|edits| {
        edits.named("format").rename("stock");
    });
    let output = encoder().with_options(|edits| {
        edits.named("format").rename("output");
    });
    for (plugins, spelling) in [
        ([stock, encoder()], "--stock"),
        ([paper(), output], "--format"),
    ] {
        let app = Application::new("kit")
            .plugins(plugins)
            .command(Command::new("up").action(NONE));
        assert_eq!(
            run(&app, &["report", spelling, "A4"]).await,
            printed("Some(\"A4\")")
        );
    }
}

#[tokio::test]
async fn a_provider_without_its_plugin_still_reads_every_public_name() {
    let public = Provider::new("pool", |ctx: ProviderContext| async move {
        let url: Option<String> = ctx.options.option("database")?;
        ctx.out.info(&format!("url={url:?}")).await
    });
    let ran = run(
        &released(&public.into(), true),
        &["migrate", "--config", "ci", "--database", "db"],
    )
    .await;
    assert_eq!(
        (ran.status, ran.stderr.as_str()),
        (0, "ℹ url=Some(\"db\")\n")
    );
    // An application's own Command makes no claim about whose name a missing one is.
    let show = Provider::new("pool", |ctx: ProviderContext| async move {
        ctx.options.option::<Option<String>>("config")
    });
    let app = released(&AnyProvider::from(&show), false)
        .command(Command::new("show").uses([&show]).action(NONE));
    let ran = run(&app, &["show"]).await;
    assert_eq!(
        (ran.status, panic_rule(&ran.stderr)),
        (1, "input-read".to_owned())
    );
}

#[tokio::test]
async fn a_failure_hook_spells_its_plugins_options_as_the_application_does() {
    let hint = |_: &dyn loomcli_core::Failure, ctx: &FailureHookContext| {
        ["audit", "config", "trace"]
            .iter()
            .filter_map(|name| ctx.own_option(name))
            .map(|node| reported_spelling(&node))
            .collect::<Vec<_>>()
    };
    let app = kit(edited(&Seen::default()).on_failure(hint));
    let ran = run(&app, &["report", "--bogus"]).await;
    assert!(
        ran.stderr.ends_with("\n--trace\n--layout\n"),
        "{}",
        ran.stderr
    );
}

// Contexts a test builds.

#[test]
fn a_built_context_finds_the_stated_plugins_options() {
    let app = kit(edited(&Seen::default()));
    let graph = app.inspect().unwrap();
    let send = Arc::clone(graph.command(&["report", "send"]).unwrap());
    let own = |node: Option<Arc<loomcli_core::OptionNode>>| node.map(|node| node.name().to_owned());
    let layout = Some("layout".to_owned());

    let action: Context = action_context(
        ActionValues::new(NoInputs)
            .graph(Arc::clone(&graph))
            .command(&["report"]),
    );
    assert_eq!(own(action.own_option("config")), layout);
    let applications: Context = action_context(
        ActionValues::new(NoInputs)
            .graph(Arc::clone(&graph))
            .command(&["pack"]),
    );
    assert_eq!(
        own(applications.own_option("config")),
        Some("config".to_owned())
    );
    assert_eq!(
        own(applications.own_option("trace")),
        Some("trace".to_owned())
    );

    let (middleware, _, _) = middleware_context(
        MiddlewareValues::new(Some(NoInputs))
            .graph(Arc::clone(&graph))
            .plugin(AUDIT),
    );
    assert_eq!(own(middleware.own_option("config")), None);
    assert_eq!(own(middleware.own_option_on("config", &send)), layout);

    let failure = failure_hook_context(
        FailureHookValues::new("kit", &["report"])
            .graph(Arc::clone(&graph))
            .plugin(AUDIT),
    );
    assert_eq!(own(failure.own_option("config")), layout);
    assert_eq!(own(failure.own_option_on("config", &graph.root)), None);

    let stated = ProviderValues::new(NoInputs).graph(Arc::clone(&graph));
    let provider = provider_context(stated.plugin(AUDIT));
    assert_eq!(own(provider.own_option("audit")), Some("trace".to_owned()));
    let public = provider_context(ProviderValues::new(NoInputs).graph(graph));
    assert_eq!(own(public.own_option("audit")), Some("audit".to_owned()));
}

// Typed editors.

#[derive(Inputs)]
struct Loud {
    #[option]
    scope: Option<String>,
    /// The name an editor keeps for its own use.
    #[option(name = "others")]
    __others: Option<String>,
}

#[derive(Inputs)]
#[inputs(option_set)]
struct Scoped {
    #[option(name = "local-scope")]
    scope: Option<String>,
}

#[test]
fn a_mixed_editor_keeps_two_structs_with_one_field_name_apart() {
    fn mixed() -> Plugin<Loud, Scoped> {
        Plugin::typed("@acme/mixed")
    }
    let app = Application::new("notes")
        .plugins((mixed()
            .with_options(|edits| {
                edits.globals.scope.rename("everywhere");
                edits.locals.scope.rename("here");
                edits.named("others").rename("rest");
            })
            .with_options(|edits| {
                edits.named("local-scope").rename("there");
            }),))
        .command(Command::new("list").action(NONE));
    assert_eq!(
        names(&app, &["list"]),
        [vec!["everywhere", "rest"], vec!["there"]]
    );
}

/// Global options written without the derive, as the configuration plugin's are.
struct Written(Option<String>);

impl Inputs for Written {
    fn declare(declarations: Declarations) -> Declarations {
        declarations.option("scope", Opt::string())
    }

    fn extract(values: &InputValues) -> Result<Self, loomcli_core::Error> {
        values.option("scope").map(Self)
    }

    fn into_values(self) -> InputValues {
        InputValues::new().with_option("scope", self.0)
    }
}

impl GlobalInputs for Written {}

#[tokio::test]
async fn a_hand_written_options_type_takes_edits_by_declared_name() {
    let plugin = Plugin::new("@acme/written")
        .options::<Written>()
        .middleware(
            Activation::Always,
            async |ctx: MiddlewareContext<Written>, next: loomcli_core::Next| {
                let scope = ctx.options.and_then(|options| options.0);
                ctx.out.print(&format!("{scope:?}")).await?;
                next.run().await?;
                Ok(())
            },
        )
        .with_options(|edits| {
            edits.named("scope").rename("area");
        });
    let app = Application::new("notes").plugins((plugin,)).action(NONE);
    assert_eq!(run(&app, &["--area", "a"]).await, printed("Some(\"a\")"));
}

// Faults.

#[test]
fn a_renamed_global_option_collides_where_the_application_is_built() {
    let trace = || {
        Plugin::new(AUDIT)
            .option("audit", Opt::boolean())
            .with_options(|edits| {
                edits.named("audit").rename("trace");
            })
    };
    let rename = "Rename the option with with_options(), rename the";
    assert_eq!(
        thrown(|| drop(
            Application::new("kit")
                .plugins([trace()])
                .global_option("trace", Opt::string())
        )),
        format!(
            "Plugin \"@acme/audit\" option \"audit\", renamed \"trace\", takes the name of the global option \"trace\". {rename} global option, or omit the plugin."
        )
    );
    let other = Plugin::new("@acme/other").option("trace", Opt::boolean());
    assert_eq!(
        thrown(move || drop(Application::new("kit").plugins([other, trace()]))),
        "Plugin \"@acme/other\" option \"trace\" takes the name of plugin \"@acme/audit\" option \"audit\", renamed \"trace\". Rename the option with with_options(), or install one of the two plugins."
    );
    assert_eq!(
        thrown(|| drop(
            Application::new("kit").plugins([trace()]).command(
                Command::new("pack")
                    .option("mark", Opt::string().aliases(["trace"]))
                    .action(NONE)
            )
        )),
        "Option spelling \"--trace\" is used by plugin \"@acme/audit\" option \"audit\", renamed \"trace\", and the local option \"mark\" on Command \"pack\". Edit the option with with_options(), change the spelling of the Command's option, or omit the plugin."
    );
}

#[test]
fn a_renamed_option_of_a_plugins_command_collides_with_the_owner_named() {
    let plugin = |public: &'static str| {
        Plugin::new(AUDIT)
            .commands([Command::new("report")
                .command(
                    Command::new("send")
                        .option("config", Opt::string())
                        .action(NONE),
                )
                .action(NONE)])
            .with_options(move |edits| {
                edits.named("config").rename(public);
            })
    };
    assert_eq!(
        thrown(|| drop(
            Application::new("kit")
                .plugins([plugin("layout")])
                .global_option("layout", Opt::string())
        )),
        "Plugin \"@acme/audit\" option \"config\", renamed \"layout\", on Command \"send\" takes the name of the global option \"layout\". Rename the option with with_options(), rename the global option, or omit the plugin."
    );
    let hooked = Plugin::new("@acme/hook").on_command_attach(|command| {
        if command.name() == Some("send") {
            command.option("layout", Opt::string())?;
        }
        Ok(())
    });
    let fault = Application::new("kit")
        .plugins([plugin("layout"), hooked])
        .inspect()
        .unwrap_err();
    assert_eq!(rule_name(&fault), "option-declared-twice");
    assert_eq!(
        rule_text(&fault),
        "Plugin \"@acme/hook\" declares option \"layout\" on Command \"send\", which is already declared as option \"config\", renamed \"layout\", of plugin \"@acme/audit\". Rename the option with with_options(), or install one of the two plugins."
    );
}

#[test]
fn one_name_on_separate_commands_and_a_swap_are_no_collision() {
    let plugin = Plugin::new(AUDIT)
        .option("audit", Opt::boolean())
        .option("level", Opt::string())
        .commands([
            Command::new("one")
                .option("first", Opt::string())
                .action(NONE),
            Command::new("two")
                .option("second", Opt::string())
                .action(NONE),
        ])
        .with_options(|edits| {
            edits.named("first").rename("same");
            edits.named("second").rename("same");
            edits.named("audit").rename("level");
            edits.named("level").rename("audit");
        });
    let app = Application::new("kit").plugins([plugin]);
    assert_eq!(
        names(&app, &["one"]),
        [vec!["level", "audit"], vec!["same"]]
    );
    assert_eq!(names(&app, &["two"])[1], ["same"]);
}

#[test]
fn an_attached_option_never_repeats_a_name_its_plugins_command_declares() {
    let plugin = Plugin::new(AUDIT)
        .commands([Command::new("report")
            .argument("path", Arg::string())
            .option("config", Opt::string())
            .action(NONE)])
        .on_command_attach(|command| {
            if command.has_action() {
                command.option("config", Opt::string())?;
            }
            Ok(())
        });
    let fault = Application::new("kit")
        .plugins([plugin])
        .inspect()
        .unwrap_err();
    assert_eq!(
        rule_text(&fault),
        "Plugin \"@acme/audit\" attaches option \"config\" to Command \"report\" and uses that name for an option it declares there. Declare one of the two options under another name in the plugin."
    );
}
