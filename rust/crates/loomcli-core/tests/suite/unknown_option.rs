//! Remapping a field spelling to a declared filter through the plugin contract.

use std::ffi::OsString;
use std::sync::{Arc, Mutex};

use crate::support::{Ran, dispatched, report, run, run_with, usage};
use loomcli_core::{
    Application, Arg, Command, Group, InputError, NoInputs, NoResult, Opt, OptionClaim, Plugin,
    WordPosition, locate,
};
use loomcli_testing::MockFields;
use serde_json::json;

fn search() -> Application<NoInputs, NoResult, Group> {
    let filters = Plugin::new("filters").on_unknown_option(|option| {
        if option.path != ["find"] || option.spelling == "--fields" {
            return Ok(None);
        }
        let mut word = OsString::from(format!("--eq={}:", &option.spelling[2..]));
        if let Some(value) = option.value {
            word.push(value);
        }
        Ok(Some(OptionClaim::string().remap([word])))
    });
    Application::new("app")
        .plugins([filters])
        .command(
            Command::new("find")
                .option("eq", Opt::string().multiple())
                .option("limit", Opt::string())
                .action(report),
        )
        .command(Command::new("list").action(report))
}

fn unknown(word: &str) -> Ran {
    usage(&format!(
        "app: Unknown option \"{word}\". Supply a declared option; prefix a hyphenated path with \"./\"."
    ))
}

#[tokio::test]
async fn repeated_filters_supply_one_value_each_in_order_with_literal_text() {
    let result = dispatched(
        &search(),
        &[
            "find",
            "--type",
            "note",
            "--limit",
            "5",
            "--eq=x:y",
            "--type=note",
            "--Tag=a=b",
            "--empty=",
        ],
    )
    .await;
    assert_eq!(
        result["options"],
        json!({"eq":["type:note","x:y","type:note","Tag:a=b","empty:"],"limit":"5"})
    );
}

#[tokio::test]
async fn replacements_cannot_change_settings_already_applied_or_borrow_a_word() {
    let hook = Plugin::new("compat").on_unknown_option(|option| {
        let target = match option.spelling {
            "--debug" => "-v",
            "--ansi" => "--color",
            _ => "--limit",
        };
        Ok(Some(OptionClaim::flag().remap([target])))
    });
    let app = Application::new("app")
        .plugins([hook])
        .global_option("verbose", Opt::count().short('v').verbose())
        .global_option("color", Opt::boolean().color())
        .option("limit", Opt::string())
        .action(report);
    for word in ["--debug", "--ansi"] {
        assert_eq!(run(&app, &[word]).await, unknown(word));
    }
    assert_eq!(
        run(&app, &["--cap", "argument"]).await,
        usage("app: Option \"--limit\" requires a value. Supply a value after \"--limit\".")
    );
}

#[tokio::test]
async fn reserved_invalid_and_declined_spellings_retain_their_errors() {
    let app = search();
    for (argv, word) in [
        (vec!["find", "--fields", "name"], "--fields"),
        (vec!["list", "--type=note"], "--type"),
        (vec!["find", "--=note"], "--"),
        (vec!["find", "---type=note"], "---type"),
        (vec!["find", "--bad key=note"], "--bad key"),
        (vec!["find", "-z"], "-z"),
    ] {
        assert_eq!(run(&app, &argv).await, unknown(word));
    }
    assert_eq!(
        run(&app, &["find", "--type"]).await,
        usage("app: Option \"--type\" requires a value. Supply a value after \"--type\".")
    );
    for boundary in ["--limit", "--"] {
        assert_eq!(
            run(&app, &["find", "--type", boundary, "2"]).await,
            usage(
                "app: Option \"--type\" requires a value. Supply a value after \"--type\", or attach one that starts with a hyphen as \"--type=<value>\"."
            )
        );
    }
}

#[tokio::test]
async fn only_local_parsing_calls_hooks_and_the_first_claim_wins() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let first = Plugin::new("first").on_unknown_option({
        let seen = Arc::clone(&seen);
        move |option| {
            seen.lock().unwrap().push(option.spelling.to_owned());
            Ok((option.spelling == "--direct").then(OptionClaim::flag))
        }
    });
    let second = Plugin::new("second").on_unknown_option({
        let seen = Arc::clone(&seen);
        move |option| {
            seen.lock()
                .unwrap()
                .push(format!("second:{}", option.spelling));
            Ok(Some(OptionClaim::string().remap(["--limit=5"])))
        }
    });
    let app = Application::new("app")
        .plugins([first, second])
        .global_option(
            "verbose",
            Opt::count().short('v').aliases(["details"]).verbose(),
        )
        .option("root", Opt::boolean())
        .command(
            Command::new("find")
                .option("limit", Opt::string())
                .option("all", Opt::boolean().aliases(["every"]))
                .argument("words", Arg::string().variadic())
                .action(report),
        );
    assert!(matches!(
        locate(&app.inspect().unwrap(), &["find", "--direct", ""]),
        WordPosition::None
    ));
    let result = dispatched(
        &app,
        &[
            "find",
            "--direct",
            "literal",
            "--every",
            "--details",
            "--other",
            "-5",
            "-v",
            "--",
            "--x",
        ],
    )
    .await;
    assert_eq!(
        result["options"],
        json!({"all":true,"limit":"5","verbose":2})
    );
    assert_eq!(result["args"], json!({"words":["literal","--x"]}));
    assert_eq!(
        *seen.lock().unwrap(),
        ["--direct", "--other", "second:--other"]
    );
    seen.lock().unwrap().clear();
    assert_eq!(
        run(&app, &["--root", "find"]).await,
        usage(
            "app: Unknown option \"--root\". Supply a declared option, or pass it as an argument after \"--\"."
        )
    );
    assert_eq!(
        run(&app, &["--limit", "2", "find"]).await,
        usage("app: Option \"--limit\" belongs to command \"find\". Supply it after \"find\".")
    );
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn no_hook_hears_an_option_only_a_group_below_declares_though_the_error_names_no_command() {
    let hook = Plugin::new("compat").on_unknown_option(|_| Ok(Some(OptionClaim::string())));
    let app = Application::new("app")
        .plugins([hook])
        .command(
            Command::new("vault")
                .option("store", Opt::string())
                .command(Command::new("list").action(report)),
        )
        .action(report);
    assert_eq!(run(&app, &["--store", "x"]).await, unknown("--store"));
}

#[tokio::test]
async fn a_hook_hears_an_option_only_a_group_above_declares_when_it_follows_the_command() {
    let hook = Plugin::new("compat").on_unknown_option(|option| {
        Ok((option.path == ["vault", "find"]).then(|| OptionClaim::string().remap(["--limit=5"])))
    });
    let vault = Command::new("vault")
        .option("vault", Opt::string())
        .command(
            Command::new("find")
                .option("limit", Opt::string())
                .action(report),
        )
        .command(Command::new("list").action(report))
        .command(
            Command::new("status")
                .option("vault", Opt::string())
                .action(report),
        );
    let app = Application::new("app").plugins([hook]).command(vault);
    let not_taken = |command: &str| {
        usage(&format!(
            "app: Command \"vault {command}\" does not take \"--vault\". Commands that take it: vault status."
        ))
    };
    assert_eq!(
        dispatched(&app, &["vault", "find", "--vault", "x"]).await["options"],
        json!({ "limit": "5" })
    );
    assert_eq!(
        run(&app, &["vault", "list", "--vault", "x"]).await,
        not_taken("list")
    );
    // Routing already read the group's own option, so no hook hears it.
    assert_eq!(
        run(&app, &["vault", "--vault", "x", "find"]).await,
        not_taken("find")
    );
}

#[tokio::test]
async fn a_hook_can_fail_or_handle_a_flag_without_reentering_the_hook() {
    let hook = Plugin::new("legacy").on_unknown_option(|option| match option.spelling {
        "--retired" => Err(InputError::new("This filter has retired. Use --eq.", vec![]).into()),
        "--renamed" => Ok(Some(OptionClaim::flag().remap(["--other"]))),
        _ => Ok(Some(OptionClaim::flag())),
    });
    let app = Application::new("app").plugins([hook]).action(report);
    assert_eq!(
        run(&app, &["--retired"]).await,
        usage("app: This filter has retired. Use --eq.")
    );
    assert_eq!(
        run(&app, &["--flag=bad"]).await,
        usage("app: Boolean option \"--flag\" does not accept a value. Supply the flag alone.")
    );
    assert_eq!(run(&app, &["--renamed"]).await, unknown("--other"));
}

#[cfg(unix)]
#[tokio::test]
async fn native_values_survive_until_the_declared_text_option_rejects_invalid_utf8() {
    use std::os::unix::ffi::OsStringExt;
    for argv in [
        vec![
            "find".into(),
            OsString::from_vec(b"--type=bad\xff".to_vec()),
        ],
        vec![
            "find".into(),
            "--type".into(),
            OsString::from_vec(b"bad\xff".to_vec()),
        ],
    ] {
        assert_eq!(
            run_with(&search(), MockFields::new().argv(argv)).await,
            usage("app: Option \"--eq\" at 0: Supply valid UTF-8 text.")
        );
    }
}
