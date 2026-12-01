//! A prompt consumer accesses its phrasebook through the public Rust API.

use loomcli_core::{
    Application, Context, Issue, Opt, Phrasebook, Plugin, RenderingPolicy, RunOptions, Switch,
    ValidationContext, escape_control_characters,
};
use loomcli_prompts::{
    Choice, ConfirmSettings, MultiselectSettings, ProgressSettings, SelectSettings, TextSettings,
    Verbatim, confirm, multiselect, phrasebooks as prompt_books, progress, select, text,
};
use loomcli_testing::{KeyEntry, MockFields, MockTerminal, mock_process};
use loomcli_validators::create_validator;

loomcli_core::message_registry!("prompts-test", { validation => validation });

mod validation {
    #[loomcli_core::messages(module = "validation")]
    mod sentences {
        pub(super) const UNAVAILABLE: &str = "Not available on this plan.";
    }
}

struct German;

impl prompt_books::Common for German {
    fn interaction_unavailable(&self, question: &str, command: &str) -> Option<String> {
        Some(format!(
            "Die Frage „{}“ braucht ein Terminal. Führe „{}“ am Terminal aus.",
            escape_control_characters(question),
            escape_control_characters(command),
        ))
    }

    fn select_keys(&self) -> Option<String> {
        Some("↑↓ bewegen · Enter auswählen".to_owned())
    }

    fn yes_or_no(&self) -> Option<String> {
        Some("Tippe y oder n.".to_owned())
    }

    fn dropped_log_lines(&self, count: usize) -> Option<String> {
        Some(format!("Verworfene Zeilen: {count}."))
    }
}

impl crate::phrasebooks::Validation for German {
    fn unavailable(&self) -> Option<String> {
        Some("In diesem Tarif nicht verfügbar.".to_owned())
    }
}

fn german() -> Plugin {
    Plugin::new("german").phrasebooks(
        "de",
        (
            Phrasebook::new().module(prompt_books::common(German)),
            Phrasebook::new().module(crate::phrasebooks::validation(German)),
        ),
    )
}

fn rendering() -> RenderingPolicy {
    RenderingPolicy::new()
        .color(Switch::Never)
        .modifiers(Switch::Never)
}

fn german_fields() -> MockFields {
    MockFields::new().env("LANG", "de")
}

fn terminal(keys: &str) -> MockTerminal {
    MockTerminal::new(80, 24).keys([KeyEntry::reads([keys])])
}

#[test]
fn a_consumer_can_name_the_prompts_package_phrasebook() {
    let _: Phrasebook<loomcli_prompts::Messages> =
        Phrasebook::new().module(prompt_books::common(German));
}

#[tokio::test]
async fn a_question_without_a_terminal_reports_the_failure_in_german() {
    let process = mock_process(german_fields());
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .action(|ctx: Context| async move {
            text(&ctx, TextSettings::new("Project name"), Verbatim).await?;
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        1
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(
        process.stderr_text(),
        "Die Frage „Project name“ braucht ein Terminal. Führe „setup“ am Terminal aus.\n"
    );
}

#[tokio::test]
async fn a_live_list_shows_the_localized_key_hint() {
    let process = mock_process(german_fields().terminal(terminal("\r")));
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .action(|ctx: Context| async move {
            select(
                &ctx,
                SelectSettings::new("Backend", vec![Choice::new("Local", "Local")]),
            )
            .await?;
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stdout_text(), "");
    assert!(
        process
            .stderr_text()
            .contains("↑↓ bewegen · Enter auswählen")
    );
}

#[tokio::test]
async fn a_live_question_frame_shows_a_validator_issue_in_german() {
    let keys = format!("Telemetry\r{}Backups\r", "\x7f".repeat(9));
    let process = mock_process(german_fields().terminal(terminal(&keys)));
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .action(|ctx: Context| async move {
            let validate = create_validator(|raw: &str, _: &ValidationContext| {
                if raw == "Telemetry" {
                    Err(vec![Issue::new(validation::UNAVAILABLE)])
                } else {
                    Ok(raw.to_owned())
                }
            });
            let answer = text(&ctx, TextSettings::new("Feature"), validate).await?;
            assert_eq!(answer, "Backups");
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stdout_text(), "");
    let stderr = process.stderr_text();
    assert!(stderr.contains("✘ In diesem Tarif nicht verfügbar."));
    assert!(!stderr.contains("Not available on this plan."));
}

#[tokio::test]
async fn line_questions_translate_rejections_with_fallback_per_sentence() {
    let process = mock_process(
        german_fields()
            .env("ACCESSIBLE", "1")
            .terminal(terminal("?\ry\r0\r1\r")),
    );
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .action(|ctx: Context| async move {
            confirm(&ctx, ConfirmSettings::new("Continue?")).await?;
            select(
                &ctx,
                SelectSettings::new("Backend", vec![Choice::new("Local", "Local")]),
            )
            .await?;
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(
        process.stderr_text(),
        concat!(
            "Continue? [y/n]: ?\n✘ Tippe y oder n.\nContinue? [y/n]: y\n",
            "Backend\n  1. Local\nEnter a number [1]: 0\n✘ Type a number from 1 to 1.\nEnter a number [1]: 1\n",
        )
    );
}

#[tokio::test]
async fn a_progress_failure_localizes_the_notice_above_the_kept_log() {
    let process = mock_process(german_fields());
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .action(|ctx: Context| async move {
            let line = progress(&ctx, ProgressSettings::new("Building").log_limit(1));
            line.log("discarded\nkept");
            line.fail().await
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(
        process.stderr_text(),
        "ℹ Building\n  Verworfene Zeilen: 1.\n  kept\n✘ Building\n"
    );
}

#[tokio::test]
async fn the_english_choice_line_carries_a_localized_issue() {
    let process = mock_process(
        german_fields()
            .env("ACCESSIBLE", "1")
            .terminal(terminal("1\r2\r")),
    );
    let validate = create_validator(|raw: &str, _: &ValidationContext| {
        if raw == "Telemetry" {
            Err(vec![Issue::new(validation::UNAVAILABLE)])
        } else {
            Ok(raw.to_owned())
        }
    });
    let app = Application::new("setup")
        .plugins((german(),))
        .rendering(rendering())
        .option("feature", Opt::string().multiple().validate(validate))
        .action(|ctx: Context| async move {
            multiselect(
                &ctx,
                MultiselectSettings::new(
                    "Features",
                    vec![
                        Choice::new("Telemetry".to_owned(), "Telemetry"),
                        Choice::new("Backups".to_owned(), "Backups"),
                    ],
                )
                .option("feature"),
            )
            .await?;
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(
        process.stderr_text(),
        concat!(
            "Features\n  1. Telemetry\n  2. Backups\nEnter numbers separated by commas: 1\n",
            "✘ Telemetry: In diesem Tarif nicht verfügbar.\nEnter numbers separated by commas: 2\n",
        )
    );
}
