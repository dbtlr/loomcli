//! Status and version labels, and English structured output beside localized text.

#![cfg(feature = "localization")]

#[cfg(feature = "mcp")]
mod mcp_support;

#[cfg(feature = "mcp")]
#[tokio::test]
async fn a_failed_tool_call_has_localized_content_and_an_english_failure_form() {
    use loomcli_core::{Application, Command, Context, FatalError, Phrasebook};
    use loomcli_plugins::{
        localization::localization,
        mcp::{
            extension::{MCP_COMMAND, McpCommandFacts},
            mcp,
        },
    };
    use serde_json::json;

    let app = Application::new("calls")
        .plugins((
            mcp(),
            localization().language("de", Phrasebook::new().module(phrasebooks::format(German))),
        ))
        .command(
            Command::new("fail")
                .description("Fail.")
                .extend([MCP_COMMAND.value(McpCommandFacts::new())])
                .action(|_: Context| async {
                    Err(FatalError::new(fixture::fields_need_encoding(&["table"])).into())
                }),
        );
    let mut session = mcp_support::launch(
        &app,
        mcp_support::Launch {
            env: vec![("LANG".to_owned(), "de_DE.UTF-8".to_owned())],
            ..Default::default()
        },
    );
    session.send(&mcp_support::call(1, "fail", Some(json!({}))));
    let answer = session.next().await;
    let ending = session.close().await;
    assert_eq!((ending.status, ending.stderr.as_str()), (0, ""));
    let result = &answer["result"];
    assert_eq!(
        result["content"],
        json!([{"type": "text", "text": "Die Option \"--fields\" gilt nur für json-Ausgaben.\n"}])
    );
    assert_eq!(result["isError"], true);
    assert_eq!(
        result["structuredContent"]["failure"]["message"],
        "Option \"--fields\" applies only to json output, not table."
    );
}

#[cfg(feature = "mcp")]
loomcli_core::message_registry!("mcp-localized-fixture", { format => fixture });

#[cfg(feature = "mcp")]
mod fixture {
    #[loomcli_core::messages(module = "format")]
    mod sentences {
        pub(super) fn fields_need_encoding(encodings: &[&str]) -> String {
            format!(
                "Option \"--fields\" applies only to json output, not {}.",
                encodings.join(", ")
            )
        }
    }
}

#[cfg(feature = "mcp")]
struct German;

#[cfg(feature = "mcp")]
impl phrasebooks::Format for German {
    fn fields_need_encoding(&self, _: &[&str]) -> Option<String> {
        Some("Die Option \"--fields\" gilt nur für json-Ausgaben.".to_owned())
    }
}

#[cfg(feature = "self-update")]
#[tokio::test]
async fn self_update_localizes_its_refusal_and_falls_back_to_english() {
    use loomcli_core::{Application, Context, Phrasebook, RunOptions, escape_control_characters};
    use loomcli_plugins::{localization::localization, phrasebooks, self_update::self_update};
    use loomcli_testing::{MockFields, mock_process};

    struct German;
    impl phrasebooks::SelfUpdate for German {
        fn not_built(&self, name: &str) -> Option<String> {
            Some(format!(
                "{} ist kein Release-Binary und aktualisiert sich nicht selbst.",
                escape_control_characters(name)
            ))
        }
    }

    for (translated, expected) in [
        (
            true,
            "notes ist kein Release-Binary und aktualisiert sich nicht selbst.\n",
        ),
        (
            false,
            "notes was not built as a release binary, so it cannot update itself. Update it the way you installed it.\n",
        ),
    ] {
        let mut plugins: Vec<loomcli_core::AnyPlugin> = vec![self_update().notices(false).into()];
        if translated {
            plugins.push(
                localization()
                    .language(
                        "de",
                        Phrasebook::new().module(phrasebooks::self_update(German)),
                    )
                    .into(),
            );
        }
        let app = Application::new("notes")
            .plugins(plugins)
            .action(|_: Context| async { Ok(()) });
        let process = mock_process(
            MockFields::new()
                .argv(["self-update"])
                .env("LANG", "de_DE.UTF-8"),
        );
        assert_eq!(
            app.run(RunOptions::new().process(process.clone()))
                .await
                .get(),
            1
        );
        assert_eq!(process.stdout_text(), "");
        assert_eq!(process.stderr_text(), expected);
    }
}

#[cfg(all(feature = "skills", feature = "format"))]
mod skills_status {
    use loomcli_core::{
        Application, Build, Context, Phrasebook, ReleaseFacts, RunOptions,
        escape_control_characters,
    };
    use loomcli_plugins::{
        format::format,
        localization::localization,
        phrasebooks,
        skills::{Skill, SkillFile, skills},
    };
    use loomcli_testing::{MockFields, mock_process};
    use serde_json::json;

    struct German;
    impl phrasebooks::Skills for German {
        fn folder_label(&self) -> Option<String> {
            Some("Verzeichnis".to_owned())
        }
        fn changed_label(&self) -> Option<String> {
            Some("geändert".to_owned())
        }
        fn note_label(&self) -> Option<String> {
            Some("Hinweis".to_owned())
        }
        fn global_skill_missing(&self, install: &str) -> Option<String> {
            Some(format!(
                "Führe {} aus, um es zu installieren.",
                escape_control_characters(install)
            ))
        }
    }

    async fn status(json: bool) -> String {
        let mut argv = vec!["skills", "status", "--agent", "claude"];
        if json {
            argv.extend(["--format", "json"]);
        }
        let process = mock_process(
            MockFields::new()
                .argv(argv)
                .env("LANG", "de_DE.UTF-8")
                .env("HOME", "/loom-test/home")
                .env("XDG_STATE_HOME", "/loom-test/state")
                .home("/loom-test/home")
                .platform("linux")
                .release(ReleaseFacts::new(Build::Source)),
        );
        let skill = Skill::new("notes", [SkillFile::new("SKILL.md", "# Notes")]);
        let app = Application::new("notes")
            .plugins((
                format(),
                skills(vec![skill]),
                localization()
                    .language("de", Phrasebook::new().module(phrasebooks::skills(German))),
            ))
            .action(|_: Context| async { Ok(()) });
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
    async fn skills_status_aligns_its_translated_labels() {
        assert_eq!(
            status(false).await,
            concat!(
                "notes for claude: missing\n",
                "  Verzeichnis  /loom-test/home/.claude/skills/notes\n",
                "  Hinweis      Führe notes skills install --agent claude aus, um es zu installieren.\n",
            )
        );
    }

    #[tokio::test]
    async fn the_skills_note_is_localized_in_text_and_english_in_json() {
        assert!(
            status(false).await.contains(
                "Führe notes skills install --agent claude aus, um es zu installieren.\n"
            )
        );
        let encoded = status(true).await;
        let records: serde_json::Value = serde_json::from_str(&encoded).unwrap_or_default();
        assert_eq!(
            records[0]["notes"],
            json!([
                "Run notes skills install --agent claude to install it, once no skill reads modified or unmanaged."
            ])
        );
        assert!(!encoded.contains("Führe"));
    }
}

#[cfg(all(feature = "version", feature = "format"))]
#[tokio::test]
async fn the_extended_version_block_aligns_its_translated_labels() {
    use loomcli_core::{Application, Build, Context, Phrasebook, ReleaseFacts, RunOptions};
    use loomcli_plugins::{
        format::format, localization::localization, phrasebooks, version::version,
    };
    use loomcli_testing::{MockFields, mock_process};

    struct German;
    impl phrasebooks::Version for German {
        fn asset_label(&self) -> Option<String> {
            Some("Datei".to_owned())
        }
        fn build_label(&self) -> Option<String> {
            Some("Bau".to_owned())
        }
        fn channel_label(&self) -> Option<String> {
            Some("Kanal".to_owned())
        }
        fn installation_method_label(&self) -> Option<String> {
            Some("Installationsart".to_owned())
        }
        fn platform_label(&self) -> Option<String> {
            Some("Plattform".to_owned())
        }
        fn runtime_label(&self) -> Option<String> {
            Some("Laufzeit".to_owned())
        }
    }

    let app = Application::new("notes")
        .version("1.1.0")
        .plugins((
            format(),
            version().extended(true),
            localization().language("de", Phrasebook::new().module(phrasebooks::version(German))),
        ))
        .action(|_: Context| async { Ok(()) });
    let process = mock_process(
        MockFields::new()
            .argv(["--version"])
            .env("LANG", "de_DE.UTF-8")
            .release(ReleaseFacts::new(Build::Source))
            .platform("linux")
            .arch("x64"),
    );
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        0
    );
    assert_eq!(process.stderr_text(), "");
    let stdout = process.stdout_text();
    let width = "Installationsart".len() + 2;
    let labels: Vec<_> = stdout
        .lines()
        .skip(1)
        .take(6)
        .map(|line| {
            // Empty fact cells may end after the label and its padding.
            line.get(..width).unwrap_or(line)
        })
        .collect();
    assert_eq!(
        labels,
        [
            "Kanal",
            "Bau",
            "Datei",
            "Installationsart",
            "Laufzeit",
            "Plattform"
        ]
        .map(|label| format!("{label:width$}"))
    );
}
