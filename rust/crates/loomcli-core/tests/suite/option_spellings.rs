//! Option edits that replace or remove a short spelling and replace the alias lists, of a set's
//! `with_options` and a plugin's.
//!
//! Acceptance plan, over `docs/core/options.md#what-an-edit-changes` and
//! `docs/core/plugin-contract.md#editing-a-plugins-options`:
//!
//! - Merge. Each property a later edit states wins, the rest survive, the two lists are apart,
//!   and the later of `short` and `remove_short` wins.
//! - Parsing. A released letter is reused in a short group, and every spelling of one option
//!   counts, collects, or repeats as its long spelling does.
//! - Listings. The graph holds the lists the edits left, and no alias is a key of `invoke()`.
//! - Batch. Letters swap within a set and across two plugins and the application.
//! - Settings. A factory's short setting is beneath every edit, whatever the call order.
//! - Remap words. A letter, an alias, or a set's name that the plugin's code gave an option means
//!   that option, whatever an edit left of it.
//! - Faults. A collision names both owners, and a short-only or marked option keeps its shape.

use crate::support::faults::{panic_message, panic_rule, rule_name, rule_text, thrown};
use crate::support::{Ran, record_json, run, usage};
use loomcli_core::{
    Application, Command, Context, GlobalOptionDecl, Group, InvocationOutcome, InvocationValues,
    InvokeOptions, NoInputs, NoResult, Opt, OptionClaim, OptionNode, OptionSet, Plugin, Polarity,
};

type App = Application<NoInputs, NoResult, Group>;

fn printed(stdout: &str) -> Ran {
    Ran {
        status: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

async fn supplied(ctx: Context) -> loomcli_core::Outcome {
    ctx.out
        .print(&record_json(&ctx.supplied.options).to_string())
        .await
}

const NONE: fn(Context) -> std::future::Ready<loomcli_core::Outcome> =
    |_| std::future::ready(Ok(()));

fn packing(set: &OptionSet) -> Command {
    Command::new("pack").options(set).action(supplied)
}

fn kit(set: &OptionSet) -> App {
    Application::new("kit").command(packing(set))
}

fn counters() -> OptionSet {
    OptionSet::new()
        .option("tally", Opt::count().short('t').aliases(["count"]))
        .option("tag", Opt::string().multiple().short('g'))
        .option("mode", Opt::string().last_wins().short('m'))
        .option("note", Opt::string().short('n'))
        .option(
            "sign",
            Opt::boolean()
                .polarity(Polarity::Both)
                .visible_aliases(["seal"]),
        )
        .with_options(|edits| {
            edits
                .named("tally")
                .short('y')
                .aliases(Vec::<String>::new())
                .visible_aliases(["passes"]);
            edits.named("tag").remove_short().aliases(["label"]);
            edits.named("mode").rename("style").short('t');
            edits.named("note").aliases(["memo"]);
            edits
                .named("sign")
                .visible_aliases(Vec::<String>::new())
                .aliases(["approve"]);
        })
}

#[tokio::test]
async fn every_spelling_an_edit_leaves_binds_the_one_option() {
    let app = kit(&counters());
    assert_eq!(
        run(&app, &["pack", "-yyt", "raw", "--passes", "--tally"]).await,
        printed(r#"{"style":"raw","tag":[],"tally":4}"#)
    );
    assert_eq!(
        run(
            &app,
            &["pack", "--tag", "a", "--label", "b", "--style=x", "-ty"]
        )
        .await,
        printed(r#"{"style":"y","tag":["a","b"]}"#)
    );
    assert_eq!(
        run(&app, &["pack", "--approve"]).await,
        printed(r#"{"sign":true,"tag":[]}"#)
    );
    assert_eq!(
        run(&app, &["pack", "--no-approve"]).await,
        printed(r#"{"sign":false,"tag":[]}"#)
    );
    assert_eq!(
        run(&app, &["pack", "--sign", "--no-approve"]).await,
        usage(
            "kit: Option \"--no-approve\" can be supplied only once. Remove the repeated option."
        )
    );
    assert_eq!(
        run(&app, &["pack", "--note", "a", "--memo", "b"]).await,
        usage("kit: Option \"--memo\" can be supplied only once. Remove the repeated option.")
    );
    for spelling in ["-g", "-m", "--count", "--seal", "--mode"] {
        let ran = run(&app, &["pack", spelling]).await;
        assert!(
            ran.stderr
                .starts_with(&format!("kit: Unknown option \"{spelling}\"")),
            "{ran:?}"
        );
    }
}

fn node(app: &App, name: &str) -> std::sync::Arc<OptionNode> {
    let graph = app.inspect().unwrap();
    let pack = graph.command(&["pack"]).unwrap();
    pack.options
        .iter()
        .find(|option| option.name() == name)
        .unwrap()
        .clone()
}

#[tokio::test]
async fn the_graph_holds_the_lists_the_edits_left_and_invoke_takes_names_alone() {
    let app = kit(&counters());
    let tally = node(&app, "tally");
    assert_eq!(
        (tally.short(), tally.aliases(), tally.visible_aliases()),
        (
            Some("-y"),
            &["passes".to_owned()][..],
            &["passes".to_owned()][..]
        )
    );
    let tag = node(&app, "tag");
    assert_eq!(
        (tag.short(), tag.aliases(), tag.visible_aliases().len()),
        (None, &["label".to_owned()][..], 0)
    );
    let outcome = app
        .invoke(
            &["pack"],
            InvocationValues::new().option("label", vec!["a"]),
            InvokeOptions::new(),
            None,
        )
        .await;
    let InvocationOutcome::Failed { failure, .. } = outcome else {
        panic!("an alias is no key");
    };
    assert!(format!("{failure:?}").contains("label"), "{failure:?}");
}

#[tokio::test]
async fn a_later_edit_replaces_only_what_it_states() {
    let base = OptionSet::new().option(
        "bytes",
        Opt::string()
            .short('b')
            .aliases(["size"])
            .visible_aliases(["min"]),
    );
    let first = base.with_options(|edits| {
        edits.named("bytes").remove_short().short('l');
    });
    let cleared = first.with_options(|edits| {
        edits.named("bytes").visible_aliases(Vec::<String>::new());
    });
    let long = cleared.with_options(|edits| {
        edits.named("bytes").short('x').remove_short();
    });
    for (set, short, hidden, visible) in [
        (&base, Some("-b"), 2, 1),
        (&first, Some("-l"), 2, 1),
        (&cleared, Some("-l"), 1, 0),
        (&long, None, 1, 0),
    ] {
        let option = node(&kit(set), "bytes");
        assert_eq!(
            (
                option.short(),
                option.aliases().len(),
                option.visible_aliases().len()
            ),
            (short, hidden, visible)
        );
    }
}

#[tokio::test]
async fn an_alias_counts_again_after_a_later_rename() {
    let set = OptionSet::new()
        .option("size", Opt::string())
        .with_options(|edits| {
            edits.named("size").aliases(["size", "bytes"]);
        });
    let renamed = set.with_options(|edits| {
        edits.named("size").rename("least");
    });
    assert_eq!(node(&kit(&set), "size").aliases(), ["bytes"]);
    assert_eq!(node(&kit(&renamed), "least").aliases(), ["size", "bytes"]);
}

#[tokio::test]
async fn letters_swap_within_a_set_and_across_plugins_and_the_application() {
    let set = OptionSet::new()
        .option("from", Opt::boolean().short('f'))
        .option("to", Opt::boolean().short('t'))
        .with_options(|edits| {
            edits.named("from").short('t');
            edits.named("to").short('f');
        });
    assert_eq!(
        run(&kit(&set), &["pack", "-t"]).await,
        printed(r#"{"from":true}"#)
    );
    let one = Plugin::new("@acme/one")
        .option("audit", Opt::boolean().short('a'))
        .with_options(|edits| {
            edits.named("audit").short('b');
        });
    let two = Plugin::new("@acme/two")
        .option("brief", Opt::boolean().short('b'))
        .with_options(|edits| {
            edits.named("brief").short('c');
        });
    let app = Application::new("kit")
        .plugins([one, two])
        .global_option("config", Opt::boolean().short('a'))
        .command(Command::new("pack").action(NONE));
    let graph = app.inspect().unwrap();
    let letters: Vec<_> = graph
        .globals
        .iter()
        .map(|option| (option.name(), option.short().unwrap_or_default()))
        .collect();
    assert_eq!(
        letters,
        [("config", "-a"), ("audit", "-b"), ("brief", "-c")]
    );
}

#[tokio::test]
async fn a_factorys_short_setting_is_beneath_every_edit() {
    let edit = |plugin: Plugin| {
        plugin.with_options(|edits| {
            edits.named("audit").short('r');
        })
    };
    let base = || Plugin::new("@acme/audit").option("audit", Opt::boolean());
    for plugin in [
        edit(base().short("audit", 'a')),
        edit(base()).short("audit", 'a'),
    ] {
        let app = Application::new("kit")
            .plugins([plugin])
            .command(Command::new("pack").action(NONE));
        assert_eq!(app.inspect().unwrap().globals[0].short(), Some("-r"));
    }
}

#[tokio::test]
async fn a_remap_word_with_a_declared_letter_means_the_plugins_option() {
    let plugin = Plugin::new("@acme/audit")
        .option("quiet", Opt::boolean().short('q'))
        .option("level", Opt::string().short('l'))
        .on_unknown_option(|option| {
            Ok(match option.spelling {
                "--hush" => Some(OptionClaim::flag().remap(["-qlhigh"])),
                _ => None,
            })
        })
        .with_options(|edits| {
            edits.named("quiet").short('s');
            edits.named("level").remove_short();
        });
    let app = Application::new("kit").plugins([plugin]).command(
        Command::new("pack")
            .option("local", Opt::boolean().short('q'))
            .action(async |ctx: Context| {
                let quiet: bool = ctx.option("quiet")?;
                let local: bool = ctx.option("local")?;
                let level: Option<String> = ctx.option("level")?;
                ctx.out.print(&format!("{quiet} {local} {level:?}")).await
            }),
    );
    assert_eq!(
        run(&app, &["pack", "--hush"]).await,
        printed("true false Some(\"high\")")
    );
}

/// A plugin that rewrites four words into long spellings its own code gave its options.
fn filters() -> Plugin {
    let set = OptionSet::new()
        .option("stamp", Opt::string())
        .with_options(|edits| {
            edits.named("stamp").rename("mark");
        });
    Plugin::new("@acme/filters")
        .option(
            "eq",
            Opt::string().aliases(["where"]).visible_aliases(["equals"]),
        )
        .option(
            "gloss",
            Opt::boolean().polarity(Polarity::Both).aliases(["shiny"]),
        )
        .option("ne", Opt::string().aliases(["unless"]))
        .commands([Command::new("report")
            .options(&set)
            .action(async |ctx: Context| {
                let mark: Option<String> = ctx.option("mark")?;
                ctx.out.print(&format!("mark={mark:?}")).await
            })])
        .on_unknown_option(|option| {
            let word = match option.spelling {
                "--by-alias" => "--where=a",
                "--by-negative" => "--no-shiny",
                "--by-set" => "--mark=s",
                "--by-visible" => "--equals=v",
                "--by-declared" => "--eq=5",
                _ => return Ok(None),
            };
            let claim = if option.spelling == "--by-declared" {
                OptionClaim::string()
            } else {
                OptionClaim::flag()
            };
            Ok(Some(claim.remap([word])))
        })
}

fn moved() -> Plugin {
    filters().with_options(|edits| {
        edits
            .named("eq")
            .rename("match")
            .aliases(Vec::<String>::new())
            .visible_aliases(Vec::<String>::new());
        edits.named("gloss").aliases(["matte"]);
        edits.named("stamp").rename("seal");
    })
}

/// Runs `pack` with one word, and prints the options `names` holds.
async fn packed(
    plugin: Plugin,
    own: &[&'static str],
    names: &'static [&'static str],
    word: &str,
) -> Ran {
    let pack = own
        .iter()
        .fold(Command::new("pack"), |command, name| {
            command.option(name, Opt::string())
        })
        .action(move |ctx: Context| async move {
            let mut shown = Vec::new();
            for name in names {
                let value: Option<String> = ctx.option(name)?;
                shown.push(format!("{name}={value:?}"));
            }
            ctx.out.print(&shown.join(" ")).await
        });
    let app = Application::new("kit").plugins([plugin]).command(pack);
    run(&app, &["pack", word]).await
}

#[tokio::test]
async fn a_remap_word_with_an_alias_an_edit_took_means_the_plugins_option() {
    for (word, value) in [("--by-alias", "a"), ("--by-visible", "v")] {
        assert_eq!(
            packed(moved(), &[], &["match"], word).await,
            printed(&format!("match=Some(\"{value}\")"))
        );
        assert_eq!(
            packed(
                moved(),
                &["where", "equals"],
                &["match", "where", "equals"],
                word
            )
            .await,
            printed(&format!("match=Some(\"{value}\") where=None equals=None"))
        );
    }
    assert_eq!(
        packed(filters(), &[], &["eq"], "--by-alias").await,
        printed("eq=Some(\"a\")")
    );
}

#[tokio::test]
async fn a_remap_word_means_the_option_that_lost_it_when_another_of_the_plugins_takes_it() {
    let swapped = filters().with_options(|edits| {
        edits.named("eq").aliases(["unless"]);
        edits.named("ne").aliases(["where"]);
    });
    assert_eq!(
        packed(swapped, &[], &["eq", "ne"], "--by-alias").await,
        printed("eq=Some(\"a\") ne=None")
    );
}

#[tokio::test]
async fn a_remap_word_with_a_negative_form_an_edit_took_means_the_plugins_option() {
    let pack = Command::new("pack")
        .option("shiny", Opt::boolean().polarity(Polarity::Negative))
        .action(async |ctx: Context| {
            let gloss: bool = ctx.option("gloss")?;
            let shiny: bool = ctx.option("shiny")?;
            ctx.out.print(&format!("{gloss} {shiny}")).await
        });
    let app = Application::new("kit").plugins([moved()]).command(pack);
    assert_eq!(
        run(&app, &["pack", "--by-negative"]).await,
        printed("false true")
    );
}

#[tokio::test]
async fn a_remap_word_with_a_sets_name_means_the_plugins_option() {
    for plugin in [filters(), moved()] {
        let app = Application::new("kit").plugins([plugin]);
        assert_eq!(
            run(&app, &["report", "--by-set"]).await,
            printed("mark=Some(\"s\")")
        );
    }
    let app = Application::new("kit")
        .plugins([moved()])
        .global_option("mark", Opt::string());
    assert_eq!(
        run(&app, &["report", "--by-set"]).await,
        printed("mark=Some(\"s\")")
    );
}

fn unknown_remap(spelling: &str) -> Ran {
    usage(&format!(
        "kit: Unknown option \"{spelling}\". Supply a declared option; prefix a hyphenated path with \"./\"."
    ))
}

#[tokio::test]
async fn restricted_remap_words_keep_their_original_long_owners() {
    for reuse in [false, true] {
        let plugin = filters().with_options(|edits| {
            let eq = edits.named("eq").cli(false);
            if !reuse {
                eq.rename("match").aliases(["matching"]);
            }
            edits.named("gloss").cli(false).rename("finish");
            edits.named("stamp").cli(false).rename("seal");
        });
        let app = Application::new("kit").plugins([plugin]);
        let (app, pack) = if reuse {
            (
                app.global_option("mark", Opt::string()),
                Command::new("pack")
                    .option("archive", Opt::string().aliases(["eq", "where", "equals"]))
                    .option("shiny", Opt::boolean().polarity(Polarity::Negative)),
            )
        } else {
            (app, Command::new("pack"))
        };
        let app = app.command(pack.action(supplied));
        for (command, word, original) in [
            ("pack", "--by-declared=5", "--by-declared"),
            ("pack", "--by-alias", "--by-alias"),
            ("pack", "--by-visible", "--by-visible"),
            ("pack", "--by-negative", "--by-negative"),
            ("report", "--by-set", "--by-set"),
        ] {
            assert_eq!(run(&app, &[command, word]).await, unknown_remap(original));
        }
        if reuse {
            assert_eq!(
                run(&app, &["pack", "--eq=5"]).await,
                printed(r#"{"archive":"5"}"#)
            );
        }
    }
}

#[tokio::test]
async fn a_short_group_cannot_transfer_a_restricted_remap_letter() {
    let plugin = Plugin::new("@acme/audit")
        .option("quiet", Opt::boolean().short('q'))
        .option("level", Opt::string().short('l'))
        .on_unknown_option(|option| {
            Ok((option.spelling == "--hush").then(|| OptionClaim::flag().remap(["-qlhigh"])))
        })
        .with_options(|edits| {
            edits.named("level").cli(false).short('x');
        });
    let app = Application::new("kit").plugins([plugin]).command(
        Command::new("pack")
            .option("local", Opt::string().short('l'))
            .action(supplied),
    );
    assert_eq!(
        run(&app, &["pack", "--hush"]).await,
        unknown_remap("--hush")
    );
    assert_eq!(
        run(&app, &["pack", "-lhigh"]).await,
        printed(r#"{"local":"high"}"#)
    );
}

// Faults.

/// The sentence of a plugin's formatter that takes `--format` back as an alias, in an application
/// that owns the spelling.
const PLUGIN_COLLISION: &str = "Option spelling \"--format\" is used by plugin \"@acme/format\" option \"format\", renamed \"output\",";

fn formatter() -> Plugin {
    Plugin::new("@acme/format")
}

fn taking_back(plugin: Plugin) -> Plugin {
    plugin.with_options(|edits| {
        edits.named("format").rename("output").aliases(["format"]);
    })
}

fn shows() -> Command {
    Command::new("shows")
        .option("format", Opt::string())
        .action(NONE)
}

fn collision(plugin: Plugin, command: Command) -> String {
    let fault = Application::new("reel")
        .plugins([plugin])
        .command(command)
        .inspect()
        .unwrap_err();
    assert_eq!(rule_name(&fault), "spelling-taken");
    rule_text(&fault)
}

#[test]
fn an_alias_collision_after_an_edit_names_the_command_and_both_owners() {
    let global = taking_back(formatter().option("format", Opt::string()));
    assert_eq!(
        thrown(|| drop(Application::new("reel").plugins([global]).command(shows()))),
        format!(
            "{PLUGIN_COLLISION} and the local option \"format\" on Command \"shows\". Edit the option with with_options(), change the spelling of the Command's option, or omit the plugin."
        )
    );
    let attached = taking_back(formatter().on_command_attach(|command| {
        command.option("format", Opt::string())?;
        Ok(())
    }));
    let owned = Command::new("shows")
        .option("film", Opt::string().aliases(["format"]))
        .action(NONE);
    assert_eq!(
        collision(attached, owned),
        "Plugin \"@acme/format\" declares option \"format\", renamed \"output\", with spelling \"--format\" on Command \"shows\", which \"--film\" already uses. Edit the option with with_options(), change the spelling of the Command's option, or omit the plugin."
    );
    let commands = taking_back(formatter().commands([shows()]));
    assert_eq!(
        thrown(|| drop(
            Application::new("reel")
                .plugins([commands])
                .global_option("film", Opt::string().aliases(["format"]))
        )),
        "Option spelling \"--format\" is used by plugin \"@acme/format\" option \"format\", renamed \"output\", on Command \"shows\" and the global option \"film\". Edit the option with with_options(), change the global option's spelling, or omit the plugin."
    );
}

#[test]
fn a_set_applied_to_a_command_collides_at_the_call() {
    let set = OptionSet::new()
        .option("format", Opt::string())
        .with_options(|edits| {
            edits.named("format").rename("output").aliases(["format"]);
        });
    assert_eq!(
        thrown(|| drop(
            Command::new("shows")
                .option("format", Opt::string())
                .options(&set)
        )),
        "Option spelling \"--format\" is used by both \"format\" and \"output\". Change one declaration."
    );
}

#[test]
fn a_short_only_option_keeps_its_letter_and_takes_no_alias() {
    let set = || OptionSet::new().option("force", Opt::boolean().short('f').short_only());
    let removed = thrown(|| {
        drop(set().with_options(|edits| {
            edits.named("force").remove_short();
        }));
    });
    assert_eq!(
        removed,
        "An option set has an edit for option \"force\" that removes its short spelling, the only spelling it has. Give the option another letter, or leave out remove_short()."
    );
    let aliased = thrown(|| {
        drop(set().with_options(|edits| {
            edits.named("force").visible_aliases(["hard"]);
        }));
    });
    assert_eq!(
        aliased,
        "An option set has an edit for option \"force\" that gives it an alias, which an option without a long spelling does not take. Remove the aliases from the edit."
    );
    let kept = set().with_options(|edits| {
        edits
            .named("force")
            .remove_short()
            .short('x')
            .aliases(Vec::<String>::new());
    });
    assert_eq!(node(&kit(&kept), "force").short(), Some("-x"));
}

#[test]
fn a_plugins_edit_of_a_short_only_option_is_judged_where_the_option_is() {
    let force = || Opt::boolean().short('f').short_only();
    let edited = |plugin: Plugin| {
        plugin.with_options(|edits| {
            edits.named("force").remove_short();
        })
    };
    let global = edited(Plugin::new("@acme/force").option("force", force()));
    let commands = edited(
        Plugin::new("@acme/force")
            .commands([Command::new("go").option("force", force()).action(NONE)]),
    );
    for plugin in [global, commands] {
        let sentence = thrown(move || drop(Application::new("kit").plugins([plugin])));
        assert!(
            sentence.starts_with(
                "Plugin \"@acme/force\" has an edit for option \"force\" that removes its short spelling"
            ),
            "{sentence}"
        );
    }
    let attached = edited(
        Plugin::new("@acme/force").on_command_attach(move |command| {
            command.option("force", force())?;
            Ok(())
        }),
    );
    let fault = Application::new("kit")
        .plugins([attached])
        .command(Command::new("pack").action(NONE))
        .inspect()
        .unwrap_err();
    assert_eq!(rule_name(&fault), "option-edit-spelling");
}

#[test]
fn an_option_core_reads_before_it_parses_takes_no_letter() {
    let marked = [
        ("color", Opt::boolean().color().into()),
        ("plain", Opt::boolean().plain().into()),
        ("background", Opt::string().background().into()),
    ];
    for (mark, option) in marked {
        let option: GlobalOptionDecl = option;
        let plugin = Plugin::new("@acme/look")
            .option("look", option)
            .with_options(|edits| {
                edits.named("look").remove_short().short('k');
            });
        assert_eq!(
            thrown(move || drop(Application::new("kit").plugins([plugin]))),
            "Plugin \"@acme/look\" has an edit for option \"look\" that gives it a short spelling, which an option core reads before parsing does not take. Leave out short() from the edit.",
            "{mark}"
        );
    }
    let plugin = Plugin::new("@acme/look")
        .option("look", Opt::boolean().color())
        .with_options(|edits| {
            edits.named("look").remove_short().aliases(["tint"]);
        });
    let graph = Application::new("kit")
        .plugins([plugin])
        .command(Command::new("pack").action(NONE))
        .inspect()
        .unwrap();
    assert_eq!(graph.globals[0].aliases(), ["tint"]);
}

#[test]
fn an_edit_meets_the_rules_of_a_letter_and_an_alias() {
    let set = || OptionSet::new().option("force", Opt::boolean());
    for (letter, alias, rule) in [
        (Some('é'), None, "option-config"),
        (None, Some("--hard"), "declared-name"),
    ] {
        let message = panic_message(|| {
            drop(set().with_options(|edits| {
                if let Some(letter) = letter {
                    edits.named("force").short(letter);
                }
                if let Some(alias) = alias {
                    edits.named("force").aliases([alias]);
                }
            }));
        });
        assert_eq!(panic_rule(&message), rule, "{message}");
    }
}

#[test]
fn an_alias_cannot_take_a_generated_negative_form() {
    let set = OptionSet::new()
        .option("sign", Opt::boolean().polarity(Polarity::Both))
        .option("seal", Opt::boolean());
    let message = panic_message(|| {
        drop(set.with_options(|edits| {
            edits.named("seal").aliases(["no-sign"]);
        }));
    });
    assert_eq!(panic_rule(&message), "spelling-taken", "{message}");
}
