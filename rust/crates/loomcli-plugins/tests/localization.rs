//! The localization plugin through an application run, with the reference's English help case.

#![cfg(feature = "localization")]

use loomcli_core::{Application, Context, Phrasebook, RunOptions, phrasebooks};
use loomcli_plugins::localization::localization;
use loomcli_testing::{MockFields, mock_process};

struct Hebrew;

impl phrasebooks::Failures for Hebrew {
    fn unknown_option(&self, spelling: &str) -> Option<String> {
        Some(format!(
            "אפשרות לא מוכרת: {}.",
            loomcli_core::escape_control_characters(spelling)
        ))
    }
}

#[tokio::test]
async fn the_plugin_installs_multiple_languages_and_appends_books_in_each_language() {
    struct Empty;
    impl phrasebooks::Failures for Empty {}

    let plugin = localization()
        .language("de", Phrasebook::new().module(phrasebooks::failures(Empty)))
        .language("he", Phrasebook::new().module(phrasebooks::failures(Empty)))
        .language(
            "he",
            Phrasebook::new().module(phrasebooks::failures(Hebrew)),
        );
    let app = Application::new("notes")
        .plugins((plugin,))
        .action(|_: Context| async { Ok(()) });
    let process = mock_process(MockFields::new().argv(["--bogus"]).env("LANG", "iw_IL"));
    let code = app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(code.get(), 2);
    assert_eq!(process.stdout_text(), "");
    assert_eq!(process.stderr_text(), "notes: אפשרות לא מוכרת: --bogus.\n");
}

#[cfg(feature = "help")]
#[tokio::test]
async fn help_without_the_localization_plugin_is_the_english_page() {
    use loomcli_core::{Command, Opt};
    use loomcli_plugins::help::help;

    let app = Application::new("notes").plugins((help(),)).command(
        Command::new("list")
            .description("List the notes.")
            .option(
                "tag",
                Opt::string().multiple().description("Filter by tag."),
            )
            .action(|_: Context| async { Ok(()) }),
    );
    let mut pages = Vec::new();
    for language in ["en", "de_DE.UTF-8"] {
        let process = mock_process(
            MockFields::new()
                .argv(["list", "--help"])
                .env("LANG", language),
        );
        let code = app.run(RunOptions::new().process(process.clone())).await;
        assert_eq!(code.get(), 0);
        assert_eq!(process.stderr_text(), "");
        pages.push(process.stdout_text());
    }
    assert_eq!(pages[0], pages[1]);
    assert!(pages[0].contains("\nUSAGE\n"));
    assert!(pages[0].contains("(repeatable)"));
}
