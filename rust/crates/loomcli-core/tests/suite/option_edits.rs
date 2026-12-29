//! Option edits and attached sets: a set's `with_options`, a plugin's, the placement of a typed
//! local set, and the names a plugin reads its own options by.
//!
//! Acceptance plan, over `docs/core/options.md#editing-a-sets-options`,
//! `docs/core/plugin-contract.md#editing-a-plugins-options`, and
//! `docs/core/lifecycle-hooks.md#attaching-an-option-set`:
//!
//! - A set's edits. The option, its validator, and its groups follow the new name; the receiver is
//!   unchanged; edits key by declared name through a chain; one call swaps two names; the faults.
//! - One set, two routes. Applied directly and attached by a plugin, a set gives the same options.
//! - Placement. The default follows the contributor, a hook replaces it, and neither depends on
//!   installation order, an alias, or a name.
//! - A plugin's own names. Its middleware, routing reads, group calls, and remap words keep the
//!   declared name, while everyone else reads the public one.
//! - Typed forms. The three shapes of `Plugin::typed`, chained edits, and a generic helper.
//! - Faults. A collision names both owners, and an edit that matches nothing names its key.

use std::sync::{Arc, Mutex};

use crate::support::faults::{panic_message, panic_rule, rule_name, rule_text, thrown};
use crate::support::validators::OneOf;
use crate::support::{Ran, record_json, run, usage};
use loomcli_core::{
    Activation, AnyPlugin, Application, Arg, AttachedCommand, Command, CommandNode, CommandTarget,
    Context, Done, EditOptions, Extension, FailureFacts, GlobalInputs, Inputs, InvocationOutcome,
    InvocationValues, InvokeOptions, MiddlewareContext, NoInputs, NoOptions, NoResult, Opt,
    OptionClaim, OptionSet, OptionSetInputs, OptionTarget, Outcome, Plugin, Polarity, ResultViews,
    State, ValueResult, View, WithOptions,
};
use loomcli_testing::{MiddlewareValues, middleware_context};
use serde_json::{Value, json};

const GROUPS: OneOf = OneOf(&["build", "deploy"], "Supply build or deploy.");

/// The options of a stamp, as a plugin or a Command takes them.
#[derive(Inputs)]
#[inputs(option_set, requires("log-group", "stamp"))]
pub struct StampOptions {
    /// Label this run.
    #[option]
    pub stamp: Option<String>,
    /// Group related runs.
    #[option(validate = GROUPS)]
    pub log_group: Option<String>,
}

#[derive(Inputs)]
struct LogOptions {
    /// Audit this run.
    #[option]
    audit: bool,
}

/// The plugin whose signature is its whole declaration.
fn stamp() -> Plugin<StampOptions> {
    Plugin::typed("@acme/stamp")
}

/// Prints the local options the action received, by the names it reads them under.
async fn options_read(ctx: Context) -> Outcome {
    ctx.out
        .print(&record_json(&ctx.supplied.options).to_string())
        .await
}

fn printing(name: &str) -> Command {
    Command::new(name).action(options_read)
}

fn completed(stdout: &str) -> Ran {
    Ran {
        status: 0,
        stdout: stdout.to_owned(),
        stderr: String::new(),
    }
}

/// The node at `path` of an application's graph.
fn node_at<I, R, S: State>(app: &Application<I, R, S>, path: &[&str]) -> Arc<CommandNode> {
    let graph = app.inspect().unwrap();
    Arc::clone(graph.command(path).unwrap())
}

/// The public names of the local options at `path`.
fn options_at<I, R, S: State>(app: &Application<I, R, S>, path: &[&str]) -> Vec<String> {
    node_at(app, path)
        .options
        .iter()
        .map(|option| option.name().to_owned())
        .collect()
}

fn groups_at<I, R, S: State>(app: &Application<I, R, S>, path: &[&str]) -> Value {
    serde_json::to_value(&node_at(app, path).option_groups).unwrap()
}

/// `list`, with one set applied by its author.
fn direct(set: &OptionSet) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    Application::new("notes").command(Command::new("list").options(set).action(options_read))
}

/// `list`, with one plugin installed and no option of its own.
fn installed(plugin: impl Into<AnyPlugin>) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    Application::new("notes")
        .plugins([plugin.into()])
        .command(printing("list"))
}

/// A plugin that attaches one string option, `name`, to every Command with an action.
fn attaching(identity: &str, name: &'static str) -> Plugin {
    Plugin::new(identity).on_command_attach(move |command| {
        if command.has_action() {
            command.option(name, Opt::string())?;
        }
        Ok(())
    })
}

fn renamed(plugin: Plugin, declared: &str, public: &str) -> Plugin {
    plugin.with_options(|edits| {
        edits.named(declared).rename(public);
    })
}

// A set's edits.

#[tokio::test]
async fn a_renamed_set_reads_under_its_new_name_and_its_rules_follow() {
    let labels = StampOptions::option_set().with_options(|edits| {
        edits.named("stamp").rename("label");
    });
    let app = direct(&labels);
    assert_eq!(
        run(&app, &["list", "--label", "ci", "--log-group", "build"]).await,
        completed("{\"label\":\"ci\",\"log-group\":\"build\"}\n")
    );
    assert_eq!(
        run(&app, &["list", "--log-group", "build"]).await,
        usage(
            "notes: Option \"--log-group\" requires option \"--label\". Supply it as well, or remove \"--log-group\"."
        )
    );
    let rejected = run(&app, &["list", "--label", "ci", "--log-group", "x"]).await;
    assert_eq!(rejected.status, 2);
    assert!(rejected.stderr.contains("Supply build or deploy."));
    assert_eq!(run(&app, &["list", "--stamp", "ci"]).await.status, 2);
}

#[tokio::test]
async fn a_rename_leaves_the_original_set_as_it_was() {
    let original = StampOptions::option_set();
    let _labels = original.with_options(|edits| {
        edits.named("stamp").rename("label");
    });
    let app = direct(&original);
    assert_eq!(options_at(&app, &["list"]), ["stamp", "log-group"]);
    assert_eq!(
        run(&app, &["list", "--stamp", "ci"]).await,
        completed("{\"stamp\":\"ci\"}\n")
    );
}

#[test]
fn a_chain_of_edits_keys_each_by_the_declared_name_and_the_last_name_wins() {
    let chained = StampOptions::option_set()
        .with_options(|edits| {
            edits.named("stamp").rename("tag");
            edits.named("log-group").rename("group");
        })
        .one_required(&["tag", "group"])
        .with_options(|edits| {
            edits.named("stamp").rename("label");
        });
    let app = direct(&chained);
    assert_eq!(options_at(&app, &["list"]), ["label", "group"]);
    assert_eq!(
        groups_at(&app, &["list"]),
        json!([
            { "kind": "requires", "option": "group", "requires": ["label"] },
            { "kind": "oneRequired", "options": ["label", "group"] },
        ])
    );
    let restored = chained.with_options(|edits| {
        edits.named("stamp").rename("stamp");
    });
    assert_eq!(
        options_at(&direct(&restored), &["list"]),
        ["stamp", "group"]
    );
}

#[tokio::test]
async fn one_call_swaps_two_names() {
    let range = OptionSet::new()
        .option("from", Opt::string().description("Start."))
        .option("to", Opt::string().description("End."))
        .with_options(|edits| {
            edits.named("from").rename("to");
            edits.named("to").rename("from");
        });
    let app = direct(&range);
    let node = node_at(&app, &["list"]);
    let described: Vec<Value> = node
        .options
        .iter()
        .map(|option| {
            let option = serde_json::to_value(option).unwrap();
            json!([option["name"], option["description"]])
        })
        .collect();
    assert_eq!(
        described,
        [json!(["to", "Start."]), json!(["from", "End."])]
    );
    assert_eq!(
        run(&app, &["list", "--to", "a", "--from", "b"]).await,
        completed("{\"from\":\"b\",\"to\":\"a\"}\n")
    );
}

#[test]
fn a_sets_edit_faults_at_the_call_for_a_name_no_rule_allows() {
    let set = StampOptions::option_set;
    let twice = || {
        drop(set().with_options(|edits| {
            edits.named("stamp").rename("log-group");
        }));
    };
    assert_eq!(panic_rule(&panic_message(twice)), "option-declared-twice");
    assert_eq!(
        thrown(twice),
        "Option \"log-group\" is declared more than once on an option set. Remove or rename the duplicate."
    );
    let spelled = || {
        drop(set().with_options(|edits| {
            edits.named("stamp").rename("--label");
        }))
    };
    assert_eq!(panic_rule(&panic_message(spelled)), "declared-name");
    let taken = panic_message(|| {
        drop(
            OptionSet::new()
                .option("format", Opt::string().aliases(["output"]))
                .option("view", Opt::string())
                .with_options(|edits| {
                    edits.named("view").rename("output");
                }),
        );
    });
    assert_eq!(panic_rule(&taken), "spelling-taken");
    let reused = panic_message(|| {
        drop(
            OptionSet::new()
                .option("stamp", Opt::string())
                .with_options(|edits| {
                    edits.named("stamp").rename("label");
                })
                .option("stamp", Opt::string()),
        );
    });
    assert_eq!(panic_rule(&reused), "option-declared-twice");
}

#[test]
fn a_sets_edit_under_a_name_it_never_declared_faults_at_the_call() {
    let misspelled = || {
        drop(
            StampOptions::option_set()
                .with_options(|edits| {
                    edits.named("stamp").rename("tag");
                })
                .with_options(|edits| {
                    edits.named("tag").rename("label");
                }),
        );
    };
    let message = panic_message(misspelled);
    assert_eq!(panic_rule(&message), "option-edit-unmatched");
    assert!(
        message.contains(
            "OptionSet::new().with_options(|edits| edits.named(\"tag\").rename(\"label\"))"
        ),
        "{message}"
    );
    assert_eq!(
        thrown(misspelled),
        "An option set has an edit for option \"tag\", which it does not declare. Name an option the set declares, or remove the edit."
    );
}

#[test]
fn the_typed_editor_renames_by_field_and_by_declared_name() {
    let both = StampOptions::with_options(|edits| {
        edits.stamp.rename("tag");
        edits.named("stamp").rename("label");
        edits.log_group.rename("group");
    });
    assert_eq!(options_at(&direct(&both), &["list"]), ["label", "group"]);
}

/// An author's own type under the name the derive gives a set's editor.
struct StampOptionsEditor;

#[test]
fn an_editor_takes_no_name_from_the_authors_module() {
    let StampOptionsEditor = StampOptionsEditor;
    let mut edits = <StampOptions as EditOptions>::Editor::default();
    edits.named("stamp").rename("label");
}

#[test]
fn a_private_set_declared_in_a_function_has_an_editor_too() {
    #[derive(Inputs)]
    #[inputs(option_set)]
    struct Paging {
        #[option(name = "page-size")]
        r#type: Option<String>,
    }
    let set = Paging::with_options(|edits| {
        edits.r#type.rename("size");
    });
    assert_eq!(options_at(&direct(&set), &["list"]), ["size"]);
    assert!(
        Paging::extract(&Paging { r#type: None }.into_values())
            .unwrap()
            .r#type
            .is_none()
    );
}

// One set, two routes.

#[tokio::test]
async fn a_set_a_plugin_attaches_gives_a_command_what_applying_it_gives() {
    let applied = direct(&StampOptions::with_options(|edits| {
        edits.stamp.rename("label");
    }));
    let attached = installed(stamp().with_options(|edits| {
        edits.stamp.rename("label");
    }));
    assert_eq!(
        node_at(&applied, &["list"]).options,
        node_at(&attached, &["list"]).options
    );
    assert_eq!(
        groups_at(&applied, &["list"]),
        groups_at(&attached, &["list"])
    );
    for argv in [
        &["list", "--label", "ci", "--log-group", "build"][..],
        &["list", "--log-group", "build"],
        &["list", "--label", "ci", "--log-group", "other"],
        &["list", "--stamp", "ci"],
    ] {
        assert_eq!(run(&attached, argv).await, run(&applied, argv).await);
    }
}

#[test]
fn a_sets_edits_apply_first_and_then_the_plugins_in_order() {
    let team = || {
        Plugin::new("@acme/stamp").on_command_attach(|command| {
            command.attach_options(&StampOptions::with_options(|edits| {
                edits.stamp.rename("tag");
            }))?;
            Ok(())
        })
    };
    assert_eq!(
        options_at(&installed(team()), &["list"]),
        ["tag", "log-group"]
    );
    let edited = team()
        .with_options(|edits| {
            edits.named("log-group").rename("group");
            edits.named("stamp").rename("mark");
        })
        .with_options(|edits| {
            edits.named("stamp").rename("label");
        });
    let app = installed(edited);
    assert_eq!(options_at(&app, &["list"]), ["label", "group"]);
    assert_eq!(
        groups_at(&app, &["list"]),
        json!([{ "kind": "requires", "option": "group", "requires": ["label"] }])
    );
}

#[test]
fn a_plugins_edits_swap_two_names_of_its_set() {
    let app = installed(stamp().with_options(|edits| {
        edits.stamp.rename("log-group");
        edits.log_group.rename("stamp");
    }));
    assert_eq!(options_at(&app, &["list"]), ["log-group", "stamp"]);
}

#[tokio::test]
async fn a_hook_builds_a_set_for_the_command_it_goes_to() {
    let selection = Plugin::new("@acme/selection").on_command_attach(|command| {
        if command.result().is_some() {
            command.attach_options(&OptionSet::new().option(
                "format",
                Opt::string().validate(OneOf(&["detail"], "Supply detail.")),
            ))?;
        }
        Ok(())
    });
    let app = Application::new("notes")
        .plugins([renamed(selection, "format", "output")])
        .command(printing("plain"))
        .command(
            Command::new("show")
                .result(
                    ResultViews::new().view("detail", View::new(|text: &String, _| text.clone())),
                )
                .action(|ctx: Context<NoInputs, ValueResult<String>>| async move {
                    ctx.out.results("ok".to_owned()).await
                }),
        );
    assert_eq!(options_at(&app, &["plain"]), Vec::<String>::new());
    assert_eq!(run(&app, &["show", "--output", "detail"]).await.status, 0);
    assert_eq!(run(&app, &["show", "--output", "compact"]).await.status, 2);
}

#[test]
fn a_set_that_faults_as_a_hook_attaches_it_adds_none_of_its_options() {
    // One identity, two value types: the second descriptor to arrive cannot stand.
    const AUTHORS: Extension<CommandTarget, String> = Extension::new("@acme/note");
    const PLUGINS: Extension<OptionTarget, u32> = Extension::new("@acme/note");
    let faults = Arc::new(Mutex::new(Vec::new()));
    let noted = Arc::clone(&faults);
    let set = OptionSet::new()
        .option("first", Opt::string())
        .option("second", Opt::string().extend([PLUGINS.value(1)]));
    let app = Application::new("notes")
        .plugins([
            Plugin::new("@acme/guard").on_command_attach(move |command| {
                if command.has_action()
                    && let Err(fault) = command.attach_options(&set)
                {
                    noted.lock().unwrap().push(rule_name(&fault));
                    assert!(command.options().is_empty());
                }
                Ok(())
            }),
        ])
        .command(
            Command::new("list")
                .extend([AUTHORS.value("note".to_owned())])
                .action(options_read),
        );
    assert_eq!(options_at(&app, &["list"]), Vec::<String>::new());
    assert_eq!(faults.lock().unwrap()[0], "two-package-copies");
}

// Placement.

const PLACES: [&[&str]; 8] = [
    &[],
    &["notes"],
    &["notes", "list"],
    &["reports"],
    &["reports", "show"],
    &["history"],
    &["doctor"],
    &["doctor", "check"],
];

/// An application, its own nested Commands, and Commands two plugins contribute.
fn placed(plugin: Plugin<StampOptions>, reverse: bool) -> Application<NoInputs, NoResult, Done> {
    let doctor = Plugin::new("@acme/doctor").commands([Command::new("doctor")
        .visible_alias("dr")
        .command(printing("check"))
        .action(options_read)]);
    let mut plugins: Vec<AnyPlugin> = vec![plugin.into(), doctor.into()];
    if reverse {
        plugins.reverse();
    }
    Application::new("demo")
        .plugins(plugins)
        .command(Command::new("notes").command(printing("list")))
        .command(
            Command::new("reports")
                .command(printing("show"))
                .action(options_read),
        )
        .action(options_read)
}

/// Where the renamed option arrived.
fn receiving(app: &Application<NoInputs, NoResult, Done>) -> Vec<String> {
    PLACES
        .iter()
        .filter(|path| options_at(app, path).iter().any(|name| name == "label"))
        .map(|path| path.join(" "))
        .collect()
}

fn labelled() -> Plugin<StampOptions> {
    stamp()
        .commands([printing("history")])
        .with_options(|edits| {
            edits.stamp.rename("label");
        })
}

fn labelled_where(
    include: impl Fn(&AttachedCommand) -> bool + Send + Sync + 'static,
) -> Plugin<StampOptions> {
    let set = StampOptions::option_set();
    labelled().on_command_attach(move |command| {
        if include(command) {
            command.attach_options(&set)?;
        }
        Ok(())
    })
}

#[test]
fn a_typed_set_goes_to_every_action_of_the_application_and_of_its_own_plugin() {
    for reverse in [false, true] {
        let expected = ["", "notes list", "reports", "reports show", "history"];
        assert_eq!(receiving(&placed(labelled(), reverse)), expected);
        let written =
            labelled_where(|command| command.has_action() && command.other_plugin().is_none());
        assert_eq!(receiving(&placed(written, reverse)), expected);
    }
}

#[test]
fn a_hook_places_a_typed_set_on_one_path_or_on_another_plugins_commands() {
    for reverse in [false, true] {
        let one = labelled_where(|command| command.path() == ["notes", "list"]);
        assert_eq!(receiving(&placed(one, reverse)), ["notes list"]);
        let doctors = labelled_where(|command| command.other_plugin() == Some("@acme/doctor"));
        assert_eq!(
            receiving(&placed(doctors, reverse)),
            ["doctor", "doctor check"]
        );
        let all = labelled_where(AttachedCommand::has_action);
        assert_eq!(receiving(&placed(all, reverse)).len(), 7);
    }
}

#[tokio::test]
async fn an_alias_and_a_child_of_a_skipped_command_receive_nothing() {
    for reverse in [false, true] {
        let app = placed(labelled(), reverse);
        for argv in [
            &["dr", "--label", "ci"][..],
            &["dr", "check", "--label", "ci"],
            &["doctor", "check", "--label", "ci"],
        ] {
            assert_eq!(run(&app, argv).await.status, 2, "{argv:?}");
        }
        assert_eq!(
            run(&app, &["reports", "show", "--label", "ci"]).await,
            completed("{\"label\":\"ci\"}\n")
        );
    }
}

#[test]
fn an_applications_command_named_as_a_plugins_follows_its_own_origin() {
    let owned = Application::new("one")
        .plugins([stamp()])
        .command(printing("doctor"));
    assert_eq!(options_at(&owned, &["doctor"]), ["stamp", "log-group"]);
    // The same name below the root, beside a plugin's Command that holds it at the root.
    let doctor = Plugin::new("@acme/doctor").commands([printing("doctor")]);
    let beside = Application::new("two")
        .plugins((stamp(), doctor))
        .command(Command::new("ward").command(printing("doctor")));
    assert_eq!(options_at(&beside, &["doctor"]), Vec::<String>::new());
    assert_eq!(
        options_at(&beside, &["ward", "doctor"]),
        ["stamp", "log-group"]
    );
}

#[test]
fn a_hook_registered_for_another_purpose_places_nothing_of_the_typed_set() {
    let app = installed(stamp().on_command_attach(|command| {
        if command.has_action() {
            command.option("extra", Opt::string())?;
        }
        Ok(())
    }));
    assert_eq!(options_at(&app, &["list"]), ["extra"]);
}

// A plugin's own names.

type Seen = Arc<Mutex<Vec<Value>>>;

fn seen(notes: &Seen) -> Vec<Value> {
    std::mem::take(&mut *notes.lock().unwrap())
}

/// A plugin that attaches `format` where `attach` says, renamed `output`, and records how its
/// middleware reads it.
fn recording(notes: &Seen, on_groups: bool) -> Plugin {
    let notes = Arc::clone(notes);
    let plugin = Plugin::new("@acme/reading")
        .on_command_attach(move |command| {
            if on_groups || command.has_action() {
                command.option(
                    "format",
                    Opt::string().validate(OneOf(&["json", "text"], "Supply json or text.")),
                )?;
            }
            Ok(())
        })
        .middleware(
            Activation::Always,
            move |ctx: MiddlewareContext<NoOptions>, next| {
                let notes = Arc::clone(&notes);
                async move {
                    let own = if ctx.own_options.validated("format") {
                        ctx.own_options.option::<Option<String>>("format")?
                    } else {
                        None
                    };
                    let note = json!({
                        "node": ctx.own_option("format").map(|node| node.name().to_owned()),
                        "public": ctx.own_option("output").is_some(),
                        "own": own,
                        "routed": ctx.routing_option::<Option<String>>("format")?,
                    });
                    notes.lock().unwrap().push(note);
                    next.run().await?;
                    Ok(())
                }
            },
        );
    renamed(plugin, "format", "output")
}

fn shows() -> Command {
    Command::new("shows")
        .option("format", Opt::string())
        .action(options_read)
}

#[tokio::test]
async fn a_plugin_without_settings_reads_its_renamed_option_by_the_declared_name() {
    let notes = Seen::default();
    let app = Application::new("reel")
        .plugins([recording(&notes, true)])
        .command(shows());
    assert_eq!(
        run(&app, &["shows", "--format", "35mm", "--output", "json"]).await,
        completed("{\"format\":\"35mm\",\"output\":\"json\"}\n")
    );
    assert_eq!(
        run(&app, &["shows", "--output", "json", "--bogus"])
            .await
            .status,
        2
    );
    assert_eq!(run(&app, &["--output", "text"]).await.status, 2);
    assert_eq!(run(&app, &["shows", "--format", "35mm"]).await.status, 0);
    let read =
        |own: Value| json!({ "node": "output", "public": false, "own": own, "routed": null });
    assert_eq!(
        seen(&notes),
        [
            read(json!("json")),
            read(json!("json")),
            read(json!("text")),
            read(Value::Null),
        ]
    );
}

#[tokio::test]
async fn an_unknown_command_never_answers_with_a_global_that_reuses_the_released_name() {
    let notes = Seen::default();
    let app = |on_groups| {
        Application::new("reel")
            .plugins([recording(&notes, on_groups)])
            .global_option("format", Opt::string())
            .command(printing("shows"))
    };
    let attached = app(true);
    run(&attached, &["--format", "35mm", "--output", "json", "nope"]).await;
    run(&attached, &["--format", "35mm", "nope"]).await;
    // The plugin attached the option below, and not to the Command routing stopped at.
    run(&app(false), &["--format", "35mm", "nope"]).await;
    let read = |node: Value, routed: Value| json!({ "node": node, "public": false, "own": null, "routed": routed });
    assert_eq!(
        seen(&notes),
        [
            read(json!("output"), json!("json")),
            read(json!("output"), Value::Null),
            read(Value::Null, Value::Null),
        ]
    );
}

#[tokio::test]
async fn own_option_finds_a_plugins_global_option_supplied_or_not() {
    let plugin = Plugin::new("@acme/log")
        .option("trace", Opt::boolean())
        .middleware(
            Activation::Always,
            |ctx: MiddlewareContext<NoOptions>, next| async move {
                let node = ctx.own_option("trace").unwrap();
                assert!(Arc::ptr_eq(&node, &ctx.graph.globals[1]));
                assert!(ctx.own_option("scope").is_none());
                next.run().await?;
                Ok(())
            },
        );
    let app = Application::new("notes")
        .plugins([plugin])
        .global_option("scope", Opt::string())
        .command(printing("list"));
    assert_eq!(run(&app, &["list"]).await, completed("{}\n"));
}

#[test]
fn own_option_reads_the_graph_a_test_context_states() {
    let app = installed(stamp().with_options(|edits| {
        edits.stamp.rename("label");
    }));
    let values = |plugin: &str| {
        MiddlewareValues::new(Some(NoInputs))
            .graph(app.inspect().unwrap())
            .command(&["list"])
            .plugin(plugin)
    };
    let (own, _, _) = middleware_context(values("@acme/stamp"));
    assert_eq!(own.own_option("stamp").unwrap().name(), "label");
    let (other, _, _) = middleware_context(values("@acme/other"));
    assert!(other.own_option("stamp").is_none());
}

#[tokio::test]
async fn a_group_call_names_the_hooks_option_by_its_declared_name_and_the_authors_by_its_public_one()
 {
    let guard = Plugin::new("@acme/guard").on_command_attach(|command| {
        if command.options().iter().any(|name| name == "raw") {
            command
                .option("format", Opt::string())?
                .exclusive(&["format", "raw"])?;
            assert_eq!(command.options(), ["format", "raw", "output"]);
        }
        Ok(())
    });
    let app = Application::new("reel")
        .plugins([renamed(guard, "format", "output")])
        .command(
            Command::new("shows")
                .option("format", Opt::string())
                .option("raw", Opt::boolean())
                .action(options_read),
        );
    assert_eq!(
        groups_at(&app, &["shows"]),
        json!([{ "kind": "exclusive", "options": ["output", "raw"] }])
    );
    assert_eq!(
        run(&app, &["shows", "--format", "a", "--raw"]).await.status,
        0
    );
    assert_eq!(
        run(&app, &["shows", "--output", "a", "--raw"]).await.status,
        2
    );
}

#[tokio::test]
async fn a_remap_word_written_with_the_declared_name_reaches_the_plugins_own_option() {
    let shorthand = attaching("@acme/shorthand", "format")
        .on_unknown_option(|option| {
            let word = match option.spelling {
                "--json" => "--format=json",
                "--public" => "--output=text",
                "--film" => "--stock=35mm",
                _ => return Ok(None),
            };
            Ok(Some(OptionClaim::flag().remap([word])))
        })
        .with_options(|edits| {
            edits.named("format").rename("output");
        });
    let app = Application::new("reel").plugins([shorthand]).command(
        Command::new("shows")
            .option("format", Opt::string().aliases(["stock"]))
            .action(options_read),
    );
    for (word, printed) in [
        ("--json", "{\"output\":\"json\"}\n"),
        ("--public", "{\"output\":\"text\"}\n"),
        ("--film", "{\"format\":\"35mm\"}\n"),
    ] {
        assert_eq!(run(&app, &["shows", word]).await, completed(printed));
    }
}

#[tokio::test]
async fn a_remap_word_written_with_a_declared_negative_spelling_reaches_the_option() {
    let plain = Plugin::new("@acme/plain")
        .on_command_attach(|command| {
            if command.has_action() {
                command.option("total", Opt::boolean().polarity(Polarity::Both))?;
            }
            Ok(())
        })
        .on_unknown_option(|_| Ok(Some(OptionClaim::flag().remap(["--no-total"]))));
    let app = installed(renamed(plain, "total", "sum"));
    assert_eq!(
        run(&app, &["list", "--brief"]).await,
        completed("{\"sum\":false}\n")
    );
}

#[tokio::test]
async fn an_invocation_by_name_takes_the_public_name_alone() {
    let app = installed(renamed(
        attaching("@acme/shape", "format"),
        "format",
        "output",
    ));
    let invoke = |name: &str| {
        let values = InvocationValues::new().option(name, "json");
        let app = &app;
        async move {
            app.invoke(&["list"], values, InvokeOptions::new(), None)
                .await
        }
    };
    let InvocationOutcome::Completed { output, .. } = invoke("output").await else {
        panic!("the public name completes");
    };
    assert_eq!(output, "{\"output\":\"json\"}\n");
    assert!(matches!(
        invoke("format").await,
        InvocationOutcome::Failed { .. }
    ));
}

// Typed forms.

#[tokio::test]
async fn a_typed_plugin_declares_its_globals_its_local_set_or_both() {
    fn log() -> Plugin<LogOptions> {
        Plugin::typed("@acme/log")
    }
    fn both() -> Plugin<LogOptions, StampOptions> {
        Plugin::typed("@acme/both").middleware(
            Activation::Always,
            |ctx: MiddlewareContext<LogOptions>, next| async move {
                let audit = ctx.options.is_some_and(|options| options.audit);
                let stamp = ctx.own_options.option::<Option<String>>("stamp")?;
                ctx.out.print(&format!("{audit} {stamp:?}")).await?;
                next.run().await?;
                Ok(())
            },
        )
    }
    let global = installed(log());
    assert_eq!(global.inspect().unwrap().globals[0].name(), "audit");
    assert_eq!(options_at(&global, &["list"]), Vec::<String>::new());
    let local = installed(stamp().middleware(
        Activation::Always,
        |ctx: MiddlewareContext<NoOptions>, next| async move {
            assert!(ctx.options.is_some());
            next.run().await?;
            Ok(())
        },
    ));
    assert!(local.inspect().unwrap().globals.is_empty());
    assert_eq!(run(&local, &["list"]).await, completed("{}\n"));
    // A chain keeps the typed fields.
    let app = installed(
        both()
            .with_options(|edits| {
                edits.locals.stamp.rename("tag");
            })
            .with_options(|edits| {
                edits.locals.log_group.rename("group");
            }),
    );
    assert_eq!(options_at(&app, &["list"]), ["tag", "group"]);
    assert_eq!(
        run(&app, &["--audit", "list", "--tag", "ci"]).await,
        completed("true Some(\"ci\")\n{\"audit\":true,\"tag\":\"ci\"}\n")
    );
}

#[tokio::test]
async fn a_helper_generic_over_global_inputs_registers_a_middleware() {
    fn counted<O: GlobalInputs>(plugin: Plugin<O>) -> Plugin<O> {
        plugin.middleware(
            Activation::Always,
            |ctx: MiddlewareContext<O>, next| async move {
                ctx.out.print("counted").await?;
                next.run().await?;
                Ok(())
            },
        )
    }
    let app = installed(counted(Plugin::new("@acme/log").options::<LogOptions>()));
    assert_eq!(run(&app, &["list"]).await, completed("counted\n{}\n"));
}

#[test]
fn a_settings_builder_and_an_installed_plugin_take_edits_by_declared_name() {
    struct Tagging(&'static str);
    impl From<Tagging> for AnyPlugin {
        fn from(settings: Tagging) -> Self {
            attaching("@acme/tag", settings.0).into()
        }
    }
    let once: AnyPlugin = Tagging("tag").with_options(|edits| {
        edits.named("tag").rename("mark");
    });
    let twice = once.with_options(|edits| {
        edits.named("tag").rename("label");
    });
    assert_eq!(options_at(&installed(twice), &["list"]), ["label"]);
}

// Faults.

fn fault_of<I, R, S: State>(app: &Application<I, R, S>) -> (String, String) {
    let fault = app.inspect().unwrap_err();
    (rule_name(&fault), rule_text(&fault))
}

/// `list`, whose author declares `label` through `declare`.
fn beside(
    plugin: impl Into<AnyPlugin>,
    list: Command<NoInputs, NoResult, Done>,
) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    Application::new("notes")
        .plugins([plugin.into()])
        .command(list)
}

fn tagging() -> Plugin {
    renamed(attaching("@acme/tag", "tag"), "tag", "label")
}

#[test]
fn a_renamed_option_that_still_collides_names_the_command_the_name_and_both_owners() {
    let list = || Command::new("list");
    let pair = |rule: &str, text: &str| (rule.to_owned(), text.to_owned());
    let opening = "Plugin \"@acme/tag\" declares option \"tag\", renamed \"label\", on Command \"list\", which is already declared as";
    assert_eq!(
        fault_of(&beside(
            tagging(),
            list().option("label", Opt::string()).action(options_read)
        )),
        pair(
            "option-declared-twice",
            &format!(
                "{opening} a local option. Rename the option with with_options(), rename the Command's option, or omit the plugin."
            )
        )
    );
    assert_eq!(
        fault_of(&beside(
            tagging(),
            list().argument("label", Arg::string()).action(options_read)
        )),
        pair(
            "name-shared-across-kinds",
            &format!("{opening} an argument. Rename the Command's argument or omit the plugin.")
        )
    );
    let global = installed_with_global(tagging());
    assert_eq!(
        fault_of(&global),
        pair(
            "option-declared-twice",
            &format!(
                "{opening} a global option. Rename the option with with_options(), rename the global option, or omit the plugin."
            )
        )
    );
    let owner = Plugin::new("@acme/global").option("label", Opt::string());
    let plugins = Application::new("notes")
        .plugins([tagging(), owner])
        .command(printing("list"));
    assert_eq!(
        fault_of(&plugins),
        pair(
            "option-declared-twice",
            &format!(
                "{opening} an option of plugin \"@acme/global\". Rename the option with with_options(), or install one of the two plugins."
            )
        )
    );
    let mark = renamed(attaching("@acme/mark", "mark"), "mark", "label");
    let hooks = Application::new("notes")
        .plugins([mark, tagging()])
        .command(printing("list"));
    assert_eq!(
        fault_of(&hooks),
        pair(
            "option-declared-twice",
            &format!(
                "{opening} option \"mark\", renamed \"label\", of plugin \"@acme/mark\". Rename the option with with_options(), or install one of the two plugins."
            )
        )
    );
}

fn installed_with_global(
    plugin: impl Into<AnyPlugin>,
) -> Application<NoInputs, NoResult, loomcli_core::Group> {
    Application::new("notes")
        .plugins([plugin.into()])
        .global_option("label", Opt::string())
        .command(printing("list"))
}

#[test]
fn a_renamed_option_whose_long_spelling_is_taken_names_both_names() {
    let app = beside(
        tagging(),
        Command::new("list")
            .option("mark", Opt::string().aliases(["label"]))
            .action(options_read),
    );
    assert_eq!(
        fault_of(&app),
        (
            "spelling-taken".to_owned(),
            "Plugin \"@acme/tag\" declares option \"tag\", renamed \"label\", with spelling \"--label\" on Command \"list\", which \"--mark\" already uses. Edit the option with with_options(), change the spelling of the Command's option, or omit the plugin.".to_owned()
        )
    );
}

#[test]
fn a_rename_resolves_a_collision_and_a_finding_shows_the_attached_set() {
    let list = || {
        Command::new("list")
            .option("stamp", Opt::string())
            .action(options_read)
    };
    let fault = beside(stamp(), list()).inspect().unwrap_err();
    assert_eq!(rule_name(&fault), "option-declared-twice");
    let clear = stamp().with_options(|edits| {
        edits.stamp.rename("label");
    });
    assert!(beside(clear, list()).check().is_empty());
    let taken = Command::new("list")
        .option("label", Opt::string())
        .action(options_read);
    let still = stamp().with_options(|edits| {
        edits.stamp.rename("label");
    });
    let faults = beside(still, taken).check();
    let message = faults[0].message();
    assert!(
        message.contains(".attach_options(&OptionSet::new().option(\"label\""),
        "{message}"
    );
    assert!(message.contains("renamed \"label\""), "{message}");
}

#[test]
fn one_plugin_attaches_no_two_options_of_one_declared_name() {
    let twice = Plugin::new("@acme/twice").on_command_attach(|command| {
        if command.has_action() {
            command
                .attach_options(&StampOptions::with_options(|edits| {
                    edits.stamp.rename("label");
                }))?
                .option("stamp", Opt::string())?;
        }
        Ok(())
    });
    let (rule, text) = fault_of(&installed(twice));
    assert_eq!(rule, "option-declared-twice");
    assert_eq!(
        text,
        "Plugin \"@acme/twice\" attaches option \"stamp\" to Command \"list\" and uses that name for another option it attached. Declare one of the two options under another name in the plugin."
    );
}

#[test]
fn an_attached_option_never_has_the_declared_name_of_the_plugins_own_global() {
    // A typed set meets it at the call, whichever declares the name first.
    fn typed() -> Plugin<StampOptions> {
        Plugin::typed("@acme/both").option("stamp", Opt::string())
    }
    let message = panic_message(|| drop(typed()));
    assert_eq!(panic_rule(&message), "option-declared-twice");
    assert_eq!(
        thrown(|| drop(typed())),
        "Plugin \"@acme/both\" declares option \"stamp\" both as a global option and in its local options. Declare one of the two options under another name in the plugin."
    );
    // A hook's option meets it at build, a renamed one included.
    let hooked = attaching("@acme/both", "stamp")
        .option("stamp", Opt::string())
        .with_options(|edits| {
            edits.named("stamp").rename("label");
        });
    let (rule, text) = fault_of(&installed(hooked));
    assert_eq!(rule, "option-declared-twice");
    assert_eq!(
        text,
        "Plugin \"@acme/both\" attaches option \"stamp\" to Command \"list\" and uses that name for a global option of its own. Declare one of the two options under another name in the plugin."
    );
}

#[test]
fn an_unrenamed_option_that_repeats_the_plugins_own_name_reports_the_plugin_alone() {
    let twice = Plugin::new("@acme/twice").on_command_attach(|command| {
        if command.has_action() {
            command
                .attach_options(&StampOptions::option_set())?
                .option("stamp", Opt::string())?;
        }
        Ok(())
    });
    assert_eq!(
        fault_of(&installed(twice)).1,
        "Plugin \"@acme/twice\" attaches option \"stamp\" to Command \"list\" and uses that name for another option it attached. Declare one of the two options under another name in the plugin."
    );
    let global = attaching("@acme/both", "stamp").option("stamp", Opt::string());
    assert_eq!(
        fault_of(&installed(global)).1,
        "Plugin \"@acme/both\" attaches option \"stamp\" to Command \"list\" and uses that name for a global option of its own. Declare one of the two options under another name in the plugin."
    );
}

#[test]
fn a_setting_for_a_global_option_names_a_local_one_as_what_it_is() {
    let short = || drop(stamp().short("stamp", 's'));
    assert_eq!(panic_rule(&panic_message(short)), "plugin-option-name");
    assert_eq!(
        thrown(short),
        "Plugin \"@acme/stamp\" sets a short spelling on option \"stamp\", which is a local option of the plugin. Give the option this setting where the local option set declares it."
    );
    assert_eq!(
        thrown(|| drop(stamp().env("stamp", ["STAMP"]))),
        "Plugin \"@acme/stamp\" binds environment variables to option \"stamp\", which is a local option of the plugin. Give the option this setting where the local option set declares it."
    );
    assert_eq!(
        thrown(|| {
            drop(
                stamp().middleware(Activation::options(["stamp"]), async |_context, next| {
                    next.run().await?;
                    Ok(())
                }),
            );
        }),
        "Plugin \"@acme/stamp\" activates its middleware on option \"stamp\", which is a local option of the plugin. Use Activation::Always, and read the option inside the middleware."
    );
}

#[test]
fn an_edit_of_an_option_the_plugin_never_adds_is_a_fault_another_owner_never_satisfies() {
    let misspelled = attaching("@acme/tag", "tag").with_options(|edits| {
        edits.named("stamp").rename("label");
    });
    let app = Application::new("notes")
        .plugins((stamp(), misspelled))
        .command(printing("list"));
    assert_eq!(
        fault_of(&app),
        (
            "option-edit-unmatched".to_owned(),
            "Plugin \"@acme/tag\" has an edit for option \"stamp\", which it adds nowhere in this application. Name an option the plugin adds, or remove the edit.".to_owned()
        )
    );
    // A plugin with no hook and no set attaches nothing at all.
    let bare = renamed(Plugin::new("@acme/bare"), "stmap", "label");
    assert_eq!(fault_of(&installed(bare)).0, "option-edit-unmatched");
}

#[test]
fn an_edit_keyed_by_an_argument_a_hook_attaches_matches_nothing() {
    let targeting = Plugin::new("@acme/target").on_command_attach(|command| {
        if command.has_action() {
            command.argument("target", Arg::string())?;
        }
        Ok(())
    });
    assert_eq!(
        fault_of(&installed(renamed(targeting, "target", "place"))).0,
        "option-edit-unmatched"
    );
}

#[test]
fn an_edit_of_a_typed_set_stands_where_the_set_reached_no_command() {
    let app = Application::new("notes").plugins((
        stamp().with_options(|edits| {
            edits.named("stamp").rename("label");
        }),
        Plugin::new("@acme/doctor").commands([printing("doctor")]),
    ));
    assert_eq!(app.check().len(), 0);
}

#[test]
fn a_plugins_edit_faults_at_the_call_for_an_invalid_name_and_at_build_for_a_name_given_twice() {
    let invalid = || {
        drop(stamp().with_options(|edits| {
            edits.stamp.rename("a b");
        }))
    };
    assert_eq!(panic_rule(&panic_message(invalid)), "declared-name");
    // One name for two options is a fault only where a Command holds both.
    let twice = || {
        stamp().with_options(|edits| {
            edits.stamp.rename("x");
            edits.log_group.rename("x");
        })
    };
    assert_eq!(
        fault_of(&installed(twice())),
        (
            "option-declared-twice".to_owned(),
            "Plugin \"@acme/stamp\" declares option \"log-group\", renamed \"x\", on Command \"list\", which is already declared as option \"stamp\", renamed \"x\", of plugin \"@acme/stamp\". Give each of the two options a name of its own with with_options().".to_owned()
        )
    );
}
