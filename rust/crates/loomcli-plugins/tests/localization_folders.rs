//! Plugin folder phrasebooks through mock application runs.

#![cfg(feature = "localization")]
#![allow(clippy::unwrap_used)]

mod support {
    #![allow(dead_code)]
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::{fs, io};

    pub(super) struct Scratch(pub(super) PathBuf);

    impl Scratch {
        pub(super) fn new() -> io::Result<Self> {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!(
                "localization-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed),
            ));
            fs::create_dir_all(&path)?;
            Ok(Self(path))
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(any(
    feature = "background",
    feature = "completion",
    feature = "dotenv",
    feature = "external-commands",
    feature = "logging",
    feature = "manpage",
    feature = "service"
))]
use loomcli_core::Context;
use loomcli_core::{Application, Phrasebook, RunOptions, State};
use loomcli_plugins::{Messages, localization::localization};
use loomcli_testing::{MockFields, mock_process};

#[allow(dead_code)]
async fn check<I, R, S: State>(
    app: &Application<I, R, S>,
    fields: MockFields,
    status: u8,
    stderr: &str,
) {
    let process = mock_process(fields.env("LANG", "de_DE.UTF-8"));
    assert_eq!(
        app.run(RunOptions::new().process(process.clone()))
            .await
            .get(),
        status
    );
    assert_eq!(process.stdout_text(), "");
    assert_eq!(process.stderr_text(), stderr);
}

#[allow(dead_code)]
fn german(book: Phrasebook<Messages>) -> impl Into<loomcli_core::AnyPlugin> {
    localization().language("de", book)
}

#[cfg(feature = "background")]
#[tokio::test]
async fn a_background_issue_uses_the_phrasebook() {
    use loomcli_plugins::{background::background, phrasebooks};
    struct German;
    impl phrasebooks::Background for German {
        fn background_issue(&self) -> Option<String> {
            Some("Gib dark oder light an.".to_owned())
        }
    }
    let app = Application::new("notes")
        .plugins((
            background(),
            german(Phrasebook::new().module(phrasebooks::background(German))),
        ))
        .action(|_: Context| async { Ok(()) });
    check(
        &app,
        MockFields::new().argv(["--background=blue"]),
        2,
        "notes: Option \"--background\": Gib dark oder light an.\n",
    )
    .await;
}

#[cfg(feature = "completion")]
#[tokio::test]
async fn a_completion_failure_uses_the_phrasebook() {
    use loomcli_core::escape_control_characters;
    use loomcli_plugins::{completion::completion, phrasebooks};
    struct German;
    impl phrasebooks::Completion for German {
        fn shell_unknown(&self, name: &str, _: Option<&str>) -> Option<String> {
            Some(format!(
                "{} kennt diese Shell nicht. Nenne eine Shell.",
                escape_control_characters(name)
            ))
        }
    }
    let app = Application::new("notes")
        .plugins((
            completion(),
            german(Phrasebook::new().module(phrasebooks::completion(German))),
        ))
        .action(|_: Context| async { Ok(()) });
    check(
        &app,
        MockFields::new()
            .argv(["completion", "install"])
            .env("SHELL", "/bin/ksh"),
        2,
        "notes: notes kennt diese Shell nicht. Nenne eine Shell.\n",
    )
    .await;
}

#[cfg(feature = "dotenv")]
#[tokio::test]
async fn a_dotenv_warning_uses_the_phrasebook() {
    use loomcli_core::escape_control_characters as shown;
    use loomcli_plugins::{dotenv::dotenv, phrasebooks};
    struct German;
    impl phrasebooks::Dotenv for German {
        fn line_malformed(&self, name: &str, line: usize, file: &str) -> Option<String> {
            Some(format!(
                "{} in Zeile {line} von {} übersprungen.",
                shown(name),
                shown(file)
            ))
        }
    }
    let scratch = support::Scratch::new().unwrap();
    std::fs::write(scratch.0.join(".env"), "NEXT bad\n").unwrap();
    let app = Application::new("notes")
        .plugins((
            dotenv(),
            german(Phrasebook::new().module(phrasebooks::dotenv(German))),
        ))
        .action(|_: Context| async { Ok(()) });
    check(
        &app,
        MockFields::new().cwd(&scratch.0),
        0,
        "⚠ NEXT in Zeile 1 von .env übersprungen.\n",
    )
    .await;
}

#[cfg(all(feature = "external-commands", unix))]
#[tokio::test]
async fn an_external_command_failure_passes_its_optional_error_code_to_the_phrasebook() {
    use loomcli_core::{Command, escape_control_characters as shown};
    use loomcli_plugins::{external_commands::external_commands, phrasebooks};
    use loomcli_testing::ProgramAnswer;
    use std::io;
    use std::os::unix::fs::PermissionsExt;
    struct German;
    impl phrasebooks::ExternalCommands for German {
        fn cannot_run(&self, name: &str, program: &str, code: Option<&str>) -> Option<String> {
            let name = shown(name);
            let program = shown(program);
            Some(match code {
                Some(code) => format!("{name} kann {program} nicht starten ({}).", shown(code)),
                None => format!("{name} kann {program} nicht starten."),
            })
        }
    }
    let scratch = support::Scratch::new().unwrap();
    let program = scratch.0.join("notes-foo");
    std::fs::write(&program, "#!/bin/sh\n").unwrap();
    std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = program.to_str().unwrap();
    let app = Application::new("notes")
        .plugins((
            external_commands(),
            german(Phrasebook::new().module(phrasebooks::external_commands(German))),
        ))
        .command(Command::new("add").action(|_: Context| async { Ok(()) }));
    for (raw_code, expected) in [(None, "."), (Some(rustix::io::Errno::ACCESS), " (EACCES).")] {
        let fields = MockFields::new()
            .argv(["foo"])
            .platform("linux")
            .env("PATH", scratch.0.to_str().unwrap())
            .script(path, move |_| async move {
                let error = raw_code.map_or_else(
                    || io::Error::from(io::ErrorKind::PermissionDenied),
                    |code| io::Error::from_raw_os_error(code.raw_os_error()),
                );
                Err::<ProgramAnswer, _>(error)
            });
        check(
            &app,
            fields,
            1,
            &format!("notes kann {path} nicht starten{expected}\n"),
        )
        .await;
    }
}

#[cfg(feature = "logging")]
#[tokio::test]
async fn a_logging_warning_uses_the_phrasebook() {
    use loomcli_core::escape_control_characters as shown;
    use loomcli_plugins::{logging::logging, phrasebooks};
    struct German;
    impl phrasebooks::Logging for German {
        fn bad_level(&self, name: &str, value: &str) -> Option<String> {
            Some(format!("{}={} ist keine Stufe.", shown(name), shown(value)))
        }
    }
    let scratch = support::Scratch::new().unwrap();
    let app = Application::new("notes")
        .plugins((
            logging().file(scratch.0.join("notes.log").to_str().unwrap()),
            german(Phrasebook::new().module(phrasebooks::logging(German))),
        ))
        .action(|ctx: Context| async move {
            ctx.log.info("Indexed.", ());
            Ok(())
        });
    let fields = MockFields::new()
        .home(&scratch.0)
        .env("XDG_STATE_HOME", scratch.0.to_str().unwrap())
        .env("NOTES_LOG_LEVEL", "loud");
    check(&app, fields, 0, "⚠ NOTES_LOG_LEVEL=loud ist keine Stufe.\n").await;
}

#[cfg(feature = "manpage")]
#[tokio::test]
async fn a_man_page_failure_translates_the_sentence_and_preserves_the_framed_path() {
    use loomcli_core::{escape, escape_control_characters as shown, nowrap};
    use loomcli_plugins::{manpage::manpage, phrasebooks};
    use std::path::Path;
    struct German;
    impl phrasebooks::Manpage for German {
        fn not_folder(&self, name: &str, folder: &Path) -> Option<String> {
            Some(format!(
                "{}: {} ist kein Ordner.",
                shown(name),
                nowrap(&escape(&shown(&folder.to_string_lossy())))
            ))
        }
    }
    let scratch = support::Scratch::new().unwrap();
    let folder = "man\u{e002} pages";
    let path = scratch.0.join(folder);
    std::fs::write(&path, "a file\n").unwrap();
    let app = Application::new("notes")
        .plugins((
            manpage(),
            german(Phrasebook::new().module(phrasebooks::manpage(German))),
        ))
        .action(|_: Context| async { Ok(()) });
    let fields = MockFields::new()
        .argv(["manpage", "generate", "--out", folder])
        .cwd(&scratch.0);
    check(
        &app,
        fields,
        1,
        &format!("notes: {} ist kein Ordner.\n", path.display()),
    )
    .await;
}

#[cfg(feature = "service")]
#[tokio::test]
async fn a_service_failure_uses_the_phrasebook() {
    use loomcli_core::{Command, escape_control_characters as shown};
    use loomcli_plugins::{phrasebooks, service::service};
    struct German;
    impl phrasebooks::Service for German {
        fn platform(&self, name: &str, platform: &str) -> Option<String> {
            Some(format!(
                "{} kann auf {} keinen Dienst ausführen.",
                shown(name),
                shown(platform)
            ))
        }
    }
    let app = Application::new("notes")
        .plugins((
            service("com.acme.notes", ["serve"]),
            german(Phrasebook::new().module(phrasebooks::service(German))),
        ))
        .command(
            Command::new("serve")
                .description("Serve.")
                .action(|_: Context| async { Ok(()) }),
        );
    check(
        &app,
        MockFields::new()
            .argv(["service", "status"])
            .platform("win32"),
        1,
        "notes kann auf win32 keinen Dienst ausführen.\n",
    )
    .await;
}
