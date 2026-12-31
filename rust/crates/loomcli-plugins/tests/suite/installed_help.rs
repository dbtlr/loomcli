//! The help option under other spellings, over `docs/plugins/help.md#help-variants` and
//! `docs/plugins/README.md`.
//!
//! - Variants. The installed short spelling asks for compact help and the long one for extended,
//!   and the letter the application took for itself asks for neither.
//! - Hints. The page's hints and the usage hint name the option as installed, in each language.
//! - No route. A graph with no help option prints no hint.
//! - Replacement. A help plugin of the author's marks its option, or names a Boolean one `help`, and
//!   the hints spell it.
//! - Every suggested command runs against the application that printed it.

use std::sync::Arc;

use loomcli_core::{
    Activation, AnyPlugin, Application, Command, Context, Group, MiddlewareContext, Next, NoInputs,
    NoOptions, NoResult, Opt, Phrasebook, Plugin, ProcessHandle, RunOptions, WithOptions,
};
use loomcli_plugins::help::extension::{
    CommandExample, HELP_COMMAND, HELP_INPUT, HelpCommandFacts, HelpInputFacts,
};
use loomcli_plugins::help::help;
use loomcli_plugins::help::views::{HelpPage, HelpVariant, help_page};
use loomcli_plugins::localization::localization;
use loomcli_plugins::phrasebooks;
use loomcli_testing::{MockFields, mock_process};
use loomcli_validators::one_of;

use crate::help_support::{Outcome, run};

type App = Application<NoInputs, NoResult, Group>;

/// `report` with a child, a validated option, details, and examples, and `pack`, which takes `-h`
/// for `--host`.
fn kit(plugins: Vec<AnyPlugin>) -> App {
    let facts = HelpCommandFacts::new()
        .details("Read the report.")
        .examples([CommandExample::new("report --usage")]);
    Application::new("kit")
        .description("Pack and send kits.")
        .plugins(plugins)
        .command(
            Command::new("report")
                .description("Print the report.")
                .option("layout", Opt::string().validate(one_of(["wide", "narrow"])))
                .extend([HELP_COMMAND.value(facts)])
                .command(
                    Command::new("send")
                        .description("Send it.")
                        .action(|ctx: Context| async move { ctx.out.print("sent").await }),
                )
                .action(|ctx: Context| async move { ctx.out.print("report").await }),
        )
        .command(
            Command::new("pack")
                .description("Pack.")
                .option("host", Opt::string().short('h'))
                .action(|ctx: Context| async move {
                    let host: Option<String> = ctx.option("host")?;
                    ctx.out.print(host.as_deref().unwrap_or("none")).await
                }),
        )
}

fn moved() -> AnyPlugin {
    help().with_options(|edits| {
        edits.named("help").rename("usage").short('u');
    })
}

/// The command line a `Run ...` sentence names, with `<command>` filled in.
fn suggested(line: &str) -> Vec<String> {
    let rest = line.split_once("Run ").unwrap().1.trim_start_matches('"');
    let command = rest
        .split("\" to see")
        .next()
        .unwrap()
        .split(" for ")
        .next()
        .unwrap();
    command
        .split(' ')
        .skip(1)
        .map(|word| word.replace("<command>", "send"))
        .collect()
}

fn hints(outcome: &Outcome) -> Vec<String> {
    outcome
        .stdout
        .lines()
        .chain(outcome.stderr.lines())
        .filter(|line| line.starts_with("Run "))
        .map(str::to_owned)
        .collect()
}

async fn words(app: &App, argv: &[String]) -> Outcome {
    run(app, &argv.iter().map(String::as_str).collect::<Vec<_>>()).await
}

#[tokio::test]
async fn the_installed_short_spelling_asks_for_compact_help_and_the_long_one_for_extended() {
    let app = kit(vec![moved()]);
    let compact = run(&app, &["report", "-u"]).await;
    assert!(!compact.stdout.contains("Read the report."));
    assert_eq!(
        hints(&compact),
        [
            "Run kit report <command> -u for command details.",
            "Run kit report --usage for details and examples.",
        ]
    );
    let extended = run(&app, &["report", "--usage"]).await;
    assert!(extended.stdout.contains("Read the report."));
    assert_eq!(
        hints(&extended),
        ["Run kit report <command> --usage for command details."]
    );
    assert_eq!(run(&app, &["pack", "-h", "web"]).await.stdout, "web\n");
}

#[tokio::test]
async fn an_option_with_no_short_spelling_has_no_compact_route_and_hints_name_the_long_one() {
    let app = kit(vec![help().with_options(|edits| {
        edits.named("help").rename("usage").remove_short();
    })]);
    let page = run(&app, &["report", "--usage"]).await;
    assert!(page.stdout.contains("Read the report."));
    assert_eq!(
        hints(&page),
        ["Run kit report <command> --usage for command details."]
    );
    let rejected = run(&app, &["report", "--layout", "tall"]).await;
    assert_eq!(
        hints(&rejected),
        ["Run \"kit report --usage\" to see the usage."]
    );
}

#[tokio::test]
async fn the_usage_hint_is_localized_and_names_the_installed_spelling() {
    struct German;
    impl phrasebooks::Help for German {
        fn usage_hint(&self, command: &[&str]) -> Option<String> {
            Some(format!("Siehe \"{}\".", command.join(" ")))
        }
    }
    let german = localization().language("de", Phrasebook::new().module(phrasebooks::help(German)));
    let app = kit(vec![moved(), german.into()]);
    let process = mock_process(
        MockFields::new()
            .argv(["report", "--layout", "tall"])
            .env("LANG", "de"),
    );
    let code = app
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    assert_eq!(code.get(), 2);
    assert!(
        process
            .stderr_text()
            .ends_with("Siehe \"kit report --usage\".\n"),
        "{}",
        process.stderr_text()
    );
}

/// A Command that draws the root's page through the help view, in an application that installs the
/// given plugins.
fn page_command(plugins: Vec<AnyPlugin>) -> App {
    kit(plugins).command(Command::new("show").action(|ctx: Context| async move {
        let page = HelpPage::new(
            Arc::clone(&ctx.graph.root),
            Arc::clone(&ctx.graph),
            HelpVariant::Extended,
        );
        ctx.out.render(&page, &help_page()).await
    }))
}

#[tokio::test]
async fn a_graph_with_no_help_option_prints_no_hint() {
    let page = run(&page_command(Vec::new()), &["show"]).await;
    assert_eq!(page.status, 0, "{}", page.stderr);
    assert!(page.stdout.contains("COMMANDS"));
    assert_eq!(hints(&page), Vec::<String>::new());
    let rejected = run(&page_command(Vec::new()), &["report", "--layout", "tall"]).await;
    assert_eq!(hints(&rejected), Vec::<String>::new());
}

#[tokio::test]
async fn an_unmarked_boolean_option_named_help_is_the_fallback_control_or_not() {
    for option in [Opt::boolean(), Opt::boolean().control()] {
        let plain = Plugin::new("@acme/plain").option("help", option);
        let page = run(&page_command(vec![plain.into()]), &["show"]).await;
        assert_eq!(
            hints(&page),
            ["Run kit <command> --help for command details."]
        );
    }
}

/// A help plugin of the author's, its option marked as the one that opens help.
fn guide() -> AnyPlugin {
    Plugin::new("@acme/guide")
        .option(
            "explain",
            Opt::boolean()
                .short('e')
                .control()
                .extend([HELP_INPUT.value(HelpInputFacts::new().opens_help())]),
        )
        .middleware(
            Activation::options(["explain"]),
            |ctx: MiddlewareContext<NoOptions>, _next: Next| async move {
                let page = HelpPage::new(
                    Arc::clone(&ctx.command),
                    Arc::clone(&ctx.graph),
                    HelpVariant::Extended,
                );
                ctx.out.render(&page, &help_page()).await?;
                Ok(())
            },
        )
        .into()
}

#[tokio::test]
async fn a_replacement_help_plugin_that_marks_its_option_is_the_one_the_hints_spell() {
    let page = run(&kit(vec![guide()]), &["report", "--explain"]).await;
    assert_eq!(
        hints(&page),
        ["Run kit report <command> --explain for command details."]
    );
}

#[tokio::test]
async fn every_example_and_suggested_command_runs_against_the_application_that_printed_it() {
    let app = kit(vec![
        moved(),
        loomcli_plugins::suggestions::suggestions().into(),
    ]);
    let compact = run(&app, &["report", "-u"]).await;
    let extended = run(&app, &["report", "--usage"]).await;
    let rejected = run(&app, &["report", "--layout", "tall"]).await;
    let near = run(&app, &["report", "--usag"]).await;
    assert!(
        near.stderr.contains("Did you mean \"--usage\"?"),
        "{}",
        near.stderr
    );
    let mut lines: Vec<Vec<String>> = [&compact, &extended, &rejected, &near]
        .into_iter()
        .flat_map(hints)
        .map(|line| suggested(&line))
        .collect();
    lines.extend(
        extended
            .stdout
            .lines()
            .filter_map(|line| line.trim().strip_prefix("$ kit "))
            .map(|line| line.split(' ').map(str::to_owned).collect()),
    );
    assert_eq!(lines.len(), 6, "{lines:?}");
    for argv in lines {
        let ran = words(&app, &argv).await;
        assert_eq!(ran.status, 0, "{argv:?}: {}", ran.stderr);
    }
}

/// CLI discovery should look exactly as it would without the host bindings or their group.
#[cfg(all(
    feature = "manifest",
    feature = "completion",
    feature = "manpage",
    feature = "skills"
))]
#[tokio::test]
async fn options_without_cli_input_leave_no_usage_group_or_reference_entry() {
    use loomcli_plugins::completion::completion;
    use loomcli_plugins::manifest::manifest;
    use loomcli_plugins::manpage::test_support::man_pages;
    use loomcli_plugins::skills::command_references;
    use loomcli_plugins::suggestions::suggestions;
    let app = |bound| {
        let mut kit =
            Application::new("kit").plugins((help(), manifest(), completion(), suggestions()));
        let mut list =
            Command::new("list").option("tag", Opt::string().description("Filter by tag."));
        if bound {
            kit = kit.global_option("region", Opt::string().cli(false).env(["KIT_REGION"]));
            list = list
                .option(
                    "profile",
                    Opt::string()
                        .cli(false)
                        .required()
                        .env(["KIT_PROFILE"])
                        .short('p')
                        .visible_aliases(["account"]),
                )
                .one_required(&["profile", "tag"]);
        }
        kit.command(list.action(|_: Context| async { Ok(()) }))
    };
    let bound = app(true);
    let baseline = app(false);
    for argv in [
        &["list", "--help"][..],
        &["list", "--manifest"],
        &["completion", "__complete", "--", "list", "-"],
        &["list", "--proflie"],
    ] {
        let actual = run(&bound, argv).await;
        let expected = run(&baseline, argv).await;
        assert_eq!(actual, expected, "{argv:?}");
    }
    let bound = bound.inspect().unwrap();
    let baseline = baseline.inspect().unwrap();
    assert_eq!(man_pages(&bound).unwrap(), man_pages(&baseline).unwrap());
    assert_eq!(
        command_references(&bound, [["list"]], false).unwrap(),
        command_references(&baseline, [["list"]], false).unwrap()
    );
}

#[tokio::test]
async fn help_without_cli_input_produces_neither_page_nor_usage_hints() {
    let app = page_command(vec![help().with_options(|edits| {
        edits.named("help").cli(false);
    })]);
    let page = run(&app, &["show"]).await;
    assert_eq!(page.status, 0);
    assert!(hints(&page).is_empty(), "{}", page.stdout);
    let error = run(&app, &["report", "--layout", "tall"]).await;
    assert_eq!(error.status, 2);
    assert!(hints(&error).is_empty(), "{}", error.stderr);
}

#[tokio::test]
async fn a_rejected_environment_value_without_cli_input_has_no_value_suggestion() {
    let app = Application::new("kit")
        .plugins([loomcli_plugins::suggestions::suggestions()])
        .option(
            "profile",
            Opt::string()
                .cli(false)
                .env(["PROFILE"])
                .validate(one_of(["reader", "writer"])),
        )
        .action(|_: Context| async { Ok(()) });
    let (error, _) =
        crate::help_support::run_with(&app, MockFields::new().env("PROFILE", "readr"), None).await;
    assert_eq!(error.status, 2);
    assert!(error.stderr.contains("PROFILE"), "{}", error.stderr);
    assert!(!error.stderr.contains("Did you mean"), "{}", error.stderr);
}
