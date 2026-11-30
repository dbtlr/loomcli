//! Named completion cases from completion.test.ts at v0.20.0.

#![cfg(feature = "completion")]
#![allow(clippy::unwrap_used)]

mod completion_support;

use std::sync::{Arc, Mutex};

use completion_support::{Ran, framed, nothing, shaped};
use loomcli_core::{
    Application, Arg, Command, Error, GroupApplication, LogEvent, LogLevel, Opt, Plugin, RunOptions,
};
use loomcli_plugins::completion::extension::{
    COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint, CompletionInputHint,
};
use loomcli_plugins::completion::{CompleterContext, Completion, CompletionValue, completion};
use loomcli_testing::{MockFields, mock_process};
use tokio_util::sync::CancellationToken;

fn task_input(name: &str) -> CompletionInputHint {
    CompletionInputHint::Values(name.to_owned())
}

fn task_argument(name: &str) -> CompletionArgumentHint {
    CompletionArgumentHint::Values(name.to_owned())
}

fn task_app(settings: Completion, observer: Plugin) -> GroupApplication {
    let task = Command::new("task")
        .option(
            "project",
            Opt::string()
                .short('p')
                .extend([COMPLETION_INPUT.value(task_input("project"))]),
        )
        .option(
            "id",
            Opt::string()
                .short('i')
                .multiple()
                .extend([COMPLETION_INPUT.value(task_input("task"))]),
        )
        .option(
            "mode",
            Opt::string()
                .validate(shaped(["fast", "slow"]))
                .extend([COMPLETION_INPUT.value(task_input("task"))]),
        )
        .argument(
            "ref",
            Arg::string().extend([COMPLETION_ARGUMENT.value(task_argument("task"))]),
        )
        .action(nothing);
    Application::new("kit")
        .plugins((settings, observer))
        .global_option(
            "glob",
            Opt::string().extend([COMPLETION_INPUT.value(task_input("task"))]),
        )
        .command(task)
}

fn shared_app(settings: Completion, observer: Plugin) -> GroupApplication {
    Application::new("kit")
        .plugins((settings, observer))
        .command(
            Command::new("table")
                .argument(
                    "ref",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(task_argument("task"))]),
                )
                .command(
                    Command::new("show")
                        .description("Show a table.")
                        .action(nothing),
                )
                .action(nothing),
        )
}

fn projects() -> Completion {
    completion().completer("project", |_| async { Ok([] as [&str; 0]) })
}

async fn tasks(_: CompleterContext) -> Result<[CompletionValue; 3], Error> {
    Ok([
        CompletionValue::new("a-1").description("First task."),
        CompletionValue::new("a-2").description("Second task."),
        "b-1".into(),
    ])
}

fn warnings() -> (Plugin, Arc<Mutex<Vec<LogEvent>>>) {
    let warnings = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&warnings);
    let plugin = Plugin::new("fixture/observer").on_log(move |event, _| {
        if event.level == LogLevel::Warn {
            log.lock().unwrap().push(event.clone());
        }
    });
    (plugin, warnings)
}

async fn ask(app: &GroupApplication, words: &[&str], signal: Option<CancellationToken>) -> Ran {
    let argv = ["completion", "__complete", "--"]
        .into_iter()
        .chain(words.iter().copied());
    let mock = mock_process(MockFields::new().argv(argv));
    let options = RunOptions::new().process(mock.clone());
    let options = match signal {
        Some(signal) => options.signal(signal),
        None => options,
    };
    let status = app.run(options).await.get();
    Ran {
        status,
        stdout: mock.stdout_text(),
        stderr: mock.stderr_text(),
    }
}

async fn offers(app: &GroupApplication, words: &[&str], lines: &[&str], directive: u8) {
    assert_eq!(
        ask(app, words, None).await,
        Ran {
            status: 0,
            stdout: framed(lines, directive),
            stderr: String::new()
        },
        "{words:?}",
    );
}

#[tokio::test]
async fn offers_named_values_on_an_option_and_an_argument() {
    let (observer, _) = warnings();
    let app = task_app(projects().completer("task", tasks), observer);
    let bare = ["a-1\tFirst task.", "a-2\tSecond task.", "b-1"];
    for (words, lines) in [
        (&["task", "--id", ""][..], &bare[..]),
        (
            &["task", "--id="],
            &[
                "--id=a-1\tFirst task.",
                "--id=a-2\tSecond task.",
                "--id=b-1",
            ],
        ),
        (
            &["task", "-ia"],
            &["-ia-1\tFirst task.", "-ia-2\tSecond task."],
        ),
        (&["task", ""], &bare),
    ] {
        offers(&app, words, lines, 4).await;
    }
}

#[tokio::test]
async fn gives_the_completer_the_prefix_without_its_lead_and_filters_by_it() {
    let (observer, _) = warnings();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = Arc::clone(&seen);
    let app = task_app(
        projects().completer("task", move |ctx| {
            recorded.lock().unwrap().push(ctx.word.clone());
            tasks(ctx)
        }),
        observer,
    );
    offers(
        &app,
        &["task", "--id=a-"],
        &["--id=a-1\tFirst task.", "--id=a-2\tSecond task."],
        4,
    )
    .await;
    assert_eq!(*seen.lock().unwrap(), ["a-"]);
    offers(&app, &["task", "--id", "b"], &["b-1"], 4).await;
    offers(&app, &["task", "--id", "zzz"], &[], 4).await;
}

#[tokio::test]
async fn omits_ambiguous_and_empty_values_and_deduplicates_in_order() {
    let (observer, _) = warnings();
    let app = task_app(
        projects().completer("task", |_| async {
            Ok([
                "plain".into(),
                "plain".into(),
                "".into(),
                "~root".into(),
                "a\nb".into(),
                "_activeHelp_ x".into(),
                CompletionValue::new("$(touch sentinel)").description("Line\nbreak."),
            ])
        }),
        observer,
    );
    offers(
        &app,
        &["task", ""],
        &["plain", "$(touch sentinel)\tLine break."],
        4,
    )
    .await;
    for (words, lead) in [
        (&["task", "--id="][..], "--id="),
        (&["--glob="][..], "--glob="),
    ] {
        let lines = [
            "plain",
            "~root",
            "_activeHelp_ x",
            "$(touch sentinel)\tLine break.",
        ]
        .map(|word| format!("{lead}{word}"));
        offers(&app, words, &lines.each_ref().map(String::as_str), 4).await;
    }
}

#[tokio::test]
async fn gives_the_completer_the_earlier_raw_words_of_each_input() {
    let (observer, _) = warnings();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = Arc::clone(&seen);
    let app = task_app(
        projects().completer("task", move |ctx| {
            recorded.lock().unwrap().push(ctx.typed.clone());
            async move {
                Ok(ctx.typed.options.get("project").map_or_else(
                    || vec!["none-1".to_owned()],
                    |projects| {
                        projects
                            .iter()
                            .map(|project| format!("{project}-1"))
                            .collect()
                    },
                ))
            }
        }),
        observer,
    );
    offers(
        &app,
        &["task", "-p", "alpha", "--id", "x", "--id", ""],
        &["alpha-1"],
        4,
    )
    .await;
    {
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].options["id"], ["x"]);
        assert_eq!(seen[0].options["project"], ["alpha"]);
    }
    offers(&app, &["task", ""], &["none-1"], 4).await;
}

#[tokio::test]
async fn awaits_a_completer_that_returns_a_set_and_uses_the_latest_registration() {
    let (observer, _) = warnings();
    let app = task_app(
        projects()
            .completer("task", tasks)
            .completer("task", |_| async {
                tokio::task::yield_now().await;
                Ok(std::collections::BTreeSet::from(["x-1", "x-2"]))
            }),
        observer,
    );
    offers(&app, &["task", "x"], &["x-1", "x-2"], 4).await;
}

fn failure() -> Error {
    std::io::Error::other("boom").into()
}

fn failing(pending: bool) -> Completion {
    if pending {
        completion().completer("task", |_| async {
            tokio::task::yield_now().await;
            Err::<[&str; 0], _>(failure())
        })
    } else {
        completion().completer("task", |_| {
            std::future::ready(Err::<[&str; 0], _>(failure()))
        })
    }
}

fn assert_warning(events: &Mutex<Vec<LogEvent>>) {
    let mut events = events.lock().unwrap();
    assert_eq!(events.len(), 1);
    let event = events.pop().unwrap();
    assert_eq!(
        event.message,
        "A completer failed, so completion offered no values."
    );
    assert_eq!(event.fields["completer"], "task");
    assert_eq!(event.fields["error"]["message"], "boom");
}

#[tokio::test]
async fn a_failed_completer_reports_directive_one_and_one_warning() {
    for pending in [false, true] {
        let (observer, events) = warnings();
        let app = task_app(
            failing(pending).completer("project", |_| async { Ok([] as [&str; 0]) }),
            observer,
        );
        offers(&app, &["task", "--id", ""], &[], 1).await;
        assert_warning(&events);
    }
}

#[tokio::test]
async fn a_failed_completer_keeps_matching_child_commands() {
    for pending in [false, true] {
        let (observer, events) = warnings();
        let app = shared_app(failing(pending), observer);
        offers(&app, &["table", "sh"], &["show\tShow a table."], 4).await;
        assert_warning(&events);
        offers(&app, &["table", "zz"], &[], 1).await;
        assert_warning(&events);
    }
}

#[tokio::test]
async fn cancellation_drops_a_pending_completer_without_a_warning() {
    let (observer, events) = warnings();
    let signal = CancellationToken::new();
    let cancel = signal.clone();
    let app = task_app(
        projects().completer("task", move |_| {
            cancel.cancel();
            std::future::pending::<Result<[&str; 0], Error>>()
        }),
        observer,
    );
    let ran = ask(&app, &["task", "--id", ""], Some(signal)).await;
    assert_eq!(
        ran,
        Ran {
            status: 130,
            stdout: framed(&[], 1),
            stderr: String::new()
        }
    );
    assert!(events.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_closed_set_wins_and_inspection_does_not_call_the_completer() {
    let (observer, _) = warnings();
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted = Arc::clone(&calls);
    let app = task_app(
        projects().completer("task", move |ctx| {
            counted.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            tasks(ctx)
        }),
        observer,
    );
    assert!(app.inspect().is_ok());
    offers(&app, &["task", "--mode", ""], &["fast", "slow"], 4).await;
    assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 0);
}

#[test]
fn names_are_checked_at_build_in_graph_order_and_escape_control_characters() {
    let (observer, _) = warnings();
    let faults = shared_app(completion(), observer).check();
    assert_eq!(faults.len(), 1);
    assert_eq!(
        faults[0].rule().unwrap().identity(),
        "@loomcli/plugins/completion/unknown-completer"
    );
    assert_eq!(
        faults[0].sentence(),
        "Argument \"ref\" of Command \"table\" names completer \"task\", which the completion plugin does not register."
    );
    assert_eq!(
        faults[0].correction(),
        [
            "Register a completer named \"task\" with completion().completer, or name one it registers."
        ]
    );

    let (observer, _) = warnings();
    let faults = task_app(completion(), observer).check();
    assert_eq!(faults.len(), 1);
    assert_eq!(
        faults[0].sentence(),
        "Global option \"glob\" names completer \"task\", which the completion plugin does not register."
    );

    let faults = Application::new("kit")
        .plugins((completion(),))
        .global_option(
            "glob",
            Opt::string().extend([COMPLETION_INPUT.value(task_input("a\u{1b}b"))]),
        )
        .action(nothing)
        .check();
    assert_eq!(
        faults[0].sentence(),
        r#"Global option "glob" names completer "a\u001bb", which the completion plugin does not register."#
    );
    assert_eq!(
        faults[0].correction(),
        [
            r#"Register a completer named "a\u001bb" with completion().completer, or name one it registers."#
        ]
    );

    let faults = Application::new("kit")
        .plugins((completion(),))
        .command(
            Command::new("task")
                .option(
                    "id",
                    Opt::string()
                        .validate(shaped(["fast", "slow"]))
                        .extend([COMPLETION_INPUT.value(task_input("task"))]),
                )
                .argument(
                    "ref",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(task_argument("toString"))]),
                )
                .action(nothing),
        )
        .check();
    assert_eq!(faults.len(), 1);
    assert_eq!(
        faults[0].sentence(),
        "Option \"id\" of Command \"task\" names completer \"task\", which the completion plugin does not register."
    );

    let faults = Application::new("kit")
        .plugins((completion(),))
        .command(
            Command::new("task")
                .argument(
                    "ref",
                    Arg::string().extend([COMPLETION_ARGUMENT.value(task_argument("toString"))]),
                )
                .action(nothing),
        )
        .check();
    assert_eq!(
        faults[0].rule().unwrap().identity(),
        "@loomcli/plugins/completion/unknown-completer"
    );
    let (observer, _) = warnings();
    assert!(
        task_app(projects().completer("task", tasks), observer)
            .check()
            .is_empty()
    );
}

#[test]
fn an_empty_completer_name_is_an_invalid_extension_value() {
    for declaration in [
        || {
            let _ = Command::new("task").option(
                "id",
                Opt::string().extend([COMPLETION_INPUT.value(task_input(""))]),
            );
        },
        || {
            let _ = Command::new("task").argument(
                "ref",
                Arg::string().extend([COMPLETION_ARGUMENT.value(task_argument(""))]),
            );
        },
    ] {
        let fault = std::panic::catch_unwind(declaration).unwrap_err();
        let message = fault.downcast_ref::<String>().unwrap();
        assert!(
            message.contains("@loomcli/core/invalid-extension-value"),
            "{message}"
        );
    }
}
