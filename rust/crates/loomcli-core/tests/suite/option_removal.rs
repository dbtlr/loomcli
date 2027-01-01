//! Options an edit removes, and the extension values an edit adds.
//!
//! Acceptance plan, over `docs/core/options.md#removing-an-option`,
//! `docs/core/plugin-contract.md#a-removed-option`, and `docs/core/extensions.md`. Unless a test
//! says otherwise, the application takes each name its edits release.
//!
//! - Release. Name, spellings, variable, configuration key, stdin claim, and mark each pass to
//!   another option, and no route supplies the removed one.
//! - Reads. Every kind of option reads as omitted, typed and by name, in the middleware, an action,
//!   a source, a provider, a failure hook, and a validator, on a run that succeeds or fails.
//! - Activation. A sole trigger, one of two triggers, an always-active middleware, two installations.
//! - Groups. Each reduction and each refusal, for a set, a plugin's Command, and a hook's groups.
//! - Finality. `disable()` then a setter, a later edit, and a repeated `disable()`, through a field,
//!   `named`, and a settings builder. Turning off CLI input stays reversible.
//! - Layers. Ordinary and collecting extension values over a set's and a plugin's own.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use crate::support::faults::{panic_message, panic_rule, rule_name, rule_text, thrown};
use crate::support::{Ran, fields, record_json, run, run_with, usage};
use loomcli_core::{
    Activation, AnyPlugin, Application, Command, ConfigurationSource, Content, Context,
    EditOptions, Extension, FailureFacts, Group, Inputs, InvocationOutcome, InvocationValues,
    InvokeOptions, Issue, MiddlewareContext, NoInputs, NoOptions, NoResult, OmissionValidator, Opt,
    OptionClaim, OptionEdits, OptionSet, OptionTarget, Outcome, Plugin, Polarity, Provider,
    ProviderContext, SourceAnswer, SourceContext, SourceValue, ValidationContext, Validator,
    ValueLink, WithOptions, missing_input_error, read_extension, validate_linked_value,
};
use serde_json::{Value, json};

const STAMP: &str = "@acme/stamp";
const LINK: Extension<OptionTarget, String> = Extension::new("@acme/link");

type App = Application<NoInputs, NoResult, Group>;
type Seen = Arc<Mutex<Vec<Value>>>;

fn seen(notes: &Seen) -> Vec<Value> {
    std::mem::take(&mut *notes.lock().unwrap())
}

fn printed(stdout: &str) -> Ran {
    Ran {
        status: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

fn unknown(program: &str, word: &str) -> Ran {
    usage(&format!(
        "{program}: Unknown option \"{word}\". Supply a declared option; prefix a hyphenated path with \"./\"."
    ))
}

const NONE: fn(Context) -> std::future::Ready<Outcome> = |_| std::future::ready(Ok(()));

/// Uppercases a value, and answers `NOWHERE` for an omission.
#[derive(Clone, Copy)]
struct Region;

impl Validator for Region {
    type Output = String;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        Ok(input.to_uppercase())
    }
}

impl OmissionValidator for Region {
    fn validate_omission(&self, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        Ok("NOWHERE".to_owned())
    }
}

/// One global option of each kind and polarity.
#[derive(Inputs)]
struct StampOptions {
    #[option(short = 'a', aliases = ["record"], env = "STAMP_AUDIT")]
    audit: bool,
    #[option(polarity = "negative")]
    cache: bool,
    #[option(polarity = "both")]
    pace: bool,
    #[option(count, short = 't')]
    trace: u8,
    #[option(default = "plain", validate = Region, env = "STAMP_MODE")]
    mode: String,
    #[option]
    limit: Option<String>,
    #[option]
    tags: Vec<String>,
    #[option(arity, default = ["1", "2"])]
    size: [String; 2],
}

impl StampOptions {
    fn json(&self) -> Value {
        json!([
            self.audit, self.cache, self.pace, self.trace, self.mode, self.limit, self.tags,
            self.size
        ])
    }
}

const NAMES: [&str; 8] = [
    "audit", "cache", "pace", "trace", "mode", "limit", "tags", "size",
];

/// What an invocation that omits every option of the plugin reads.
fn omitted() -> Value {
    json!([false, true, false, 0, "PLAIN", null, [], ["1", "2"]])
}

/// A plugin that knows nothing of edits. Its middleware records every read it makes.
fn stamp(notes: &Seen, activation: Activation) -> Plugin<StampOptions> {
    let read = Arc::clone(notes);
    let show = Command::new("show").action(|ctx: Context| async move {
        let globals: StampOptions = ctx.globals()?;
        let named = json!([
            ctx.option::<bool>("cache")?,
            ctx.option::<bool>("mode").is_err(),
            ctx.option::<Option<String>>("mode")?,
        ]);
        let nodes = NAMES.map(|name| ctx.own_option(name).is_some());
        let line = json!({
            "globals": globals.json(), "named": named, "nodes": nodes,
            "supplied": record_json(&ctx.supplied.options),
        });
        ctx.out.print(&line.to_string()).await
    });
    Plugin::new(STAMP)
        .options::<StampOptions>()
        .commands([show])
        .middleware(
            activation,
            move |ctx: MiddlewareContext<StampOptions>, next| {
                let notes = Arc::clone(&read);
                async move {
                    let own = &ctx.own_options;
                    let note = json!({
                        "options": ctx.options.as_ref().map(StampOptions::json),
                        "mode": ctx.option::<Option<String>>("mode")?,
                        "own": [
                            json!(own.option::<Option<bool>>("cache")?),
                            json!(own.option::<Option<String>>("mode")?),
                        ],
                        "routed": ctx.routing_option::<Option<String>>("mode")?,
                        "nodes": NAMES.iter().filter(|name| ctx.own_option(name).is_some()).count(),
                        "spellings": ctx.spellings.iter().count(),
                    });
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        )
}

fn without_all(plugin: Plugin<StampOptions>) -> Plugin<StampOptions> {
    plugin.with_options(|edits| {
        for edit in [
            &mut edits.audit,
            &mut edits.cache,
            &mut edits.pace,
            &mut edits.trace,
            &mut edits.mode,
            &mut edits.limit,
            &mut edits.tags,
            &mut edits.size,
        ] {
            edit.disable();
        }
    })
}

/// An application with another option under each name the plugin gave up.
fn taken(plugin: impl Into<AnyPlugin>) -> App {
    let app = Application::new("notes").plugins([plugin.into()]);
    let app = app
        .global_option("audit", Opt::string().short('a').aliases(["record"]))
        .global_option("mode", Opt::string().env(["STAMP_MODE"]))
        .global_option("cache", Opt::string().env(["STAMP_AUDIT"]));
    let relay = Command::new("relay").action(|ctx: Context| async move {
        let values = InvocationValues::new().option("mode", "fast");
        match ctx.invoke(&["show"], values, InvokeOptions::new()).await {
            InvocationOutcome::Completed { output, .. } => ctx.out.print(&output).await,
            InvocationOutcome::Failed { failure, .. } => Err(failure),
            _ => Ok(()),
        }
    });
    app.command(relay)
        .command(Command::new("list").action(|ctx: Context| async move {
            let line = json!([
                ctx.option::<Option<String>>("audit")?,
                ctx.option::<Option<String>>("mode")?,
                ctx.option::<Option<String>>("cache")?,
            ]);
            ctx.out.print(&line.to_string()).await
        }))
}

// Release and reads.

#[tokio::test]
async fn a_removed_option_reads_as_omitted_and_never_as_the_option_that_took_its_name() {
    let notes = Seen::default();
    let app = taken(without_all(stamp(&notes, Activation::Always)));
    let graph = app.inspect().unwrap();
    let names: Vec<&str> = graph.globals.iter().map(|option| option.name()).collect();
    assert_eq!(names, ["audit", "mode", "cache"]);
    let text = serde_json::to_string(&*graph).unwrap();
    assert!(!text.contains("tags") && !text.contains(STAMP), "{text}");

    let quiet = json!({
        "options": omitted(), "mode": "PLAIN", "own": [true, "PLAIN"], "routed": null,
        "nodes": 0, "spellings": 0,
    });
    let words = ["list", "-a", "Ada", "--mode", "fast"];
    let env = &[("STAMP_AUDIT", "true"), ("STAMP_MODE", "slow")];
    assert_eq!(
        run_with(&app, fields(&words, env)).await,
        printed(r#"["Ada","fast","true"]"#)
    );
    assert_eq!(seen(&notes), std::slice::from_ref(&quiet));

    // The plugin's own Command, by argv and by name.
    let shown = json!({
        "globals": omitted(), "named": [true, true, "PLAIN"], "nodes": vec![false; 8], "supplied": {},
    });
    let ran = run(&app, &["show", "--mode", "fast", "--record", "Ada"]).await;
    assert_eq!(serde_json::from_str::<Value>(&ran.stdout).unwrap(), shown);
    let values = InvocationValues::new().option("mode", "fast");
    let InvocationOutcome::Completed { output, .. } = app
        .invoke(&["show"], values, InvokeOptions::new(), None)
        .await
    else {
        panic!("the call completes")
    };
    assert_eq!(serde_json::from_str::<Value>(&output).unwrap(), shown);
    assert_eq!(seen(&notes), [quiet.clone(), quiet.clone()]);

    // A call nested in the application's own action.
    let relayed = run(&app, &["relay", "--mode", "outer"]).await;
    assert_eq!(
        serde_json::from_str::<Value>(&relayed.stdout).unwrap(),
        shown
    );
    assert_eq!(seen(&notes), [quiet.clone(), quiet.clone()]);

    // A held fault leaves the same reads.
    assert_eq!(
        run(&app, &["list", "--mode", "fast", "--bogus"]).await,
        unknown("notes", "--bogus")
    );
    assert_eq!(seen(&notes), [quiet]);
    // An unknown command validates nothing, so every option reads as absent.
    let routed = json!({
        "options": null, "mode": null, "own": [null, null], "routed": null, "nodes": 0,
        "spellings": 0,
    });
    assert_eq!(run(&app, &["--mode", "fast", "nope"]).await.status, 2);
    assert_eq!(seen(&notes), [routed]);
}

#[tokio::test]
async fn no_spelling_variable_or_named_value_supplies_an_unclaimed_removed_option() {
    let notes = Seen::default();
    let app = Application::new("notes")
        .plugins([without_all(stamp(&notes, Activation::Always))])
        .command(Command::new("list").action(NONE));
    for word in [
        "--audit",
        "-a",
        "--record",
        "--no-cache",
        "--pace",
        "--no-pace",
        "--trace",
        "--mode=x",
    ] {
        let shown = word.split('=').next().unwrap();
        assert_eq!(run(&app, &["list", word]).await, unknown("notes", shown));
    }
    seen(&notes);
    let env = &[("STAMP_AUDIT", "nonsense"), ("STAMP_MODE", "slow")];
    assert_eq!(run_with(&app, fields(&["list"], env)).await.status, 0);
    assert_eq!(seen(&notes)[0]["options"], omitted());
    let outcome = app
        .invoke(
            &["list"],
            InvocationValues::new().option("mode", "x"),
            InvokeOptions::new(),
            None,
        )
        .await;
    let InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("the call fails")
    };
    assert_eq!(
        failure.failure().unwrap().message(),
        "Unknown option \"mode\". Supply the name of a declared option."
    );
}

#[tokio::test]
async fn an_omission_its_validator_rejects_fails_under_the_declared_name() {
    struct Strict;
    impl Validator for Strict {
        type Output = String;
        fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
            Ok(input.to_owned())
        }
    }
    impl OmissionValidator for Strict {
        fn validate_omission(&self, context: &ValidationContext) -> Result<String, Vec<Issue>> {
            let issue = format!("{} {} is needed.", context.input.name, context.public_name);
            Err(vec![Issue::new(issue)])
        }
    }
    let show = Command::new("show")
        .option("mode", Opt::string().validate_omitted(Strict))
        .action(NONE);
    let plugin = Plugin::new(STAMP)
        .commands([show])
        .with_options(|edits| edits.named("mode").disable());
    let app = Application::new("notes")
        .plugins([plugin])
        .global_option("mode", Opt::string());
    assert_eq!(
        run(&app, &["show", "--mode", "x"]).await,
        usage("notes: Option \"mode\": mode mode is needed.")
    );
}

#[tokio::test]
async fn a_removed_options_invalid_default_is_still_the_plugins_fault() {
    let app = Application::new("notes")
        .plugins([Plugin::new(STAMP)
            .option(
                "level",
                Opt::string()
                    .default("loud")
                    .validate(crate::support::validators::OneOf(&["info"], "Supply info.")),
            )
            .with_options(|edits| edits.named("level").disable())])
        .command(Command::new("list").action(NONE));
    let ran = run(&app, &["list"]).await;
    assert_eq!(ran.status, 1);
    assert!(ran.stderr.contains("invalid default"), "{}", ran.stderr);
    assert!(ran.stderr.contains("option \"level\"") || ran.stderr.contains("Option \"level\""));
}

/// Every option of a plugin Command, content and its stdin claim included.
#[derive(Inputs)]
struct PackInputs {
    #[option(stdin)]
    note: Option<Content>,
    #[option]
    files: Vec<Content>,
    #[option]
    label: Option<String>,
    #[option(validate = Region, validate_omitted)]
    region: String,
}

#[tokio::test]
async fn a_plugin_commands_action_reads_its_removed_options_as_omitted_and_stdin_is_free() {
    let pack =
        Command::new("pack")
            .inputs::<PackInputs>()
            .action(|ctx: Context<PackInputs>| async move {
                let named: Option<String> = ctx.option("label")?;
                let line = json!([
                    ctx.inputs.note.is_none(),
                    ctx.inputs.files.len(),
                    ctx.inputs.label,
                    ctx.inputs.region,
                    named,
                    record_json(&ctx.supplied.options),
                ]);
                ctx.out.print(&line.to_string()).await
            });
    let plugin = Plugin::new(STAMP).commands([pack]).with_options(|edits| {
        for name in ["note", "files", "label", "region"] {
            edits.named(name).disable();
        }
    });
    // Another plugin takes the name, the letter, and the stdin claim on the same Command.
    let other = Plugin::new("@acme/other").on_command_attach(|command| {
        if command.name() == Some("pack") {
            command
                .option("label", Opt::content().stdin().short('l'))?
                .option("note", Opt::string())?;
        }
        Ok(())
    });
    let app = Application::new("notes")
        .plugins([plugin, other])
        .global_option("files", Opt::string());
    let words = ["pack", "--files", "x", "--note", "theirs"];
    assert_eq!(
        run_with(&app, fields(&words, &[]).stdin("piped")).await,
        printed("[true,0,null,\"NOWHERE\",null,{}]")
    );
}

#[tokio::test]
async fn a_standalone_stdin_keeps_its_place_among_the_inputs_an_edit_leaves() {
    use loomcli_core::Stdin;
    use loomcli_testing::{MockFields, MockTerminal, StreamName};
    let read = Command::new("read")
        .option("first", Opt::string())
        .option("second", Opt::string().required())
        .stdin(Stdin::new().required())
        .option("third", Opt::string().required())
        .action(NONE);
    let plugin = Plugin::new(STAMP)
        .commands([read])
        .with_options(|edits| edits.named("first").disable());
    let app = Application::new("notes").plugins([plugin]);
    let keyboard = MockTerminal::new(80, 24)
        .streams(Vec::<StreamName>::new())
        .keys(Vec::<&str>::new());
    let ran = run_with(&app, MockFields::new().argv(["read"]).terminal(keyboard)).await;
    let lines: Vec<&str> = ran.stderr.lines().collect();
    assert!(lines[0].contains("\"--second\""), "{}", ran.stderr);
    assert!(lines[1].contains("Stdin:"), "{}", ran.stderr);
    assert!(lines[2].contains("\"--third\""), "{}", ran.stderr);
}

#[tokio::test]
async fn a_mark_passes_to_another_option() {
    let plugin = Plugin::new(STAMP)
        .option("quiet", Opt::count().quiet())
        .with_options(|edits| edits.named("quiet").disable());
    let app = Application::new("notes")
        .plugins([plugin])
        .global_option("hush", Opt::count().quiet())
        .command(
            Command::new("list").action(|ctx: Context| async move { ctx.out.info("shown").await }),
        );
    assert_eq!(run(&app, &["list"]).await.stderr, "ℹ shown\n");
    assert_eq!(run(&app, &["list", "--hush"]).await.stderr, "");
}

#[tokio::test]
async fn a_source_reads_its_own_removed_option_and_receives_no_request_for_one() {
    let notes = Seen::default();
    let read = Arc::clone(&notes);
    let source = ConfigurationSource::new(&LINK, move |ctx: SourceContext<StampOptions>| {
        let notes = Arc::clone(&read);
        async move {
            let names: Vec<&str> = ctx.requests.iter().map(|option| option.name()).collect();
            notes.lock().unwrap().push(json!({
                "own": ctx.options.json(), "node": ctx.own_option("mode").is_some(),
                "requests": names,
            }));
            let answer = SourceAnswer::new(SourceValue::String("filled".to_owned()), "a file");
            Ok(BTreeMap::from([("theme".to_owned(), answer)]))
        }
    });
    let bound = || Opt::string().extend([LINK.value("theme".to_owned())]);
    let files = without_all(
        Plugin::new("@acme/files")
            .options::<StampOptions>()
            .source(source),
    );
    let look = Plugin::new("@acme/look")
        .option("theme", bound())
        .option("accent", bound())
        .with_options(|edits| {
            edits.named("theme").disable();
            edits.named("accent").disable();
        });
    let app = Application::new("notes")
        .plugins((files, look))
        .global_option("mode", Opt::string())
        .global_option("theme", bound())
        .command(Command::new("list").action(|ctx: Context| async move {
            let theme: Option<String> = ctx.option("theme")?;
            ctx.out.print(&theme.unwrap_or_default()).await
        }));
    assert_eq!(run(&app, &["list", "--mode", "x"]).await, printed("filled"));
    assert_eq!(
        seen(&notes),
        [json!({ "own": omitted(), "node": false, "requests": ["theme"] })]
    );
}

#[tokio::test]
async fn a_provider_reads_the_removed_option_of_its_plugin_and_faults_without_one() {
    fn pool() -> Provider<String> {
        Provider::new("pool", |ctx: ProviderContext| async move {
            let mode: Option<String> = ctx.options.option("mode")?;
            Ok(format!("{mode:?} {}", ctx.own_option("mode").is_some()))
        })
    }
    let app = |provider: Provider<String>| {
        let opened = provider.clone();
        let open = Command::new("open")
            .uses([&provider])
            .action(move |ctx: Context| {
                let opened = opened.clone();
                async move { ctx.out.print(ctx.provided(&opened)?.as_str()).await }
            });
        let plugin = Plugin::new(STAMP)
            .option("mode", Opt::string().default("plain"))
            .commands([open])
            .with_options(|edits| edits.named("mode").disable());
        Application::new("notes")
            .plugins([plugin])
            .global_option("mode", Opt::string())
            .command(Command::new("list").action(NONE))
    };
    let words = ["open", "--mode", "fast"];
    assert_eq!(
        run(&app(pool().plugin(STAMP)), &words).await,
        printed("Some(\"plain\") false")
    );
    let ran = run(&app(pool()), &words).await;
    assert_eq!(ran.status, 1);
    assert_eq!(panic_rule(&ran.stderr), "provider-plugin");
    let text = ran.stderr.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        text.contains("Provider \"pool\" reads option \"mode\", which this application removed from plugin \"@acme/stamp\"."),
        "{text}"
    );
}

#[tokio::test]
async fn a_failure_hook_a_question_and_a_validator_never_reach_the_option_that_took_the_name() {
    struct Note(Seen);
    impl Validator for Note {
        type Output = String;
        fn validate(&self, input: &str, ctx: &ValidationContext) -> Result<String, Vec<Issue>> {
            let supplied = ctx.supplied.as_ref().map(|all| record_json(&all.options));
            self.0.lock().unwrap().push(json!(supplied));
            Ok(input.to_owned())
        }
    }
    let notes = Seen::default();
    let asked = Arc::clone(&notes);
    let ask = Command::new("ask")
        .option("name", Opt::string())
        .option("size", Opt::string().validate(Note(Arc::clone(&notes))))
        .action(move |ctx: Context| {
            let notes = Arc::clone(&asked);
            async move {
                for name in ["name", "region"] {
                    let link = ValueLink::option(name, "Which?");
                    let value = validate_linked_value::<String, _, _>(&ctx, &link, "x")?;
                    notes.lock().unwrap().push(json!(value.is_ok()));
                }
                Err(missing_input_error(
                    &ctx,
                    &ValueLink::option("name", "Which?"),
                ))
            }
        });
    let plugin = Plugin::new(STAMP)
        .option("region", Opt::string())
        .commands([ask])
        .on_failure(|_, ctx| {
            let found = ["name", "region"].map(|name| ctx.own_option(name).is_some());
            Some(format!("found {found:?}"))
        })
        .with_options(|edits| {
            edits.named("name").disable();
            edits.named("region").disable();
        });
    let other = Plugin::new("@acme/other").on_command_attach(|command| {
        if command.name() == Some("ask") {
            command
                .option("name", Opt::string())?
                .option("region", Opt::string())?;
        }
        Ok(())
    });
    let app = Application::new("notes").plugins([plugin, other]);
    let ran = run(
        &app,
        &["ask", "--name", "a", "--region", "b", "--size", "9"],
    )
    .await;
    assert_eq!(ran.status, 1);
    assert_eq!(panic_rule(&ran.stderr), "missing-input-name");
    assert!(
        ran.stderr.contains("found [false, false]"),
        "{}",
        ran.stderr
    );
    assert_eq!(
        seen(&notes),
        [json!({ "size": "9" }), json!(true), json!(true)]
    );
}

#[tokio::test]
async fn a_remap_word_for_a_removed_option_reports_the_original_spelling() {
    let plugin = Plugin::new(STAMP)
        .option("audit", Opt::string().short('a').aliases(["record"]))
        .option("pace", Opt::boolean().polarity(Polarity::Both))
        .on_unknown_option(|option| {
            let word = match option.spelling {
                "--one" => "--audit=x",
                "--two" => "-ax",
                "--three" => "--record=x",
                "--four" => "--no-pace",
                _ => return Ok(None),
            };
            Ok(Some(OptionClaim::flag().remap([word])))
        })
        .with_options(|edits| {
            edits.named("audit").disable();
            edits.named("pace").disable();
        });
    let app = Application::new("notes")
        .plugins([plugin])
        .global_option("audit", Opt::string().short('a').aliases(["record"]))
        .global_option("pace", Opt::boolean().polarity(Polarity::Both))
        .command(Command::new("list").action(NONE));
    for word in ["--one", "--two", "--three", "--four"] {
        assert_eq!(run(&app, &["list", word]).await, unknown("notes", word));
    }
}

// Activation.

#[tokio::test]
async fn a_removed_trigger_never_activates_and_the_other_triggers_still_do() {
    let triggers = || Activation::options(["audit", "trace"]);
    let notes = Seen::default();
    let both = taken(stamp(&notes, triggers()).with_options(|edits| {
        edits.audit.disable();
        edits.mode.disable();
        edits.cache.disable();
    }));
    let env = &[("STAMP_AUDIT", "true")];
    assert_eq!(
        run_with(&both, fields(&["list", "--audit", "x"], env))
            .await
            .status,
        0
    );
    assert_eq!(seen(&notes), Vec::<Value>::new());
    assert_eq!(run(&both, &["list", "-t", "--audit", "x"]).await.status, 0);
    let note = &seen(&notes)[0];
    assert_eq!(note["options"][0], json!(false));
    assert_eq!(note["options"][3], json!(1));
    assert_eq!(note["spellings"], json!(1));

    // The sole trigger.
    let sole = taken(without_all(stamp(&notes, Activation::options(["audit"]))));
    assert_eq!(
        run_with(&sole, fields(&["list", "--audit", "x"], env))
            .await
            .status,
        0
    );
    assert_eq!(seen(&notes), Vec::<Value>::new());

    // The same plugin untouched, beside the edited application.
    let plain = Application::new("plain")
        .plugins([stamp(&notes, triggers())])
        .command(Command::new("list").action(NONE));
    assert_eq!(run(&plain, &["list", "--audit"]).await.status, 0);
    assert_eq!(seen(&notes)[0]["options"][0], json!(true));
}

// Attached options beside a global option, a Command, and another plugin.

#[derive(Inputs)]
#[inputs(option_set, requires("group", "label"))]
struct LabelOptions {
    #[option]
    label: Option<String>,
    #[option]
    group: Option<String>,
}

#[derive(Inputs)]
struct TraceOptions {
    #[option]
    trace: bool,
}

fn labels(notes: &Seen) -> Plugin<TraceOptions, LabelOptions> {
    let read = Arc::clone(notes);
    Plugin::typed("@acme/labels")
        .commands([Command::new("history").action(NONE)])
        .middleware(
            Activation::Always,
            move |ctx: MiddlewareContext<TraceOptions>, next| {
                let notes = Arc::clone(&read);
                async move {
                    let own = |name: &str| ctx.own_options.option::<Option<String>>(name);
                    let routed = ctx.routing_option::<Option<String>>("group")?;
                    let note = json!([
                        own("label")?,
                        own("group")?,
                        ctx.own_options.validated("group"),
                        routed,
                        ctx.own_option("group").is_some(),
                    ]);
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        )
}

#[tokio::test]
async fn an_attached_option_goes_from_every_command_and_keeps_its_plugins_reads_apart() {
    let notes = Seen::default();
    let plugin = labels(&notes).with_options(|edits| {
        edits.globals.trace.disable();
        edits.locals.group.disable();
    });
    let format = Plugin::new("@acme/format")
        .option("format", Opt::string())
        .on_command_attach(|command| {
            command.option("trace", Opt::boolean())?;
            Ok(())
        });
    let app = Application::new("notes").plugins((format, plugin)).command(
        Command::new("list")
            .option("group", Opt::string())
            .action(|ctx: Context| async move {
                ctx.out
                    .print(&record_json(&ctx.supplied.options).to_string())
                    .await
            }),
    );
    let graph = app.inspect().unwrap();
    for path in ["list", "history"] {
        let command = graph.command(&[path]).unwrap();
        assert!(command.option_groups.is_empty());
    }
    assert_eq!(
        run(&app, &["list", "--group", "g", "--label", "l", "--trace"]).await,
        printed(r#"{"group":"g","label":"l","trace":true}"#)
    );
    assert_eq!(seen(&notes), [json!(["l", null, true, null, false])]);
    assert_eq!(
        run(&app, &["history", "--group", "g"]).await,
        unknown("notes", "--group")
    );
}

/// Attaches two sets that each gave its own option the name `output`, told apart again by edits.
fn outputs(notes: &Seen) -> AnyPlugin {
    let set = |declared: &str, default: &str| {
        OptionSet::new()
            .option(declared, Opt::string().default(default))
            .with_options(|edits| {
                edits.named(declared).rename("output");
            })
    };
    let (local, remote) = (set("local", "here"), set("remote", "there"));
    let read = Arc::clone(notes);
    Plugin::new("@acme/outputs")
        .on_command_attach(move |command| {
            command.attach_options(&local)?.attach_options(&remote)?;
            Ok(())
        })
        .middleware(
            Activation::Always,
            move |ctx: MiddlewareContext<NoOptions>, next| {
                let notes = Arc::clone(&read);
                async move {
                    let own = |name: &str| ctx.own_options.option::<Option<String>>(name);
                    let note = json!([own("local")?, own("remote")?]);
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        )
        .with_options(|edits| {
            edits.named("local").rename("local");
            edits.named("remote").rename("remote");
        })
        .into()
}

#[tokio::test]
async fn two_removed_options_their_sets_gave_one_name_each_keep_their_own_default() {
    let notes = Seen::default();
    let removed = outputs(&notes).with_options(|edits| {
        edits.named("local").disable();
        edits.named("remote").disable();
    });
    for plugin in [outputs(&notes), removed] {
        let app = Application::new("kit").plugins([plugin]).action(NONE);
        assert_eq!(run(&app, &[]).await.status, 0);
        assert_eq!(seen(&notes), [json!(["here", "there"])]);
    }
}

// Groups.

/// A set of four options with the group calls `group` makes.
fn grouped(group: fn(OptionSet) -> OptionSet) -> OptionSet {
    group(
        ["json", "yaml", "text", "host"]
            .into_iter()
            .fold(OptionSet::new(), |set, name| {
                set.option(name, Opt::boolean())
            }),
    )
}

fn disable(names: &[&str]) -> impl FnOnce(&mut OptionEdits) {
    move |edits| {
        for name in names {
            edits.named(name).disable();
        }
    }
}

/// One set of groups, the options an edit removes, and the groups left, or the option and the kind
/// of group that refuses it.
type Case = (
    fn(OptionSet) -> OptionSet,
    &'static [&'static str],
    Result<Value, (&'static str, &'static str)>,
);

fn group_cases() -> Vec<Case> {
    vec![
        (
            |set| set.exclusive(&["json", "yaml", "text"]),
            &["json"],
            Ok(json!([{ "kind": "exclusive", "options": ["yaml", "text"] }])),
        ),
        (
            |set| set.exclusive(&["json", "yaml"]),
            &["json"],
            Ok(json!([])),
        ),
        (
            |set| set.one_required(&["json", "yaml", "text"]),
            &["yaml"],
            Ok(json!([{ "kind": "oneRequired", "options": ["json", "text"] }])),
        ),
        (
            |set| {
                set.one_required(&["json", "yaml"])
                    .exclusive(&["json", "yaml"])
            },
            &["yaml"],
            Ok(json!([{ "kind": "oneRequired", "options": ["json"] }])),
        ),
        (
            |set| set.one_required(&["json", "yaml"]),
            &["json", "yaml"],
            Err(("json", "oneRequired")),
        ),
        (
            |set| {
                set.one_required(&["json", "yaml"])
                    .exclusive(&["json", "text"])
            },
            &["yaml"],
            Err(("yaml", "oneRequired")),
        ),
        (
            |set| {
                set.one_required(&["json", "yaml"])
                    .exclusive(&["json", "text"])
            },
            &["yaml", "text"],
            Ok(json!([{ "kind": "oneRequired", "options": ["json"] }])),
        ),
        (
            |set| set.required_together(&["json", "yaml"]),
            &["json", "yaml"],
            Ok(json!([])),
        ),
        (
            |set| set.required_together(&["json", "yaml"]),
            &["yaml"],
            Err(("yaml", "requiredTogether")),
        ),
        (
            |set| set.requires("json", &["host", "text"]),
            &["json"],
            Ok(json!([])),
        ),
        (
            |set| set.requires("json", &["host", "text"]),
            &["text"],
            Err(("text", "requires")),
        ),
        (
            |set| set.requires("json", &["host", "text"]),
            &["json", "text"],
            Ok(json!([])),
        ),
    ]
}

#[test]
fn a_sets_groups_reduce_or_refuse_the_removal_at_the_call() {
    for (group, names, expected) in group_cases() {
        let set = grouped(group);
        match expected {
            Ok(groups) => {
                let edited = set.with_options(disable(names));
                let app = Application::new("notes").options(&edited).action(NONE);
                let graph = app.inspect().unwrap();
                assert_eq!(
                    serde_json::to_value(&graph.root.option_groups).unwrap(),
                    groups
                );
                assert_eq!(graph.root.options.len(), 4 - names.len());
            }
            Err((option, kind)) => {
                let call = || {
                    let _ = set.with_options(disable(names));
                };
                assert_eq!(panic_rule(&panic_message(call)), "option-still-needed");
                assert_eq!(
                    thrown(call),
                    format!(
                        "An option set has an edit that removes option \"{option}\", which a {kind} group still needs. Remove every option of the group that depends on it, or keep the option."
                    )
                );
            }
        }
        // The receiver keeps every option.
        let whole = Application::new("notes").options(&set).action(NONE);
        assert_eq!(whole.inspect().unwrap().root.options.len(), 4);
    }
}

#[test]
fn a_plugin_commands_groups_and_a_hooks_reduce_alike() {
    for (group, names, expected) in group_cases() {
        let set = grouped(group);
        let declared = Arc::new(Mutex::new(Some(
            Plugin::new(STAMP)
                .commands([Command::new("list").options(&set).action(NONE)])
                .with_options(disable(names)),
        )));
        let attached = Plugin::new(STAMP)
            .on_command_attach({
                let set = set.clone();
                move |command| {
                    command.attach_options(&set)?;
                    Ok(())
                }
            })
            .with_options(disable(names));
        let host = Application::new("notes").plugins([attached]).action(NONE);
        let build = || {
            let plugin = declared.lock().unwrap().take().unwrap();
            let _ = Application::new("notes")
                .plugins([plugin])
                .inspect()
                .unwrap();
        };
        match expected {
            Ok(groups) => {
                let graph = host.inspect().unwrap();
                assert_eq!(
                    serde_json::to_value(&graph.root.option_groups).unwrap(),
                    groups
                );
                build();
            }
            Err((option, kind)) => {
                let fault = host.inspect().unwrap_err();
                assert_eq!(rule_name(&fault), "option-still-needed");
                let sentence = |command: &str| {
                    format!(
                        "Plugin \"@acme/stamp\" has an edit that removes option \"{option}\", which a {kind} group of {command} still needs. Remove every option of the group that depends on it, or keep the option."
                    )
                };
                assert_eq!(rule_text(&fault), sentence("the root Command"));
                // The Application's own call judges a plugin's Command.
                assert_eq!(thrown(build), sentence("Command \"list\""));
            }
        }
    }
}

#[tokio::test]
async fn a_hooks_group_over_removed_and_declared_options_waits_for_every_hook() {
    let plugin = |names: &'static [&'static str]| {
        Plugin::new(STAMP)
            .commands([Command::new("list")
                .option("json", Opt::boolean())
                .option("host", Opt::string())
                .action(NONE)])
            .on_command_attach(|command| {
                if command.name() == Some("list") {
                    command
                        .option("text", Opt::boolean())?
                        .requires("text", &["host"])?
                        .exclusive(&["json", "text"])?;
                }
                Ok(())
            })
            .with_options(disable(names))
    };
    let groups = |names| {
        Application::new("notes")
            .plugins([plugin(names)])
            .inspect()
            .map(|graph| {
                serde_json::to_value(&graph.command(&["list"]).unwrap().option_groups).unwrap()
            })
    };
    assert_eq!(
        groups(&["json"]).unwrap(),
        json!([{ "kind": "requires", "option": "text", "requires": ["host"] }])
    );
    assert_eq!(groups(&["text"]).unwrap(), json!([]));
    assert_eq!(groups(&["text", "host"]).unwrap(), json!([]));
    assert_eq!(
        rule_text(&groups(&["host"]).unwrap_err()),
        "Plugin \"@acme/stamp\" has an edit that removes option \"host\", which a requires group of Command \"list\" still needs. Remove every option of the group that depends on it, or keep the option."
    );
}

#[test]
fn a_required_option_cannot_be_removed() {
    let required: [(&str, loomcli_core::OptionDecl); 3] = [
        ("always", Opt::string().required().into()),
        (
            "unattended",
            Opt::string().required_when_non_interactive().into(),
        ),
        ("content", Opt::content().multiple().min(1).into()),
    ];
    for (name, option) in required {
        let set = OptionSet::new().option(name, option.clone());
        let call = || {
            let _ = set.with_options(|edits| edits.named(name).disable());
        };
        assert_eq!(panic_rule(&panic_message(call)), "option-still-needed");
        assert_eq!(
            thrown(call),
            format!(
                "An option set has an edit that removes option \"{name}\", which is required. Keep the option, or turn off its CLI input and bind a source."
            )
        );
        let built = || {
            let list = Command::new("list")
                .option(name, option.clone())
                .action(NONE);
            let plugin = Plugin::new(STAMP)
                .commands([list])
                .with_options(|edits| edits.named(name).disable());
            let _ = Application::new("notes").plugins([plugin]);
        };
        assert_eq!(
            thrown(built),
            format!(
                "Plugin \"@acme/stamp\" has an edit that removes option \"{name}\", which Command \"list\" requires. Keep the option, or turn off its CLI input and bind a source."
            )
        );
    }
}

#[test]
fn a_group_of_one_counts_as_required_in_a_later_exclusive_group_and_survives_reuse() {
    let set = OptionSet::new()
        .option("json", Opt::boolean())
        .option("yaml", Opt::boolean())
        .option("text", Opt::boolean())
        .one_required(&["json", "yaml"])
        .with_options(|edits| edits.named("yaml").disable());
    let call = || {
        let _ = set.clone().exclusive(&["json", "text"]);
    };
    assert_eq!(panic_rule(&panic_message(call)), "option-group");
    // A later edit, a Command, and a hook each take the reduced group as it is.
    let renamed = set.with_options(|edits| {
        edits.named("json").rename("raw");
    });
    let expected = json!([{ "kind": "oneRequired", "options": ["raw"] }]);
    let attached = renamed.clone();
    let hooked = Plugin::new(STAMP).on_command_attach(move |command| {
        command.attach_options(&attached)?;
        Ok(())
    });
    for app in [
        Application::new("notes").options(&renamed).action(NONE),
        Application::new("notes").plugins([hooked]).action(NONE),
    ] {
        let graph = app.inspect().unwrap();
        assert_eq!(
            serde_json::to_value(&graph.root.option_groups).unwrap(),
            expected
        );
    }
}

#[tokio::test]
async fn the_one_member_left_is_reported_as_a_required_option_of_its_kind() {
    let cases: [(loomcli_core::OptionDecl, &str, &str); 10] = [
        (Opt::boolean().into(), "--keep", "Supply \"--keep\"."),
        (
            Opt::boolean().polarity(Polarity::Both).into(),
            "--keep",
            "Supply \"--keep\" or \"--no-keep\".",
        ),
        (
            Opt::boolean().polarity(Polarity::Negative).into(),
            "--no-keep",
            "Supply \"--no-keep\".",
        ),
        (
            Opt::boolean().short('k').short_only().into(),
            "-k",
            "Supply \"-k\".",
        ),
        (Opt::count().into(), "--keep", "Supply \"--keep\"."),
        (Opt::string().into(), "--keep", "Supply a value."),
        (
            Opt::string().multiple().into(),
            "--keep",
            "Supply at least one value.",
        ),
        (Opt::string().arity(2).into(), "--keep", "Supply 2 values."),
        (Opt::content().into(), "--keep", "Supply a value."),
        (
            Opt::string().cli(false).env(["KEEP"]).into(),
            "keep",
            "Set \"KEEP\" in the environment.",
        ),
    ];
    for (option, spelling, fix) in cases {
        let host = !option_cli(&option);
        let set = OptionSet::new()
            .option("keep", option)
            .option("drop", Opt::boolean())
            .one_required(&["keep", "drop"])
            .with_options(|edits| edits.named("drop").disable());
        let app = Application::new("notes").options(&set).action(NONE);
        assert_eq!(
            run(&app, &[]).await,
            usage(&format!("notes: Option \"{spelling}\" is required. {fix}"))
        );
        let outcome = app
            .invoke(&[], InvocationValues::new(), InvokeOptions::new(), None)
            .await;
        let InvocationOutcome::Failed { failure, .. } = outcome else {
            panic!("the call fails")
        };
        let text = failure.failure().unwrap().message();
        let named = if fix.contains("value") || host {
            fix
        } else {
            "Supply a value."
        };
        assert_eq!(text, format!("Option \"keep\" is required. {named}"));
        let error = failure
            .failure()
            .and_then(|failure| failure.downcast_ref::<loomcli_core::InputError>())
            .unwrap();
        let loomcli_core::InputProblem::Group {
            reason,
            inputs,
            spellings,
            supplied,
            ..
        } = &error.problems()[0]
        else {
            panic!("the problem keeps its group")
        };
        assert_eq!(serde_json::to_value(reason).unwrap(), "oneRequired");
        assert_eq!((inputs.len(), spellings.len(), supplied.len()), (1, 1, 0));
    }
}

/// Whether the option accepts command-line input.
fn option_cli(option: &loomcli_core::OptionDecl) -> bool {
    let app = Application::new("probe")
        .option("keep", option.clone())
        .action(NONE);
    app.inspect().unwrap().root.options[0].cli()
}

#[test]
fn turning_off_cli_input_reduces_nothing_and_stays_reversible() {
    let set = OptionSet::new()
        .option("json", Opt::boolean().env(["JSON"]))
        .option("yaml", Opt::boolean().env(["YAML"]))
        .one_required(&["json", "yaml"])
        .exclusive(&["json", "yaml"]);
    let closed = set.with_options(|edits| {
        edits.named("yaml").cli(false);
    });
    let reopened = closed.with_options(|edits| {
        edits.named("yaml").cli(true);
    });
    for (set, cli) in [(&closed, false), (&reopened, true)] {
        let app = Application::new("notes").options(set).action(NONE);
        let graph = app.inspect().unwrap();
        assert_eq!(graph.root.option_groups.len(), 2);
        assert_eq!(graph.root.options[1].cli(), cli);
    }
}

// Finality.

const ALREADY: &str = "has an edit for option \"label\", which an earlier edit removed. Remove this edit, or derive from the value before the removal.";

#[test]
fn a_removed_option_takes_no_edit_but_another_removal() {
    let plain = || OptionSet::new().option("label", Opt::string());
    let set = plain().with_options(|edits| edits.named("label").disable());
    let _again = set.with_options(|edits| edits.named("label").disable());
    let faults: [(&str, Box<dyn Fn()>); 8] = [
        (
            "An option set",
            Box::new(move || {
                let _ = set.with_options(|edits| {
                    edits.named("label").rename("x");
                });
            }),
        ),
        (
            "An option set",
            Box::new(move || {
                let _ = plain().with_options(|edits| {
                    edits.named("label").disable();
                    edits.named("label").cli(true);
                });
            }),
        ),
        (
            "An option set",
            Box::new(|| {
                let _ = LabelOptions::with_options(|edits| {
                    edits.group.disable();
                    edits.label.disable();
                    edits.label.short('l');
                });
            }),
        ),
        (
            "Plugin \"@acme/labels\"",
            Box::new(|| {
                let _ = labels(&Seen::default()).with_options(|edits| {
                    edits.locals.label.disable();
                    edits.named("label").aliases(["tag"]);
                });
            }),
        ),
        (
            "Plugin \"@acme/labels\"",
            Box::new(|| {
                let _ = labels(&Seen::default())
                    .with_options(|edits| edits.locals.label.disable())
                    .with_options(|edits| {
                        edits.locals.label.rename("tag");
                    });
            }),
        ),
        (
            "Plugin \"@acme/labels\"",
            Box::new(|| {
                let _ = labels(&Seen::default())
                    .with_options(|edits| edits.named("label").disable())
                    .with_options(|edits| {
                        edits.named("label").extend([LINK.value("x".to_owned())]);
                    });
            }),
        ),
        (
            "Plugin \"@acme/tag\"",
            Box::new(|| {
                let _ = WithOptions::with_options(
                    WithOptions::with_options(Tag, |edits| edits.named("label").disable()),
                    |edits| {
                        edits.named("label").cli(false);
                    },
                );
            }),
        ),
        (
            "Plugin \"@acme/tag\"",
            Box::new(|| {
                let _ = Tag.with_options(|edits| {
                    edits.named("label").disable();
                    edits.named("label").rename("tag");
                });
            }),
        ),
    ];
    for (subject, call) in &faults {
        assert_eq!(panic_rule(&panic_message(call)), "option-already-removed");
        assert_eq!(thrown(call), format!("{subject} {ALREADY}"));
    }
}

/// A settings builder that converts into a plugin.
struct Tag;

impl From<Tag> for AnyPlugin {
    fn from(_: Tag) -> Self {
        Plugin::new("@acme/tag")
            .on_command_attach(|command| {
                command.option("label", Opt::string())?;
                Ok(())
            })
            .into()
    }
}

#[test]
fn a_removal_replaces_what_was_stated_before_it_and_repeats_harmlessly() {
    let twice = |edits: &mut OptionEdits| {
        edits.named("label").rename("not a name");
        edits.named("label").disable();
        edits.named("label").disable();
    };
    let plugin = WithOptions::with_options(
        WithOptions::with_options(
            WithOptions::with_options(Tag, |edits| {
                edits.named("label").rename("tag");
            }),
            twice,
        ),
        twice,
    );
    let app = Application::new("notes").plugins([plugin]).action(NONE);
    assert!(app.inspect().unwrap().root.options.is_empty());
    // The declaration the edits started from is whole.
    let app = Application::new("notes")
        .plugins([AnyPlugin::from(Tag)])
        .action(NONE);
    assert_eq!(app.inspect().unwrap().root.options.len(), 1);
}

#[test]
fn a_key_an_author_removed_from_a_set_is_not_the_plugins_option() {
    let set = OptionSet::new()
        .option("label", Opt::string())
        .option("group", Opt::string())
        .with_options(|edits| edits.named("label").disable());
    let attached = {
        let set = set.clone();
        move || {
            let set = set.clone();
            Plugin::new(STAMP).on_command_attach(move |command| {
                command.attach_options(&set)?;
                Ok(())
            })
        }
    };
    let applied = || Plugin::new(STAMP).commands([Command::new("list").options(&set).action(NONE)]);
    let rename = |edits: &mut OptionEdits| {
        edits.named("label").rename("tag");
    };
    // Removing it again changes nothing.
    for plugin in [attached(), applied()] {
        let plugin = plugin.with_options(|edits| edits.named("label").disable());
        let app = Application::new("notes").plugins([plugin]).action(NONE);
        app.inspect().unwrap();
    }
    let app = Application::new("notes")
        .plugins([attached().with_options(rename)])
        .action(NONE);
    let fault = app.inspect().unwrap_err();
    assert_eq!(rule_name(&fault), "option-already-removed");
    assert_eq!(
        rule_text(&fault),
        format!("Plugin \"@acme/stamp\" {ALREADY}")
    );
    assert_eq!(
        thrown(|| {
            let _ = Application::new("notes").plugins([applied().with_options(rename)]);
        }),
        format!("Plugin \"@acme/stamp\" {ALREADY}")
    );
    // A live option under the key takes the edit, wherever the plugin contributes it.
    let live = applied()
        .on_command_attach(|command| {
            if command.path().is_empty() {
                command.option("label", Opt::string())?;
            }
            Ok(())
        })
        .with_options(rename);
    let app = Application::new("notes").plugins([live]).action(NONE);
    assert_eq!(app.inspect().unwrap().root.options[0].name(), "tag");
}

#[test]
fn a_removal_that_matches_nothing_or_could_mean_two_options_is_a_fault() {
    let app = Application::new("notes")
        .plugins([Tag.with_options(|edits| edits.named("lable").disable())])
        .action(NONE);
    assert_eq!(
        rule_name(&app.inspect().unwrap_err()),
        "option-edit-unmatched"
    );
    let set = OptionSet::new().option("label", Opt::string());
    assert_eq!(
        panic_rule(&panic_message(|| {
            let _ = set.with_options(|edits| edits.named("lable").disable());
        })),
        "option-edit-unmatched"
    );
    // The plugin attaches one option of the name and declares another under it.
    let renamed = set.with_options(|edits| {
        edits.named("label").rename("tag");
    });
    let plugins = [
        Plugin::new(STAMP)
            .commands([Command::new("list").options(&renamed).action(NONE)])
            .on_command_attach(|command| {
                if command.name() == Some("list") {
                    command.option("label", Opt::string())?;
                }
                Ok(())
            }),
        Plugin::new(STAMP)
            .option("label", Opt::string())
            .on_command_attach(|command| {
                command.option("label", Opt::string())?;
                Ok(())
            }),
        Plugin::new(STAMP).on_command_attach(|command| {
            command
                .option("label", Opt::string())?
                .option("label", Opt::boolean())?;
            Ok(())
        }),
    ];
    for plugin in plugins {
        let plugin = plugin.with_options(|edits| edits.named("label").disable());
        let app = Application::new("notes").plugins([plugin]).action(NONE);
        assert_eq!(
            rule_name(&app.inspect().unwrap_err()),
            "option-declared-twice"
        );
    }
}

// Extension layers.

const TAGS: Extension<OptionTarget, String, loomcli_core::Collecting> =
    Extension::collecting("@acme/tags");

#[tokio::test]
async fn each_call_that_states_extensions_adds_one_layer() {
    let set = OptionSet::new().option(
        "label",
        Opt::string().extend((
            LINK.value("one".to_owned()),
            TAGS.value("declared".to_owned()),
        )),
    );
    let edited = set.with_options(|edits| {
        edits.named("label").extend((
            LINK.value("two".to_owned()),
            TAGS.value("lost".to_owned()),
            TAGS.value("set".to_owned()),
        ));
    });
    let plugin = Plugin::new(STAMP)
        .option("mode", Opt::string().extend([TAGS.value("own".to_owned())]))
        .commands([Command::new("show").options(&edited).action(NONE)])
        .on_command_attach({
            let edited = edited.clone();
            move |command| {
                if command.name() == Some("list") {
                    command.attach_options(&edited)?;
                }
                Ok(())
            }
        })
        .with_options(|edits| {
            edits
                .named("label")
                .extend([TAGS.value("first".to_owned())]);
            edits.named("mode").extend([TAGS.value("edit".to_owned())]);
        })
        .with_options(|edits| {
            edits
                .named("label")
                .rename("tag")
                .extend([TAGS.value("second".to_owned())]);
        });
    let app = Application::new("notes")
        .plugins([plugin])
        .command(Command::new("list").action(NONE));
    let graph = app.inspect().unwrap();
    for path in ["list", "show"] {
        let label = &graph.command(&[path]).unwrap().options[0];
        assert_eq!(label.name(), "tag");
        assert_eq!(
            read_extension(label, &LINK).unwrap().as_deref(),
            Some("two")
        );
        assert_eq!(
            read_extension(label, &TAGS).unwrap(),
            ["declared", "set", "first", "second"]
        );
    }
    assert_eq!(
        read_extension(&graph.globals[0], &TAGS).unwrap(),
        ["own", "edit"]
    );
}

#[test]
fn an_edits_extension_value_is_judged_at_the_call() {
    const PORT: Extension<OptionTarget, u32> = Extension::new("@acme/port").check(|port| {
        if *port == 0 {
            return Err(vec![Issue::new("Supply a port.")]);
        }
        Ok(())
    });
    const OTHER: Extension<OptionTarget, bool> = Extension::new("@acme/port");
    let set = OptionSet::new().option("label", Opt::string());
    let refused = || {
        let _ = set.with_options(|edits| {
            edits.named("label").extend([PORT.value(0)]);
        });
    };
    assert_eq!(
        panic_rule(&panic_message(refused)),
        "invalid-extension-value"
    );
    assert_eq!(
        thrown(refused),
        "An option set option \"label\" holds an invalid \"@acme/port\" value: Supply a port. Correct the value."
    );
    assert_eq!(
        panic_rule(&panic_message(|| {
            let _ = Plugin::new(STAMP)
                .option("label", Opt::string().extend([PORT.value(1)]))
                .with_options(|edits| {
                    edits.named("label").extend([OTHER.value(true)]);
                });
        })),
        "two-package-copies"
    );
}

#[tokio::test]
async fn an_edits_binding_lets_the_configuration_source_fill_the_option() {
    let source = ConfigurationSource::new(&LINK, |ctx: SourceContext<NoOptions>| async move {
        let node = &ctx.requests[0];
        let key = read_extension(node, &LINK)?.unwrap_or_default();
        let answer = SourceAnswer::new(SourceValue::String(format!("from {key}")), "a file");
        Ok(BTreeMap::from([(node.name().to_owned(), answer)]))
    });
    let tag = Tag.with_options(|edits| {
        edits
            .named("label")
            .rename("tag")
            .extend([LINK.value("labels.tag".to_owned())]);
    });
    let app = Application::new("notes")
        .plugins((Plugin::new("@acme/files").source(source), tag))
        .action(|ctx: Context| async move {
            let tag: Option<String> = ctx.option("tag")?;
            ctx.out.print(&tag.unwrap_or_default()).await
        });
    assert_eq!(run(&app, &[]).await, printed("from labels.tag"));
}
