//! The localization plugin through an application run, with the reference's English help case.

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

#[cfg(all(feature = "help", feature = "format"))]
mod help_and_format {
    use super::*;
    use loomcli_core::{
        Command, GroupApplication, NoInputs, NoResult, Opt, ResultViews, ValueResult, View,
    };
    use loomcli_plugins::{
        format::format,
        help::{
            extension::{HELP_COMMAND, HelpCommandFacts},
            help,
        },
        phrasebooks,
    };
    use serde_json::{Value, json};

    struct German;

    impl phrasebooks::Help for German {
        fn alias_fact_label(&self) -> Option<String> {
            Some("Kurzform: ".to_owned())
        }
        fn usage_heading(&self) -> Option<String> {
            Some("VERWENDUNG".to_owned())
        }
        fn commands_heading(&self) -> Option<String> {
            Some("BEFEHLE".to_owned())
        }
        fn repeatable_fact(&self) -> Option<String> {
            Some("wiederholbar".to_owned())
        }
        fn child_hint(&self, command: &str, _: &loomcli_core::ContextualStyle) -> Option<String> {
            Some(format!("Befehlsdetails zeigt {command}."))
        }
    }

    impl phrasebooks::Format for German {
        fn fields_need_encoding(&self, _: &str, _: &str, _: &[String]) -> Option<String> {
            Some(
                "Die Option \"--fields\" gilt nur für json- und jsonl-Ausgaben. Entferne --fields."
                    .to_owned(),
            )
        }
        fn format_issue(&self, names: &[String]) -> Option<String> {
            let shown: Vec<_> = names
                .iter()
                .map(|name| loomcli_core::escape_control_characters(name))
                .collect();
            Some(format!("Gib eines von {} an.", shown.join(", ")))
        }
    }

    fn german() -> impl Into<loomcli_core::AnyPlugin> {
        localization().language(
            "de",
            Phrasebook::new()
                .module(phrasebooks::help(German))
                .module(phrasebooks::format(German)),
        )
    }

    fn notes(localized: bool) -> GroupApplication<NoInputs, NoResult> {
        let mut plugins: Vec<loomcli_core::AnyPlugin> = vec![help().into(), format().into()];
        if localized {
            plugins.push(german().into());
        }
        let table = View::new(|_: &Value, _| "notes\n".to_owned());
        Application::new("notes").plugins(plugins).command(
            Command::new("list")
                .description("List notes.")
                .visible_alias("ls")
                .option(
                    "tag",
                    Opt::string().multiple().description("Filter by tag."),
                )
                .result(ResultViews::new().view("table", table))
                .action(|ctx: Context<NoInputs, ValueResult<Value>>| async move {
                    ctx.out.results(json!({"title": "Groceries"})).await
                }),
        )
    }

    async fn helps(app: &GroupApplication<NoInputs, NoResult>, words: &[&str]) -> String {
        let process = mock_process(
            MockFields::new()
                .argv(words.iter().copied())
                .env("LANG", "de_DE.UTF-8"),
        );
        assert_eq!(
            app.run(RunOptions::new().process(process.clone()))
                .await
                .get(),
            0
        );
        assert_eq!(process.stderr_text(), "");
        process.stdout_text()
    }

    #[tokio::test]
    async fn help_translates_the_usage_heading_and_repeatable_fact() {
        let page = helps(&notes(true), &["list", "--help"]).await;
        assert!(page.contains("\nVERWENDUNG\n"));
        assert!(!page.contains("\nUSAGE\n"));
        assert!(page.contains("(wiederholbar)"));
    }

    #[tokio::test]
    async fn help_translates_the_alias_fact_label_and_repeats_the_name() {
        let localized = helps(&notes(true), &["--help"]).await;
        assert!(localized.contains("List notes.  (Kurzform: ls)\n"));
        let english = helps(&notes(false), &["--help"]).await;
        assert!(english.contains("List notes.  (alias: ls)\n"));
    }

    #[tokio::test]
    async fn help_translates_the_whole_child_hint_around_the_command() {
        let page = helps(&notes(true), &["--help"]).await;
        assert!(page.ends_with("Befehlsdetails zeigt notes <command> --help.\n"));
        let english = helps(&notes(false), &["--help"]).await;
        assert!(english.ends_with("Run notes <command> --help for command details.\n"));
    }

    #[tokio::test]
    async fn help_keeps_omitted_headings_in_english() {
        let page = helps(&notes(true), &["list", "--help"]).await;
        assert!(page.contains("\nOPTIONS\n"));
        assert!(page.contains("\nGLOBAL OPTIONS\n"));
    }

    #[tokio::test]
    async fn the_translated_page_matches_the_english_page_apart_from_its_translations() {
        let english = helps(&notes(false), &["list", "--help"]).await;
        assert!(english.contains("\nUSAGE\n"));
        assert!(english.contains("(repeatable)"));
        let localized = helps(&notes(true), &["list", "--help"]).await;
        assert_eq!(
            localized
                .replace("VERWENDUNG", "USAGE")
                .replace("wiederholbar", "repeatable"),
            english
        );
    }

    async fn rejected(words: &[&str], stderr: &str) {
        let process = mock_process(
            MockFields::new()
                .argv(words.iter().copied())
                .env("LANG", "de"),
        );
        assert_eq!(
            notes(true)
                .run(RunOptions::new().process(process.clone()))
                .await
                .get(),
            2
        );
        assert_eq!(process.stdout_text(), "");
        assert_eq!(
            process.stderr_text(),
            format!("{stderr}\nRun \"notes list --help\" to see the usage.\n")
        );
    }

    #[tokio::test]
    async fn a_format_failure_says_the_translated_sentence() {
        rejected(&["list", "--fields", "name"],
            "notes: Die Option \"--fields\" gilt nur für json- und jsonl-Ausgaben. Entferne --fields.").await;
    }

    #[tokio::test]
    async fn a_pack_issue_renders_inside_the_english_frame() {
        rejected(
            &["list", "--format", "yaml"],
            "notes: Option \"--format\": Gib eines von table, json, jsonl an.",
        )
        .await;
    }

    #[tokio::test]
    async fn an_authored_section_named_like_a_fallback_heading_stays_as_authored() {
        for (section, heading, absent) in [
            (Some("Commands"), "COMMANDS", "BEFEHLE"),
            (None, "BEFEHLE", "COMMANDS"),
        ] {
            let mut child = Command::new("list").description("List notes.");
            if let Some(section) = section {
                child =
                    child.extend([HELP_COMMAND.value(HelpCommandFacts::new().section(&[section]))]);
            }
            let app = Application::new("notes")
                .plugins((help(), german()))
                .command(child.action(|_: Context| async { Ok(()) }));
            let page = helps(&app, &["--help"]).await;
            assert!(page.contains(&format!("\n{heading}\n")));
            assert!(!page.contains(&format!("\n{absent}\n")));
        }
    }
}

#[cfg(feature = "suggestions")]
#[tokio::test]
async fn a_localized_fix_replaces_the_issue_inside_the_english_frame() {
    use loomcli_core::Opt;
    use loomcli_plugins::{phrasebooks, suggestions::suggestions};

    struct German;
    impl phrasebooks::Suggestions for German {
        fn value_suggestion(&self, name: &str) -> Option<String> {
            Some(format!(
                "Meintest du \"{}\"?",
                loomcli_core::escape_control_characters(name)
            ))
        }
    }

    let german = localization().language(
        "de",
        Phrasebook::new().module(phrasebooks::suggestions(German)),
    );
    let app = Application::new("kit")
        .plugins((suggestions(), german))
        .option(
            "mode",
            Opt::string().validate(loomcli_validators::one_of(["json", "yaml"])),
        )
        .action(|_: Context| async { Ok(()) });
    for (language, expected) in [
        ("de", "kit: Option \"--mode\": Meintest du \"json\"?\n"),
        ("C", "kit: Option \"--mode\": Did you mean \"json\"?\n"),
    ] {
        let process = mock_process(
            MockFields::new()
                .argv(["--mode", "jsno"])
                .env("LANG", language),
        );
        assert_eq!(
            app.run(RunOptions::new().process(process.clone()))
                .await
                .get(),
            2
        );
        assert_eq!(process.stdout_text(), "");
        assert_eq!(process.stderr_text(), expected);
    }
}

/// Runs `notes <argv>` in German on a mock process whose home is an empty folder of its own.
#[cfg(all(feature = "agent-hooks", feature = "skills", feature = "format"))]
async fn reported(
    plugin: loomcli_core::AnyPlugin,
    replacement: loomcli_core::ViewOverride,
    argv: &[&str],
) -> String {
    use loomcli_core::{Build, Command, ReleaseFacts};
    use loomcli_plugins::{format::format, phrasebooks};

    struct German;
    impl phrasebooks::Skills for German {
        fn global_skill_missing(&self, install: &str) -> Option<String> {
            Some(format!("Installiere ihn mit {install}."))
        }
    }
    impl phrasebooks::AgentHooks for German {
        fn missing_note(&self, name: &str, agent: &str) -> Option<String> {
            Some(format!(
                "Füge ihn mit {name} hooks install --agent {agent} hinzu."
            ))
        }
    }

    let home = crate::skills_support::temporary_root("loom-localized-rows");
    let book = Phrasebook::new()
        .module(phrasebooks::skills(German))
        .module(phrasebooks::agent_hooks(German));
    let app = Application::new("notes")
        .plugins(vec![
            plugin,
            format().into(),
            localization().language("de", book).into(),
        ])
        .overrides([replacement])
        .command(Command::new("ping").action(|_: Context| async { Ok(()) }));
    let process = mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .env("LANG", "de_DE.UTF-8")
            .home(&home)
            .platform("linux")
            .program(["/home/me/.local/bin/notes"])
            .release(ReleaseFacts::new(Build::Distributed)),
    );
    let code = app.run(RunOptions::new().process(process.clone())).await;
    std::fs::remove_dir_all(&home).unwrap();
    assert_eq!(code.get(), 0, "{}", process.stderr_text());
    process.stdout_text()
}

/// The notes of the first row of a JSON report.
#[cfg(all(feature = "agent-hooks", feature = "skills", feature = "format"))]
fn json_notes(report: &str) -> serde_json::Value {
    let rows: serde_json::Value = serde_json::from_str(report).unwrap();
    rows[0]["notes"].clone()
}

#[cfg(all(feature = "agent-hooks", feature = "skills", feature = "format"))]
#[tokio::test]
async fn a_view_that_replaces_the_rows_of_skills_status_prints_each_note_in_german() {
    use loomcli_core::{RowView, ViewContext, localized_text, override_view};
    use loomcli_plugins::skills::views::{SkillStatus, skill_status};
    use loomcli_plugins::skills::{Skill, SkillFile, skills};

    let plugin = || {
        let file = SkillFile::embedded("SKILL.md", b"# Notes\n");
        skills(vec![Skill::new("notes", [file])]).into()
    };
    let replacement = || {
        override_view(
            skill_status(),
            RowView::new(|row: &SkillStatus, _: usize, context: &ViewContext| {
                let notes: Vec<_> = row
                    .notes
                    .iter()
                    .map(|note| localized_text(row, note, context))
                    .collect();
                format!("{}: {}\n", row.skill, notes.join(" "))
            }),
        )
    };
    let argv = ["skills", "status", "--agent", "claude"];
    assert_eq!(
        reported(plugin(), replacement(), &argv).await,
        "notes: Installiere ihn mit notes skills install --agent claude.\n"
    );
    let json = [&argv[..], &["--format", "json"]].concat();
    assert_eq!(
        json_notes(&reported(plugin(), replacement(), &json).await),
        serde_json::json!([
            "Run notes skills install --agent claude to install it, once no skill reads modified or unmanaged."
        ])
    );
}

#[cfg(all(feature = "agent-hooks", feature = "skills", feature = "format"))]
#[tokio::test]
async fn a_view_that_replaces_the_rows_of_hooks_status_prints_each_note_in_german() {
    use loomcli_core::{RowView, ViewContext, localized_text, override_view};
    use loomcli_plugins::agent_hooks::views::{AgentHookStatus, agent_hook_status};
    use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, agent_hooks};

    let plugin = || agent_hooks([AgentHook::new(AgentHookEvent::Stop, ["save"])]).into();
    let replacement = || {
        override_view(
            agent_hook_status(),
            RowView::new(|row: &AgentHookStatus, _: usize, context: &ViewContext| {
                let notes: Vec<_> = row
                    .notes
                    .iter()
                    .map(|note| localized_text(row, note, context))
                    .collect();
                format!("{}: {}\n", row.event.as_str(), notes.join(" "))
            }),
        )
    };
    let argv = ["hooks", "status", "--agent", "codex"];
    assert_eq!(
        reported(plugin(), replacement(), &argv).await,
        "Stop: Füge ihn mit notes hooks install --agent codex hinzu.\n"
    );
    let json = [&argv[..], &["--format", "json"]].concat();
    assert_eq!(
        json_notes(&reported(plugin(), replacement(), &json).await),
        serde_json::json!(["Run notes hooks install --agent codex to add it."])
    );
}
