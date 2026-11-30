//! Static value hints and the help Command cases from completion.test.ts at v0.20.0.

#![cfg(feature = "completion")]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod completion_support;

use std::sync::Arc;

use completion_support::{framed, nothing, shaped};
use loomcli_core::{Application, Arg, Command, CommandGraph, Opt, locate, read_extension};
use loomcli_plugins::completion::extension::{
    COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint as Argument,
    CompletionInputHint as Input,
};
use loomcli_plugins::completion::test_support::answer;
use serde_json::json;

fn task() -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Group> {
    Command::new("task")
        .description("Work with tasks.")
        .alias("todo")
        .visible_alias("tk")
        .command(
            Command::new("show")
                .description("Show a task.")
                .action(nothing),
        )
        .command(
            Command::new("shelve")
                .description("Shelve a task.")
                .action(nothing),
        )
        .command(Command::new("shred").hidden().action(nothing))
        .command(Command::new("shim").deprecated("Use show.").action(nothing))
}

fn hints() -> Arc<CommandGraph> {
    Application::new("kit")
        .global_option("color", Opt::string())
        .command(
            Command::new("load")
                .option(
                    "config",
                    Opt::string().short('c').extend([
                        COMPLETION_INPUT.value(Input::extensions(["json", "tar.gz", "json"]))
                    ]),
                )
                .option(
                    "into",
                    Opt::string()
                        .short('i')
                        .extend([COMPLETION_INPUT.value(Input::Directories)]),
                )
                .option("verbose", Opt::boolean().short('v'))
                .option(
                    "name",
                    Opt::string().extend([COMPLETION_INPUT.value(Input::Nothing)]),
                )
                .option(
                    "any",
                    Opt::string()
                        .short('a')
                        .extend([COMPLETION_INPUT.value(Input::Files)]),
                )
                .option("plain", Opt::string().short('p'))
                .option(
                    "pair",
                    Opt::string()
                        .arity(2)
                        .extend([COMPLETION_INPUT.value(Input::extensions(["yaml"]))]),
                )
                .option(
                    "mode",
                    Opt::string()
                        .extend([COMPLETION_INPUT.value(Input::Directories)])
                        .validate(shaped(["fast", "slow"])),
                )
                .argument(
                    "source",
                    Arg::string()
                        .extend([COMPLETION_ARGUMENT.value(Argument::extensions(["csv"]))]),
                )
                .action(nothing),
        )
        .command(
            Command::new("enter")
                .argument(
                    "folder",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(Argument::Directories)]),
                )
                .action(nothing),
        )
        .command(
            Command::new("quiet")
                .argument(
                    "word",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(Argument::Nothing)]),
                )
                .action(nothing),
        )
        .command(
            Command::new("wide")
                .argument(
                    "file",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(Argument::Files)]),
                )
                .action(nothing),
        )
        .command(
            Command::new("route")
                .option("as", Opt::string())
                .argument(
                    "path",
                    Arg::string()
                        .variadic()
                        .extend([COMPLETION_ARGUMENT.value(Argument::Commands)]),
                )
                .action(nothing),
        )
        .command(task())
        .command(
            Command::new("team")
                .description("Work with teams.")
                .action(nothing),
        )
        .command(Command::new("secret").hidden().action(nothing))
        .inspect()
        .unwrap()
}

fn offers(graph: &CommandGraph, words: &[&str], lines: &[&str], directive: u8) {
    assert_eq!(
        answer(graph, &locate(graph, words)).unwrap(),
        framed(lines, directive),
        "{words:?}"
    );
}

#[test]
fn extensions_offer_a_case_sensitive_filter_in_declared_order_without_prefix_matching() {
    let graph = hints();
    for words in [
        &["load", "--config", ""][..],
        &["load", "--config", "conf"],
        &["load", "-c", "conf"],
        &["load", "-vc", "conf"],
    ] {
        offers(&graph, words, &["json", "tar.gz"], 8);
    }
    for prefix in ["", "data"] {
        offers(&graph, &["load", prefix], &["csv"], 8);
    }
}

#[test]
fn file_filters_report_the_attached_value_lead_before_the_extensions() {
    let graph = hints();
    for (word, lead) in [
        ("--config=", "--config="),
        ("--config=conf", "--config="),
        ("-cconf", "-c"),
        ("-c=conf", "-c="),
        ("-vcconf", "-vc"),
    ] {
        offers(&graph, &["load", word], &[lead, "json", "tar.gz"], 8);
    }
    offers(&graph, &["load", "--into=sr"], &["--into="], 16);
    offers(&graph, &["load", "-isr"], &["-i"], 16);
}

#[test]
fn directories_offer_no_word_on_an_option_or_argument() {
    let graph = hints();
    offers(&graph, &["load", "--into", ""], &[], 16);
    offers(&graph, &["load", "-i", "sr"], &[], 16);
    offers(&graph, &["enter", ""], &[], 16);
    offers(&graph, &["enter", "sr"], &[], 16);
}

#[test]
fn a_command_positions_matching_children_take_precedence_over_a_file_filter() {
    let graph = Application::new("kit")
        .command(
            Command::new("table")
                .argument(
                    "source",
                    Arg::string()
                        .extend([COMPLETION_ARGUMENT.value(Argument::extensions(["csv"]))]),
                )
                .command(
                    Command::new("show")
                        .description("Show a table.")
                        .action(nothing),
                )
                .action(nothing),
        )
        .inspect()
        .unwrap();
    offers(&graph, &["table", "sh"], &["show\tShow a table."], 4);
    offers(&graph, &["table", "data"], &["csv"], 8);
}

#[test]
fn nothing_turns_off_file_completion_on_an_option_or_argument() {
    let graph = hints();
    offers(&graph, &["load", "--name", ""], &[], 4);
    offers(&graph, &["load", "--name="], &[], 4);
    offers(&graph, &["quiet", ""], &[], 4);
}

#[test]
fn explicit_or_implicit_file_completion_offers_only_an_attached_lead_that_has_a_value() {
    let graph = hints();
    for words in [
        &["load", "--any", ""][..],
        &["load", "--any="],
        &["load", "-a", "conf"],
        &["wide", ""],
        &["load", "-a="],
        &["load", "--plain="],
        &["load", "-vp="],
    ] {
        offers(&graph, words, &[], 0);
    }
    for (word, lead) in [
        ("--any=conf", "--any="),
        ("-aconf", "-a"),
        ("-a=conf", "-a="),
        ("-vaconf", "-va"),
        ("--plain=conf", "--plain="),
        ("-pconf", "-p"),
        ("-vpconf", "-vp"),
    ] {
        offers(&graph, &["load", word], &[lead], 0);
    }
}

#[test]
fn an_arity_option_applies_its_hint_to_each_word() {
    let graph = hints();
    offers(&graph, &["load", "--pair", ""], &["yaml"], 8);
    offers(&graph, &["load", "--pair", "a.yaml", ""], &["yaml"], 8);
    offers(
        &graph,
        &["load", "--pair", "a.yaml", "b.yaml", ""],
        &["csv"],
        8,
    );
}

#[test]
fn the_closed_set_takes_precedence_over_a_value_hint() {
    let graph = hints();
    offers(&graph, &["load", "--mode", ""], &["fast", "slow"], 4);
    offers(&graph, &["load", "--mode=s"], &["--mode=slow"], 4);
}

#[test]
fn commands_offers_the_listed_children_reached_by_the_arguments_earlier_words() {
    let graph = hints();
    let tasks = "task\tWork with tasks.";
    let teams = "team\tWork with teams.";
    let show = "show\tShow a task.";
    let shelve = "shelve\tShelve a task.";
    offers(
        &graph,
        &["route", ""],
        &["load", "enter", "quiet", "wide", "route", tasks, teams],
        4,
    );
    offers(&graph, &["route", "t"], &[tasks, teams], 4);
    offers(&graph, &["route", "tk"], &["tk\tWork with tasks."], 4);
    offers(&graph, &["route", "task", ""], &[show, shelve], 4);
    offers(&graph, &["route", "task", "sh"], &[show, shelve], 4);
    offers(&graph, &["route", "todo", "sho"], &[show], 4);
    offers(
        &graph,
        &["route", "--as", "x", "task", "--color", "red", "sho"],
        &[show],
        4,
    );
    for words in [
        &["route", "task", "shr"][..],
        &["route", "task", "show", ""],
        &["route", "secret", ""],
        &["route", "nope", ""],
    ] {
        offers(&graph, words, &[], 4);
    }
}

#[test]
fn inspection_publishes_the_plain_data_and_reads_it_back_without_the_plugin() {
    let graph = hints();
    let load = graph.command(&["load"]).unwrap();
    let config = &load.options[0];
    assert_eq!(
        config.extensions()[COMPLETION_INPUT.identity()],
        json!({"extensions": ["json", "tar.gz", "json"]})
    );
    assert_eq!(
        read_extension(config, &COMPLETION_INPUT).unwrap(),
        Some(Input::extensions(["json", "tar.gz", "json"]))
    );
    for (name, key, hint) in [
        ("enter", "directories", Argument::Directories),
        ("quiet", "none", Argument::Nothing),
        ("wide", "files", Argument::Files),
        ("route", "commands", Argument::Commands),
    ] {
        let command = graph.command(&[name]).unwrap();
        let argument = &command.arguments[0];
        assert_eq!(
            argument.extensions[COMPLETION_ARGUMENT.identity()],
            json!({key: true})
        );
        assert_eq!(
            read_extension(argument, &COMPLETION_ARGUMENT).unwrap(),
            Some(hint)
        );
    }
}

#[test]
fn an_empty_or_malformed_extension_list_is_the_invalid_extension_value_fault() {
    for names in [
        &[][..],
        &[".json"],
        &["a b"],
        &["js|ts"],
        &["file\n"],
        &["é"],
    ] {
        let fault = std::panic::catch_unwind(|| {
            let _ = Command::new("load").option(
                "file",
                Opt::string()
                    .extend([COMPLETION_INPUT.value(Input::extensions(names.iter().copied()))]),
            );
        })
        .unwrap_err();
        let message = fault.downcast_ref::<String>().unwrap();
        assert!(
            message.contains("@loomcli/core/invalid-extension-value"),
            "{message}"
        );
    }
}

#[cfg(feature = "help")]
#[test]
fn help_completes_the_command_path_the_parser_gave_its_argument() {
    use loomcli_plugins::{completion::completion, help::help};

    let graph = Application::new("app")
        .plugins((help().command(true), completion()))
        .command(task())
        .command(Command::new("secret").hidden().action(nothing))
        .inspect()
        .unwrap();
    offers(&graph, &["help", "ta"], &["task\tWork with tasks."], 4);
    offers(
        &graph,
        &["help", "task", "sh"],
        &["show\tShow a task.", "shelve\tShelve a task."],
        4,
    );
    offers(&graph, &["help", "s"], &[], 4);
    offers(&graph, &["help", "-", "ta"], &[], 4);
}
