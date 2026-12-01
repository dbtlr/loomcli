//! Localization through the same run, invocation, and authoring APIs an application uses.

#![allow(clippy::unwrap_used)]

mod support;

use std::io;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use loomcli_core::{
    Application, Arg, BoxFuture, Build, Command, Context, Env, Error, FailureFacts, FailureView,
    FatalError, InputError, InputSubject, InvocationOutcome, InvocationValues, InvokeOptions,
    Issue, LogFields, LoomError, MessageText, NoInputs, Opt, OptionFix, Outcome, OutputStream,
    PathSegment, Phrasebook, Plugin, Provider, ProviderContext, ReleaseFacts, RowSource, RowView,
    RowViews, RowsResult, RunOptions, State, UsageError, ValidationContext, Validator,
    escape_control_characters, failure, message_registry, override_view, resolve_locale,
};
use loomcli_testing::{MockFields, ViewValues, mock_process, view_context};
use support::streams::Swapped;

/// A shared counter that the test observes without constructing English text.
pub type Counter = Arc<AtomicUsize>;

mod notes {
    use super::Counter;
    use super::Ordering;

    #[loomcli_core::messages(module = "notes")]
    mod sentences {
        pub(crate) const CHECK_LATER: &str = "Check again later.";
        pub(crate) const EMPTY_TITLE: &str = "The title is empty.";
        pub(crate) const READ_TEMPLATE: &str = "Read {file} in {ms} ms.";
        pub(crate) const TYPE: &str = "Type";
        pub(crate) const GEN: &str = "Generation";

        pub(crate) fn saved(name: &str) -> String {
            format!(
                "Saved \"{}\".",
                loomcli_core::escape_control_characters(name)
            )
        }

        pub(crate) fn saved_in(name: &str, folder: &str) -> String {
            format!(
                "Saved \"{}\" in {}.",
                loomcli_core::escape_control_characters(name),
                loomcli_core::escape_control_characters(folder)
            )
        }

        pub(crate) fn counted(calls: &Counter, name: &str) -> String {
            calls.fetch_add(1, Ordering::SeqCst);
            saved(name)
        }
    }
}

message_registry!("localization-test", { notes => notes });

struct German;
impl phrasebooks::Notes for German {
    fn check_later(&self) -> Option<String> {
        Some("Später erneut prüfen.".to_owned())
    }

    fn empty_title(&self) -> Option<String> {
        Some("Der Titel ist leer.".to_owned())
    }

    fn read_template(&self) -> Option<String> {
        Some("{file} in {ms} ms gelesen.".to_owned())
    }

    fn r#type(&self) -> Option<String> {
        Some("Art".to_owned())
    }

    fn r#gen(&self) -> Option<String> {
        Some("Erzeugung".to_owned())
    }

    fn saved(&self, name: &str) -> Option<String> {
        Some(format!("{} gespeichert.", shown(name)))
    }
}

impl phrasebooks::Notes for Hebrew {
    fn check_later(&self) -> Option<String> {
        Some("בדקו שוב מאוחר יותר.".to_owned())
    }
}

struct Hebrew;

struct Correction;
impl phrasebooks::Notes for Correction {
    fn check_later(&self) -> Option<String> {
        Some("Bitte später prüfen.".to_owned())
    }
}

#[test]
fn posix_locale_resolution() {
    for (vars, expected) in [
        (&[][..], "en"),
        (&[("LANG", "de_AT.UTF-8")][..], "de-AT"),
        (
            &[("LANG", "de_DE"), ("LC_MESSAGES", "fr_FR.UTF-8")][..],
            "fr-FR",
        ),
        (
            &[
                ("LANG", "de_DE"),
                ("LC_ALL", "pt_BR"),
                ("LC_MESSAGES", "fr_FR"),
            ][..],
            "pt-BR",
        ),
        (&[("LANG", "de_DE"), ("LC_ALL", "")][..], "de-DE"),
        (&[("LANG", "C")][..], "en"),
        (&[("LANG", "C.UTF-8")][..], "en"),
        (&[("LANG", "POSIX")][..], "en"),
        (&[("LANG", "sr_RS@latin")][..], "sr-Latn-RS"),
        (&[("LANG", "uz_UZ.UTF-8@cyrillic")][..], "uz-Cyrl-UZ"),
        (&[("LANG", "ca_ES@valencia")][..], "ca-ES-valencia"),
        (&[("LANG", "de_DE@euro")][..], "de-DE"),
        (&[("LANG", "de_DE@constructor")][..], "de-DE"),
        (&[("LANG", "iw_IL")][..], "he-IL"),
        (&[("LANG", "not a locale!")][..], "en"),
        (&[("LANGUAGE", "de")][..], "en"),
    ] {
        let env: Env = vars
            .iter()
            .map(|&(key, value)| (key.into(), value.into()))
            .collect();
        assert_eq!(resolve_locale(&env), expected, "{env:?}");
    }
}

#[tokio::test]
async fn a_phrasebook_overrides_constants_named_after_rust_keywords() {
    let plugin = Plugin::new("languages")
        .phrasebooks("de", Phrasebook::new().module(phrasebooks::notes(German)));
    let app = Application::new("notes")
        .plugins([plugin])
        .action(|cx: Context| async move {
            cx.out.print(notes::TYPE).await?;
            cx.out.print(notes::GEN).await
        });
    let mock = mock_process(MockFields::new().env("LANG", "de"));
    assert_eq!(
        app.run(RunOptions::new().process(mock.clone())).await.get(),
        0
    );
    assert_eq!(mock.stdout_text(), "Art\nErzeugung\n");
}

#[tokio::test]
async fn first_phrasebook_that_holds_each_sentence_wins() {
    let first = Plugin::new("first").phrasebooks(
        "de",
        (
            Phrasebook::new().module(phrasebooks::notes(Correction)),
            Phrasebook::new().module(phrasebooks::notes(German)),
        ),
    );
    let second = Plugin::new("second")
        .phrasebooks("de", Phrasebook::new().module(phrasebooks::notes(German)));
    let app = Application::new("notes")
        .plugins([first, second])
        .action(|cx: Context| async move {
            cx.out.print(notes::CHECK_LATER).await?;
            cx.out.print(&notes::EMPTY_TITLE).await
        });
    let mock = mock_process(MockFields::new().env("LANG", "de_AT.UTF-8"));
    let code = app.run(RunOptions::new().process(mock.clone())).await;
    assert_eq!(code.get(), 0);
    assert_eq!(
        mock.stdout_text(),
        "Bitte später prüfen.\nDer Titel ist leer.\n"
    );
    assert_eq!(mock.stderr_text(), "");
}

#[test]
fn english_is_lazy_and_shared_by_clones() {
    let calls = Arc::new(AtomicUsize::new(0));
    let phrase = notes::counted(&calls, "x");
    let cloned = phrase.clone();
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    assert_eq!(cloned.text(), "Saved \"x\".");
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert_eq!(phrase.text(), "Saved \"x\".");
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn log_without_hooks_or_verbosity_does_not_evaluate_a_phrase() {
    let calls = Arc::new(AtomicUsize::new(0));
    let app = Application::new("notes").action({
        let calls = calls.clone();
        move |cx: Context| {
            let phrase = notes::counted(&calls, "x");
            async move {
                cx.log
                    .debug(phrase, LogFields::new().phrase("note", notes::CHECK_LATER));
                Ok(())
            }
        }
    });
    let mock = mock_process(MockFields::new().env("LANG", "de"));
    assert_eq!(
        app.run(RunOptions::new().process(mock.clone())).await.get(),
        0
    );
    assert_eq!(calls.load(Ordering::SeqCst), 0);
    assert_eq!(mock.stdout_text(), "");
    assert_eq!(mock.stderr_text(), "");
}

#[test]
fn failure_lines_preserve_phrases_for_replacement() {
    let failure = loomcli_core::InputError::new(
        MessageText::lines([notes::saved("list").into(), "as written".into()]),
        vec![],
    );
    let facts = failure;
    assert_eq!(facts.message(), "Saved \"list\".\nas written");
    let phrase = facts.lines().unwrap()[0].phrase().unwrap();
    assert_eq!(
        phrase.replace_value("list", "todo").unwrap().text(),
        "Saved \"todo\"."
    );
    assert!(phrase.replace_value("missing", "todo").is_none());
}

#[test]
fn captured_cldr_aliases_match_node_intl() {
    let mut differences = Vec::new();
    for line in include_str!("fixtures/intl-locales.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
    {
        let (tag, expected) = line.split_once('\t').unwrap();
        let env = Env::from([("LANG".into(), tag.into())]);
        let actual = resolve_locale(&env);
        if actual != expected {
            differences.push(format!("{tag}: {actual} (expected {expected})"));
        }
    }
    assert!(differences.is_empty(), "{}", differences.join("\n"));
}

fn shown(value: &str) -> String {
    format!("„{}“", escape_control_characters(value))
}

impl loomcli_core::phrasebooks::Failures for German {
    fn generic_defect(&self) -> Option<String> {
        Some("Etwas ist schiefgelaufen.".to_owned())
    }

    fn unknown_option(&self, spelling: &str) -> Option<String> {
        Some(format!("Unbekannte Option {}.", shown(spelling)))
    }

    fn unknown_option_before_arguments(&self, spelling: &str) -> Option<String> {
        Some(format!(
            "Unbekannte Option {}. Übergib sie nach \"--\" als Argument.",
            shown(spelling)
        ))
    }

    fn working_directory_unreadable(&self) -> Option<String> {
        Some("Das Arbeitsverzeichnis ist nicht lesbar.".to_owned())
    }
}

impl loomcli_core::phrasebooks::Inputs for German {
    fn required_option(&self, subject: &InputSubject, _: bool, _: &OptionFix) -> Option<String> {
        Some(format!("Option {} fehlt.", shown(&subject.spelling)))
    }

    fn silent_rejection(&self) -> Option<String> {
        Some("Der Wert wurde abgelehnt.".to_owned())
    }

    fn unreadable_file(&self) -> Option<String> {
        Some("Keine lesbare Datei.".to_owned())
    }
}

impl loomcli_core::phrasebooks::Invocation for German {
    fn invalid_time_zone(&self) -> Option<String> {
        Some("Keine bekannte Zeitzone.".to_owned())
    }
}

impl loomcli_core::phrasebooks::Output for German {
    fn incomplete_output(&self, _: &[String], yielded: usize, written: usize) -> Option<String> {
        Some(format!(
            "Ausgabe unvollständig: {yielded} Zeilen, {written} geschrieben."
        ))
    }
}

impl loomcli_core::phrasebooks::Plugins for German {
    fn provider_close_failed(&self) -> Option<String> {
        Some("Das Schließen eines Providers ist fehlgeschlagen.".to_owned())
    }
}

fn german() -> Plugin {
    use loomcli_core::phrasebooks::{failures, inputs, invocation, output, plugins};
    let core = Phrasebook::new()
        .module(failures(German))
        .module(inputs(German))
        .module(invocation(German))
        .module(output(German))
        .module(plugins(German));
    Plugin::new("localization").phrasebooks(
        "de",
        (core, Phrasebook::new().module(phrasebooks::notes(German))),
    )
}

async fn noop(_: Context) -> Outcome {
    Ok(())
}

async fn ran<R, S: State>(
    app: &Application<NoInputs, R, S>,
    fields: MockFields,
) -> (u8, String, String) {
    let process = mock_process(fields);
    let code = app.run(RunOptions::new().process(process.clone())).await;
    (code.get(), process.stdout_text(), process.stderr_text())
}

fn fields(argv: &[&str], lang: &str) -> MockFields {
    MockFields::new()
        .argv(argv.iter().copied())
        .env("LANG", lang)
}

fn failed(status: u8, stderr: &str) -> (u8, String, String) {
    (status, String::new(), stderr.to_owned())
}

#[tokio::test]
async fn a_run_normalizes_the_handle_locale_or_its_environment() {
    let app = Application::new("probe")
        .action(|ctx: Context| async move { ctx.out.print(&ctx.host.locale).await });
    for (fields, locale) in [
        (MockFields::new(), "en"),
        (fields(&[], "de_DE.UTF-8"), "de-DE"),
        (MockFields::new().locale("de_DE"), "de-DE"),
        (MockFields::new().locale("de-DE"), "de-DE"),
        (fields(&[], "fr_FR").locale(""), "fr-FR"),
        (fields(&[], "fr_FR").locale("de_DE"), "de-DE"),
    ] {
        assert_eq!(
            ran(&app, fields).await,
            (0, format!("{locale}\n"), String::new())
        );
    }
}

#[tokio::test]
async fn environment_preparation_does_not_change_the_locale_for_the_run_or_its_nested_call() {
    let adds = Plugin::new("lang-adder").on_environment(|_| async {
        Ok(Env::from([("LANG".to_owned(), "de_DE.UTF-8".to_owned())]))
    });
    let app = Application::new("probe")
        .plugins([adds])
        .command(
            Command::new("inner")
                .action(|ctx: Context| async move { ctx.out.print(&ctx.host.locale).await }),
        )
        .action(|ctx: Context| async move {
            ctx.out.print(&ctx.host.locale).await?;
            ctx.out.print(&ctx.host.env["LANG"]).await?;
            let inner = ctx
                .invoke(&["inner"], InvocationValues::new(), InvokeOptions::new())
                .await;
            let InvocationOutcome::Completed { output, .. } = inner else {
                panic!("inner call completed");
            };
            ctx.out.print(output).await
        });
    assert_eq!(
        ran(&app, MockFields::new()).await,
        (0, "en\nde_DE.UTF-8\nen\n".into(), String::new())
    );
}

const UNKNOWN_ENGLISH: &str = "notes: Unknown option \"--bogus\". Supply a declared option; prefix a hyphenated path with \"./\".\n";

#[tokio::test]
async fn a_failure_translates_the_raw_escaped_value_and_falls_back_by_language_and_sentence() {
    let app = Application::new("notes")
        .plugins([german()])
        .option("name", Opt::string())
        .action(noop);
    let token = "--bo\u{0007}gus";
    assert_eq!(
        ran(&app, fields(&[token], "de_DE.UTF-8")).await,
        failed(2, &format!("notes: Unbekannte Option {}.\n", shown(token)))
    );
    assert_eq!(
        ran(&app, fields(&["--bogus"], "de_AT.UTF-8")).await,
        failed(2, "notes: Unbekannte Option „--bogus“.\n")
    );
    assert_eq!(
        ran(&app, fields(&["--bogus"], "fr_FR.UTF-8")).await,
        failed(2, UNKNOWN_ENGLISH)
    );
    assert_eq!(
        ran(&app, fields(&["--name", "a", "--name", "b"], "de")).await,
        failed(
            2,
            "notes: Option \"--name\" can be supplied only once. Remove the repeated option.\n"
        )
    );
}

#[tokio::test]
async fn a_routing_error_that_core_restates_keeps_its_new_phrase() {
    let app = Application::new("notes")
        .plugins([german()])
        .argument("file", Arg::string())
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["--bogus"], "de")).await,
        failed(
            2,
            "notes: Unbekannte Option „--bogus“. Übergib sie nach \"--\" als Argument.\n"
        )
    );
}

#[tokio::test]
async fn the_incomplete_result_line_uses_the_view_localizer() {
    let app = Application::new("notes")
        .plugins([german()])
        .rows(RowViews::new().view(
            "list",
            RowView::new(|row: &String, _, _| format!("{row}\n")),
        ))
        .action(|ctx: Context<NoInputs, RowsResult<String>>| async move {
            ctx.out
                .results(RowSource::try_iter([
                    Ok("one".to_owned()),
                    Err(InputError::new("The source failed.", vec![]).into()),
                ]))
                .await
        });
    assert_eq!(
        ran(&app, fields(&[], "de")).await,
        (
            2,
            "one\n".into(),
            "Ausgabe unvollständig: 1 Zeilen, 1 geschrieben.\nnotes: The source failed.\n".into()
        )
    );
}

#[tokio::test]
async fn the_incomplete_result_line_stays_localized_after_stderr_recovers() {
    struct RecoveringStderr {
        refuse_first: AtomicBool,
        bytes: Mutex<Vec<u8>>,
    }

    impl OutputStream for RecoveringStderr {
        fn write<'a>(&'a self, bytes: &'a [u8]) -> BoxFuture<'a, io::Result<()>> {
            Box::pin(async move {
                if self.refuse_first.swap(false, Ordering::SeqCst) {
                    return Err(io::ErrorKind::WouldBlock.into());
                }
                self.bytes.lock().unwrap().extend_from_slice(bytes);
                Ok(())
            })
        }
    }

    let mock = mock_process(fields(&[], "de").release(ReleaseFacts::new(Build::Distributed)));
    let stderr = Arc::new(RecoveringStderr {
        refuse_first: AtomicBool::new(true),
        bytes: Mutex::new(Vec::new()),
    });
    let mut process = Swapped::new(Arc::clone(&mock));
    process.stderr = Some(Arc::clone(&stderr) as _);
    let app = Application::new("notes")
        .plugins([german()])
        .rows(RowViews::new().view(
            "list",
            RowView::new(|row: &String, _, _| format!("{row}\n")),
        ))
        .action(|ctx: Context<NoInputs, RowsResult<String>>| async move {
            let _ = ctx.out.warn("The destination refuses this warning.").await;
            ctx.out
                .results(RowSource::try_iter([
                    Ok("one".to_owned()),
                    Err(InputError::new("The source failed.", vec![]).into()),
                ]))
                .await
        });
    let code = app.run(RunOptions::new().process(Arc::new(process))).await;
    assert_eq!(code.get(), 1);
    assert_eq!(mock.stdout_text(), "one\n");
    assert_eq!(
        stderr.bytes.lock().unwrap().as_slice(),
        "Ausgabe unvollständig: 1 Zeilen, 1 geschrieben.\nnotes: Something went wrong.\n"
            .as_bytes()
    );
}

#[tokio::test]
async fn a_failed_failure_hook_keeps_the_incomplete_result_line_localized() {
    let broken = Plugin::new("broken")
        .on_failure(|_, _| Err::<String, _>(Error::from_foreign("Cannot suggest.".into())));
    let app = Application::new("notes")
        .plugins([german(), broken])
        .rows(RowViews::new().view(
            "list",
            RowView::new(|row: &String, _, _| format!("{row}\n")),
        ))
        .action(|ctx: Context<NoInputs, RowsResult<String>>| async move {
            ctx.out
                .results(RowSource::try_iter([
                    Ok("one".to_owned()),
                    Err(InputError::new("The source failed.", vec![]).into()),
                ]))
                .await
        });
    assert_eq!(
        ran(
            &app,
            fields(&[], "de").release(ReleaseFacts::new(Build::Distributed)),
        )
        .await,
        (
            1,
            "one\n".into(),
            "Ausgabe unvollständig: 1 Zeilen, 1 geschrieben.\nnotes: The source failed.\nnotes: Something went wrong.\n".into()
        )
    );
}

struct Reject(Vec<Issue>);

impl Validator for Reject {
    type Output = String;

    fn validate(&self, _: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        Err(self.0.clone())
    }
}

#[tokio::test]
async fn validation_renders_a_nested_issue_in_an_english_frame() {
    let app = Application::new("notes")
        .plugins([german()])
        .option("size", Opt::string().validate(Reject(vec![])))
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["--size", "x"], "de")).await,
        failed(2, "notes: Option \"--size\": Der Wert wurde abgelehnt.\n")
    );
}

#[tokio::test]
async fn core_keeps_an_issues_phrase_through_scalar_and_list_validation() {
    for (issue, multiple, expected) in [
        (
            Issue::new(notes::EMPTY_TITLE),
            false,
            "notes: Option \"--title\": Der Titel ist leer.\n",
        ),
        (
            Issue::new(notes::EMPTY_TITLE).at(PathSegment::Key("x".into())),
            false,
            "notes: Option \"--title\" at x: Der Titel ist leer.\n",
        ),
        (
            Issue::new(notes::EMPTY_TITLE),
            true,
            "notes: Option \"--title\" at 0: Der Titel ist leer.\nnotes: Option \"--title\" at 1: Der Titel ist leer.\n",
        ),
    ] {
        let option = Opt::string().validate(Reject(vec![issue]));
        let app = Application::new("notes").plugins([german()]);
        let result = if multiple {
            ran(
                &app.option("title", option.multiple()).action(noop),
                fields(&["--title", "a", "--title", "b"], "de"),
            )
            .await
        } else {
            ran(
                &app.option("title", option).action(noop),
                fields(&["--title", "a"], "de"),
            )
            .await
        };
        assert_eq!(result, failed(2, expected));
    }
}

#[tokio::test]
async fn a_collected_content_input_localizes_its_issue() {
    let app = Application::new("notes")
        .plugins([german()])
        .option("file", Opt::content().multiple())
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["--file", "a\0b"], "de")).await,
        failed(2, "notes: Option \"--file\" at 0: Keine lesbare Datei.\n")
    );
}

#[tokio::test]
async fn a_reworded_issue_uses_its_public_message() {
    let app = Application::new("notes")
        .plugins([german()])
        .action(|ctx: Context| async move {
            let mut issue = Issue::new(notes::EMPTY_TITLE);
            issue.message = "Reworded.".to_owned();
            let text = issue
                .phrase()
                .map_or_else(|| issue.message.as_str().into(), MessageText::from);
            ctx.out.print(text).await
        });
    assert_eq!(
        ran(&app, fields(&[], "de")).await,
        (0, "Reworded.\n".into(), String::new())
    );
}

#[test]
fn an_issue_compares_by_its_declared_fields_and_ignores_a_stale_phrase() {
    let with_phrase = Issue::new(notes::EMPTY_TITLE).at(PathSegment::Key("title".into()));
    let plain = Issue::new("The title is empty.").at(PathSegment::Key("title".into()));
    assert_eq!(with_phrase, plain);
    assert_eq!(
        with_phrase.clone().phrase().unwrap().text(),
        "The title is empty."
    );
    assert!(plain.phrase().is_none());
    let mut reworded = with_phrase;
    reworded.message = "Reworded.".to_owned();
    assert!(reworded.phrase().is_none());
}

#[tokio::test]
async fn invoke_captures_localized_messages_beside_the_same_english_form() {
    let app = Application::new("notes")
        .plugins([german()])
        .option("title", Opt::string().required())
        .action(noop);
    let mut forms = Vec::new();
    for (lang, expected) in [
        (
            "en",
            "notes: Option \"title\" is required. Supply a value.\n",
        ),
        ("de", "notes: Option „title“ fehlt.\n"),
    ] {
        let outcome = app
            .invoke(
                &[],
                InvocationValues::new(),
                InvokeOptions::new(),
                Some(mock_process(fields(&[], lang))),
            )
            .await;
        let InvocationOutcome::Failed {
            form,
            failure,
            messages,
            exit_code,
            ..
        } = outcome
        else {
            panic!("the required option was omitted");
        };
        assert_eq!(messages, expected);
        assert_eq!(exit_code.get(), 2);
        assert_eq!(
            failure.failure().unwrap().message(),
            "Option \"title\" is required. Supply a value."
        );
        assert_eq!(form.code, "invalid-input");
        forms.push(form);
    }
    assert_eq!(forms[0], forms[1]);
}

#[tokio::test]
async fn a_failure_view_reads_the_localized_sentence_beside_the_english_failure() {
    let app = Application::new("notes")
        .plugins([german()])
        .overrides([override_view(
            failure::<UsageError>(),
            FailureView::new(|failure: &UsageError, ctx| {
                format!("{} | {}\n", ctx.message, failure.message())
            }),
        )])
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["--bogus"], "de")).await,
        failed(
            2,
            "Unbekannte Option „--bogus“. | Unknown option \"--bogus\". Supply a declared option; prefix a hyphenated path with \"./\".\n"
        )
    );
}

async fn defect(_: Context) -> Outcome {
    Err(Error::from_foreign("The action broke.".into()))
}

#[tokio::test]
async fn a_failure_view_receives_the_generic_phrase_for_a_distributed_defect() {
    let app = Application::new("notes")
        .plugins([german()])
        .overrides([override_view(
            failure::<LoomError>(),
            FailureView::new(|_: &LoomError, ctx| {
                format!("{}: {}\n", ctx.application, ctx.message)
            }),
        )])
        .action(defect);
    assert_eq!(
        ran(
            &app,
            fields(&[], "en").release(ReleaseFacts::new(Build::Distributed))
        )
        .await,
        failed(1, "notes: Something went wrong.\n")
    );
    assert_eq!(
        ran(
            &app,
            fields(&[], "de").release(ReleaseFacts::new(Build::Distributed))
        )
        .await,
        failed(1, "notes: Etwas ist schiefgelaufen.\n")
    );
    let (status, stdout, stderr) = ran(
        &app,
        fields(&[], "de").release(ReleaseFacts::new(Build::Development)),
    )
    .await;
    assert_eq!((status, stdout), (1, String::new()));
    assert!(stderr.contains("The action broke."));
    assert!(!stderr.contains("Etwas ist schiefgelaufen."));
    assert!(!stderr.starts_with("notes: The action broke."));
}

#[tokio::test]
async fn a_host_capture_failure_uses_the_captured_locale() {
    let app = Application::new("notes").plugins([german()]).action(noop);
    let mock = fields(&[], "de").cwd_with(|| Err(std::io::Error::other("private reason")));
    assert_eq!(
        ran(&app, mock).await,
        failed(1, "notes: Das Arbeitsverzeichnis ist nicht lesbar.\n")
    );
}

#[tokio::test]
async fn an_unknown_time_zone_uses_the_locale_in_direct_and_nested_invocations() {
    let app = Application::new("notes").plugins([german()]).action(noop);
    let options = || InvokeOptions::new().time_zone("Nope/Zone");
    let outer = app
        .invoke(
            &[],
            InvocationValues::new(),
            options(),
            Some(mock_process(fields(&[], "de"))),
        )
        .await;
    let InvocationOutcome::Failed { messages, .. } = outer else {
        panic!("the time zone was invalid");
    };
    assert_eq!(messages, "notes: Keine bekannte Zeitzone.\n");

    let app =
        Application::new("notes")
            .plugins([german()])
            .action(move |ctx: Context| async move {
                let nested = ctx.invoke(&[], InvocationValues::new(), options()).await;
                let InvocationOutcome::Failed { messages, .. } = nested else {
                    panic!("the nested time zone was invalid");
                };
                ctx.out.print(messages).await
            });
    assert_eq!(
        ran(&app, fields(&[], "de")).await,
        (0, "notes: Keine bekannte Zeitzone.\n".into(), String::new())
    );
}

fn hinting() -> Plugin {
    Plugin::new("hinting").on_failure(|_, _| notes::CHECK_LATER)
}

#[tokio::test]
async fn a_hint_uses_the_run_language_and_english_in_the_failure_form() {
    let app = Application::new("notes")
        .plugins([german(), hinting()])
        .option("title", Opt::string().required())
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["--bogus"], "de")).await,
        failed(
            2,
            "notes: Unbekannte Option „--bogus“.\nSpäter erneut prüfen.\n"
        )
    );
    let outcome = app
        .invoke(
            &[],
            InvocationValues::new(),
            InvokeOptions::new(),
            Some(mock_process(fields(&[], "de"))),
        )
        .await;
    let InvocationOutcome::Failed { form, messages, .. } = outcome else {
        panic!("the required option was omitted");
    };
    assert_eq!(form.hints, ["Check again later."]);
    assert_eq!(
        messages,
        "notes: Option „title“ fehlt.\nSpäter erneut prüfen.\n"
    );
}

#[tokio::test]
async fn a_developer_diagnostic_uses_english_hints() {
    let app = Application::new("notes")
        .plugins([german(), hinting()])
        .action(defect);
    let (status, stdout, stderr) = ran(
        &app,
        fields(&[], "de").release(ReleaseFacts::new(Build::Development)),
    )
    .await;
    assert_eq!((status, stdout), (1, String::new()));
    assert!(stderr.contains("\nCheck again later.\n"));
    assert!(!stderr.contains("Später erneut prüfen."));
}

#[tokio::test]
async fn an_output_lane_and_an_author_failure_can_carry_phrases() {
    let app = Application::new("notes")
        .plugins([german()])
        .action(|ctx: Context| async move {
            ctx.out.warn(notes::saved("list")).await?;
            ctx.out.print(notes::saved_in("list", "home")).await?;
            Err(InputError::new(
                MessageText::lines([notes::EMPTY_TITLE.into(), "as written".into()]),
                vec![],
            )
            .into())
        });
    assert_eq!(
        ran(&app, fields(&[], "de")).await,
        (
            2,
            "Saved \"list\" in home.\n".into(),
            "⚠ „list“ gespeichert.\nnotes: Der Titel ist leer.\nnotes: as written\n".into()
        )
    );
}

#[tokio::test]
#[should_panic(expected = "The entry broke.")]
async fn a_phrasebook_panic_propagates_as_an_author_callback_panic() {
    struct Broken;
    impl loomcli_core::phrasebooks::Failures for Broken {
        fn unknown_option(&self, _: &str) -> Option<String> {
            panic!("The entry broke.");
        }
    }
    let books = Phrasebook::new().module(loomcli_core::phrasebooks::failures(Broken));
    let app = Application::new("notes")
        .plugins([Plugin::new("broken").phrasebooks("de", books)])
        .action(noop);
    let _ = ran(&app, fields(&["--bogus"], "de")).await;
}

#[tokio::test]
async fn the_visible_log_fills_the_localized_template_and_fields_while_the_record_stays_english() {
    for redact in [false, true] {
        let heard = Arc::new(Mutex::new(Vec::new()));
        let listening = Plugin::new("listening").on_log({
            let heard = heard.clone();
            move |event, _| heard.lock().unwrap().push(event.clone())
        });
        let app = Application::new("notes")
            .plugins([german(), listening])
            .global_option("verbose", Opt::count().short('v').verbose());
        let app = if redact {
            app.log_redact(&["note"])
        } else {
            app
        };
        let app = app.action(|ctx: Context| async move {
            ctx.log.debug(
                notes::READ_TEMPLATE,
                LogFields::new()
                    .field("file", "a.json")
                    .field("ms", 12)
                    .phrase("note", notes::CHECK_LATER),
            );
            Ok(())
        });
        let line = if redact {
            "[Redacted]"
        } else {
            "\"Später erneut prüfen.\""
        };
        assert_eq!(
            ran(&app, fields(&["-v"], "de")).await,
            (
                0,
                String::new(),
                format!("› a.json in 12 ms gelesen. note={line}\n")
            )
        );
        let heard = heard.lock().unwrap();
        assert_eq!(heard.len(), 1);
        assert_eq!(heard[0].message, "Read {file} in {ms} ms.");
        let expected = if redact {
            "[Redacted]"
        } else {
            "Check again later."
        };
        assert_eq!(
            heard[0].fields,
            serde_json::json!({ "file": "a.json", "ms": 12, "note": expected })
                .as_object()
                .unwrap()
                .clone()
        );
    }
}

#[tokio::test]
async fn a_provider_close_translates_its_log_line_and_keeps_its_english_record() {
    let heard = Arc::new(Mutex::new(Vec::new()));
    let listening = Plugin::new("listening").on_log({
        let heard = heard.clone();
        move |event, _| heard.lock().unwrap().push(event.message.clone())
    });
    let closing = |name: &'static str, reason: &'static str| {
        Provider::new(name, |_: ProviderContext| async { Ok("value".to_owned()) })
            .close(move |_: Arc<String>| async move { Err(FatalError::new(reason).into()) })
    };
    let app = Application::new("notes")
        .plugins([german(), listening])
        .global_option("verbose", Opt::count().short('v').verbose())
        .command(
            Command::new("get")
                .uses([
                    &closing("first", "First gone."),
                    &closing("second", "Second gone."),
                ])
                .action(noop),
        );
    assert_eq!(
        ran(&app, fields(&["get", "-v"], "de")).await,
        failed(
            1,
            "› Das Schließen eines Providers ist fehlgeschlagen. error=FatalError: First gone. provider=first\nSecond gone.\n"
        )
    );
    assert_eq!(
        *heard.lock().unwrap(),
        ["A provider's close failed.", "Second gone."]
    );
}

#[test]
fn phrasebook_keys_report_noncanonical_keys_and_the_preferred_value() {
    for (key, suggestion) in [
        ("de-AT", Some("de")),
        ("DE", Some("de")),
        ("german", None),
        ("iw", Some("he")),
    ] {
        let fault = std::panic::catch_unwind(|| {
            Plugin::new("keys").phrasebooks(key, Vec::<Phrasebook<Messages>>::new())
        })
        .err()
        .unwrap();
        let message = fault.downcast_ref::<String>().unwrap();
        assert!(
            message.contains("@loomcli/core/phrasebook-language"),
            "{message}"
        );
        if let Some(language) = suggestion {
            assert!(
                message.contains(&format!("Write \"{language}\".")),
                "{message}"
            );
        }
    }
    let _ = Plugin::new("keys")
        .phrasebooks("de", Phrasebook::new().module(phrasebooks::notes(German)))
        .phrasebooks("fil", Vec::<Phrasebook<Messages>>::new());
}

#[test]
fn a_test_view_localizes_with_english_or_the_stated_function() {
    assert_eq!(
        view_context(ViewValues::new()).localize(&notes::CHECK_LATER),
        "Check again later."
    );
    assert_eq!(
        view_context(ViewValues::new().localize(|_| "Test locale.".to_owned()))
            .localize(&notes::CHECK_LATER),
        "Test locale."
    );
}

#[tokio::test]
async fn an_aliased_posix_locale_selects_the_canonical_languages_phrasebook() {
    let book = Phrasebook::new().module(phrasebooks::notes(Hebrew));
    let app = Application::new("notes")
        .plugins([Plugin::new("locales").phrasebooks("he", book)])
        .action(|ctx: Context| async move { ctx.out.print(notes::CHECK_LATER).await });
    assert_eq!(
        ran(&app, fields(&[], "iw_IL")).await,
        (0, "בדקו שוב מאוחר יותר.\n".into(), String::new())
    );
}

#[tokio::test]
async fn one_run_localizes_its_output_log_failure_issue_and_hint() {
    let starts = Plugin::new("announce").on_environment(|context| async move {
        context.warn(notes::saved("list")).await?;
        context.log.debug(
            notes::READ_TEMPLATE,
            LogFields::new().field("file", "a.json").field("ms", 12),
        );
        Ok(Env::new())
    });
    let app = Application::new("notes")
        .plugins([german(), starts, hinting()])
        .global_option("verbose", Opt::count().short('v').verbose())
        .option("title", Opt::string().required())
        .option("size", Opt::string().validate(Reject(vec![])))
        .action(noop);
    assert_eq!(
        ran(&app, fields(&["-v", "--size", "x"], "de_AT.UTF-8")).await,
        failed(
            2,
            concat!(
                "⚠ „list“ gespeichert.\n",
                "› a.json in 12 ms gelesen.\n",
                "notes: Option „--title“ fehlt.\n",
                "notes: Option \"--size\": Der Wert wurde abgelehnt.\n",
                "Später erneut prüfen.\n",
            ),
        ),
    );
}
