//! Ports `service-system.test.ts`: a system service, under
//! `docs/plugins/service.md#a-system-service`.
//!
//! Every case runs an application on a mock process against a sandbox that stands in for the
//! system's folders, with a scripted user database, account checks, and managers ([`fixture`]). No
//! case needs root, reads the real system folders or the real user database, or starts one of those
//! programs. The cases live in the crate because the sandbox reaches the plugin through a private
//! seam.
//!
//! - The options: they exist only when the author allows a system service, an install needs both,
//!   and the account's name follows its rule.
//! - Root: every child but `status` refuses another user before it reads anything.
//! - The account: each answer of the user database on both platforms.
//! - The author's decision: what the callback receives, each path it returns, and an error.
//! - The checks: the program, the working directory, and the output, in that order, before a write.
//! - The files: the unit's text and mode, the record's place and modes, the output file's owner and
//!   mode, and the folders, each under a strict umask.
//! - The children: the managers' calls, the missing output file, and both results.
//! - The log: the folder `install` prepares, its group and its bits, what it leaves alone, the note
//!   about each log the account cannot keep as set, and the files both results name from the unit.
//! - The sentences: every one that names a `service` Command in the form that works.
//! - Without `--system`: the hint for a system service, and root in another user's home.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

#[cfg(test)]
mod fixture;

use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::{MetadataExt, symlink};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use loomcli_core::{Build, Env, FatalError, Opt, Plugin};
use serde_json::{Value, json};

use self::fixture::{
    Answer, LABEL, Ran, Scenario, SystemBox, application, console, executable, failure, folder,
    gid, lines, mode_of, run_system, running, set_mode, show, uid,
};
use super::account::{Account, account_in_directory, account_in_passwd};
use super::places::system_places;
use super::{ServiceAccount, SystemChoices};
use crate::logging::{FileDestination, LogPlaceChoices, LogPlaceContext, logging};

const INSTALL: [&str; 4] = ["install", "--system", "--account", "svc"];
const AGAIN: &str = "sudo notes service install --system --account svc";
const PLATFORMS: [&str; 2] = ["linux", "darwin"];
/// The `PATH` every call of a system service receives.
const SYSTEM_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin:/opt/tools";

/// Joins the words of a case after another's.
fn with<'a>(words: &[&'a str], more: &[&'a str]) -> Vec<&'a str> {
    [words, more].concat()
}

/// An install that succeeds.
async fn installed(system: &SystemBox, scenario: Scenario) -> Ran {
    let ran = run_system(system, &INSTALL, scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    ran
}

fn unit_text(program: &Path, folder: &Path, output: Option<&Path>) -> String {
    let output = output.map_or_else(String::new, |output| {
        let output = output.display();
        format!("StandardOutput=append:{output}\nStandardError=append:{output}\n")
    });
    format!(
        "[Unit]
Description=Keep notes in sync.
StartLimitIntervalSec=0

[Service]
ExecStart=\"{}\" \"serve\" \"--port\" \"8080\"
User=svc
WorkingDirectory={}
Restart=always
RestartSec=10
SuccessExitStatus=130 143
{output}
[Install]
WantedBy=multi-user.target
",
        program.display(),
        folder.display()
    )
}

fn plist_text(system: &SystemBox, home: &Path) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.acme.notes</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>serve</string>
    <string>--port</string>
    <string>8080</string>
  </array>
  <key>WorkingDirectory</key>
  <string>{}</string>
  <key>UserName</key>
  <string>svc</string>
  <key>InitGroups</key>
  <true/>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>{}</string>
    <key>LOGNAME</key>
    <string>svc</string>
    <key>USER</key>
    <string>svc</string>
  </dict>
</dict>
</plist>
"#,
        system.program.display(),
        system.account_home.display(),
        home.display()
    )
}

/// The scenario whose `system` callback returns `choices`.
fn returning(choices: SystemChoices) -> Scenario {
    Scenario::default().settings(move |service| {
        let choices = choices.clone();
        service.system_with(move |_| {
            let choices = choices.clone();
            Box::pin(async move { Ok(choices) })
        })
    })
}

/// What the `system` callback reads as `program.changeable` for a program.
async fn changeable_of(
    system: &SystemBox,
    program: &[&Path],
    owner: Option<u32>,
) -> Option<PathBuf> {
    let read = Arc::new(Mutex::new(None));
    let seen = Arc::clone(&read);
    let scenario = Scenario::default()
        .program(program.iter().map(|word| word.as_os_str().to_owned()))
        .settings(move |service| {
            let seen = Arc::clone(&seen);
            service.system_with(move |system| {
                *seen.lock().unwrap() = Some(system.program.changeable.map(Path::to_path_buf));
                Box::pin(async { Ok(SystemChoices::new()) })
            })
        });
    let scenario = Scenario {
        owner: owner.unwrap_or(scenario.owner),
        ..scenario
    };
    installed(system, scenario).await;
    read.lock().unwrap().take().expect("the callback ran")
}

/// The user database's entry for an account with other ids than the sandbox's.
fn passwd(name: &str, uid: u32, home: &Path) -> Answer {
    Answer::stdout(format!(
        "{name}:x:{uid}:{}::{}:/bin/sh\n",
        gid(),
        home.display()
    ))
}

/// The long options each child declares with their descriptions, without the formatter's.
fn declared(allowed: bool) -> Vec<(String, Vec<(String, String)>)> {
    let system = SystemBox::linux();
    let mut scenario = Scenario {
        allowed,
        ..Scenario::default()
    };
    let graph = application(&system, &mut scenario).inspect().unwrap();
    let group = graph
        .root
        .children
        .iter()
        .find(|child| child.name.as_deref() == Some("service"))
        .unwrap();
    group
        .children
        .iter()
        .map(|child| {
            let options = child
                .options
                .iter()
                .filter(|option| !matches!(option.name(), "format" | "fields"))
                .map(|option| {
                    let node = serde_json::to_value(option).unwrap();
                    let description = node["description"].as_str().unwrap().to_owned();
                    (option.name().to_owned(), description)
                })
                .collect();
            (child.name.clone().unwrap(), options)
        })
        .collect()
}

#[test]
fn the_options_exist_only_when_the_author_allows_a_system_service() {
    let owned = |options: &[(&str, &str)]| {
        options
            .iter()
            .map(|(name, text)| ((*name).to_owned(), (*text).to_owned()))
            .collect::<Vec<_>>()
    };
    let system = (
        "system",
        "Act on the system service, which starts at boot and runs as a named account.",
    );
    let account = ("account", "The account the system service runs as.");
    let check = (
        "check",
        "Exit with 1 unless the service stays running for three seconds.",
    );
    for (allowed, install, each, status) in [
        (false, vec![], vec![], vec![check]),
        (
            true,
            vec![system, account],
            vec![system],
            vec![check, system],
        ),
    ] {
        let mut expected = vec![("install".to_owned(), owned(&install))];
        for child in ["uninstall", "start", "stop", "restart"] {
            expected.push((child.to_owned(), owned(&each)));
        }
        expected.push(("status".to_owned(), owned(&status)));
        assert_eq!(declared(allowed), expected);
    }
}

#[tokio::test]
async fn an_install_needs_both_options() {
    for words in [vec!["--system"], vec!["--account", "svc"]] {
        let system = SystemBox::linux();
        let ran = run_system(&system, &with(&["install"], &words), Scenario::default()).await;
        assert_eq!(ran.status, 2, "{words:?}");
        assert!(ran.stderr.contains("--account"), "{}", ran.stderr);
        assert!(ran.stderr.contains("--system"), "{}", ran.stderr);
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn an_account_name_no_database_could_hold_is_an_input_error() {
    for name in ["", "-svc", "a/b", "a b", "a\tb", "a\u{7}b"] {
        let system = SystemBox::linux();
        let account = format!("--account={name}");
        let ran = run_system(
            &system,
            &["install", "--system", &account],
            Scenario::default(),
        )
        .await;
        assert_eq!(ran.status, 2, "{name:?}");
        assert!(
            ran.stderr.contains(
                "Option \"--account\": Expected an account name with no \"/\" or space that does not start with \"-\"."
            ),
            "{}",
            ran.stderr
        );
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn every_child_but_status_refuses_another_user_before_it_reads_anything() {
    for child in ["install", "uninstall", "start", "stop", "restart"] {
        let system = SystemBox::linux();
        let words = if child == "install" {
            INSTALL.to_vec()
        } else {
            vec![child, "--system"]
        };
        // A source build shows that the refusal comes before the build check.
        let scenario = Scenario {
            build: Build::Source,
            uid: 501,
            ..Scenario::default()
        };
        assert_eq!(
            run_system(&system, &words, scenario).await,
            failure(&format!(
                "notes cannot {child} a system service without root. Run the command again with sudo."
            ))
        );
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn status_needs_no_root_and_the_platform_check_comes_first() {
    let system = SystemBox::linux();
    let other = || Scenario {
        uid: 501,
        ..Scenario::default()
    };
    let status = run_system(&system, &["status", "--system"], other()).await;
    assert_eq!(status.status, 0);
    let scenario = Scenario {
        platform: Some("win32"),
        ..other()
    };
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(
            "notes cannot run a service on win32. Run it on Linux with systemd or macOS with launchd."
        )
    );
}

#[tokio::test]
async fn a_home_that_is_not_absolute_is_no_failure_because_no_path_comes_from_it() {
    let system = SystemBox::linux();
    let scenario = Scenario {
        home: Some("home".into()),
        ..Scenario::default()
    };
    installed(&system, scenario).await;
}

const MISSING: &str = "There is no account svc that can run a service on this computer. Create the account, or name another one with --account.";

#[tokio::test]
async fn an_account_the_database_does_not_hold_or_gives_no_absolute_home_fails() {
    let cases = [
        ("linux", Answer::code(2)),
        ("linux", Answer::stdout("svc:x:999:986::home:/bin/sh\n")),
        ("linux", Answer::stdout("svc:x:999:986:::/bin/sh\n")),
        ("darwin", Answer::code(56)),
        (
            "darwin",
            Answer::stdout("PrimaryGroupID: 20\nRecordName: svc\nUniqueID: 501\n"),
        ),
    ];
    for (platform, answer) in cases {
        let system = SystemBox::new(platform);
        let scenario = Scenario::default().answer(system.lookup("svc"), answer);
        assert_eq!(
            run_system(&system, &INSTALL, scenario).await,
            failure(MISSING)
        );
        assert_eq!(system.calls(), [system.lookup("svc")]);
        system.assert_nothing_written();
    }
}

#[tokio::test]
async fn a_missing_account_names_the_account_option_as_installed() {
    let system = SystemBox::linux();
    let scenario = Scenario {
        renamed: true,
        ..Scenario::default()
    }
    .answer(system.lookup("svc"), Answer::code(2));
    assert_eq!(
        run_system(
            &system,
            &["install", "--machine", "--as-user", "svc"],
            scenario
        )
        .await,
        failure(&MISSING.replace("--account", "--as-user"))
    );
}

#[tokio::test]
async fn a_suggested_system_command_types_the_installed_options_and_runs() {
    let system = SystemBox::linux();
    let renamed = || Scenario {
        renamed: true,
        ..Scenario::default()
    };
    let install = ["install", "--machine", "--as-user", "svc"];
    let ran = run_system(&system, &install, renamed()).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    // A run of the user's finds the system service installed and names the command that acts on it.
    let other = Scenario {
        uid: 501,
        home: Some(system.account_home.clone()),
        ..renamed()
    };
    let refused = run_system(&system, &["start"], other).await;
    assert!(
        refused
            .stderr
            .contains("Run sudo notes service start --machine."),
        "{}",
        refused.stderr
    );
    let ran = run_system(&system, &["start", "--machine"], renamed()).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
}

#[tokio::test]
async fn another_exit_code_of_the_lookup_names_the_call() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let lookup = system.lookup("svc");
        let scenario = Scenario::default().answer(&lookup, Answer::code(3));
        assert_eq!(
            run_system(&system, &INSTALL, scenario).await,
            failure(&format!(
                "{lookup} exited with 3. Run it as root to see why."
            ))
        );
    }
}

#[tokio::test]
async fn a_program_that_is_no_manager_and_cannot_start_says_what_to_check() {
    for (platform, program) in [
        ("linux", "getent"),
        ("linux", "runuser"),
        ("darwin", "dscl"),
        ("darwin", "sudo"),
    ] {
        let system = SystemBox::new(platform);
        let scenario = Scenario {
            missing: vec![program],
            ..Scenario::default()
        };
        assert_eq!(
            run_system(&system, &INSTALL, scenario).await,
            failure(&format!(
                "notes cannot start {program}. Check that it is installed and that root can run it, then run the command again."
            ))
        );
        system.assert_nothing_written();
    }
}

#[test]
fn an_account_is_named_as_the_database_names_it_with_its_ids_and_home() {
    let account = |name: &str, uid, gid, home: &str| {
        Some(Account {
            facts: ServiceAccount {
                name: name.to_owned(),
                home: home.into(),
            },
            uid,
            gid,
        })
    };
    assert_eq!(
        account_in_passwd(b"svc:x:999:986:Notes:/var/lib/svc:/bin/sh\n"),
        account("svc", 999, 986, "/var/lib/svc")
    );
    assert_eq!(
        account_in_directory(b"NFSHomeDirectory:\n /Users/Notes Service\nPrimaryGroupID: 20\nRecordName: notes.svc svc\nUniqueID: 501\n"),
        account("notes.svc", 501, 20, "/Users/Notes Service")
    );
    // As macOS stores root and nobody.
    assert_eq!(
        account_in_directory(b"NFSHomeDirectory: /var/root /private/var/root\nPrimaryGroupID: 0\nRecordName:\n root\n BUILTIN\\Local System\nUniqueID: 0\n"),
        account("root", 0, 0, "/var/root")
    );
    assert_eq!(
        account_in_directory(
            b"NFSHomeDirectory: /var/empty\nPrimaryGroupID: -2\nRecordName: nobody\nUniqueID: -2\n"
        ),
        account("nobody", 4_294_967_294, 4_294_967_294, "/var/empty")
    );
}

#[tokio::test]
async fn an_account_home_outside_utf8_keeps_its_bytes_and_cannot_be_named_by_the_unit() {
    let home = OsString::from_vec(b"/srv/home-\xFF".to_vec());
    let read = account_in_passwd(b"svc:x:999:986::/srv/home-\xFF:/bin/sh\n").unwrap();
    assert_eq!(read.facts.home, PathBuf::from(home));
    let system = SystemBox::linux();
    let scenario = Scenario::default().answer(
        system.lookup("svc"),
        Answer::stdout(b"svc:x:999:986::/srv/home-\xFF:/bin/sh\n".to_vec()),
    );
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(
            "notes cannot use /srv/home-\\xFF, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again."
        )
    );
    system.assert_nothing_written();
}

/// What Loom chose, as the `system` callback read it.
#[derive(Clone, Debug, PartialEq)]
struct Chosen {
    uid: Option<u32>,
    program: PathBuf,
    changeable: Option<PathBuf>,
    output: Option<PathBuf>,
    working_directory: PathBuf,
}

/// What a callback of the decision cases received.
#[derive(Clone, Debug, PartialEq)]
struct Received {
    account: Option<ServiceAccount>,
    /// `--account`, `--data`, and `--system`, read by name.
    options: (Option<String>, Option<String>, bool),
    chosen: Option<Chosen>,
}

#[tokio::test]
async fn the_callbacks_receive_the_account_the_options_and_the_paths_loom_chose() {
    let system = SystemBox::linux();
    // An option another plugin adds to `service install`, as an author adds one of their own.
    let data = Plugin::new("@fixture/data").on_command_attach(|command| {
        if command.path() == ["service", "install"] {
            command.option("data", Opt::string())?;
        }
        Ok(())
    });
    let received = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&received);
    let scenario = Scenario {
        plugins: vec![data.into()],
        ..Scenario::default()
    }
    .settings(move |service| {
        let (decided, set) = (Arc::clone(&seen), Arc::clone(&seen));
        service
            .output("logs/notes.log")
            .system_with(move |system| {
                let decided = Arc::clone(&decided);
                Box::pin(async move {
                    decided.lock().unwrap().push(Received {
                        account: Some(system.account.clone()),
                        options: (
                            system.options.option("account")?,
                            system.options.option("data")?,
                            system.options.option("system")?,
                        ),
                        chosen: Some(Chosen {
                            uid: system.host.uid,
                            program: system.program.path.to_path_buf(),
                            changeable: system.program.changeable.map(Path::to_path_buf),
                            output: system.output.map(Path::to_path_buf),
                            working_directory: system.working_directory.to_path_buf(),
                        }),
                    });
                    Ok(SystemChoices::new())
                })
            })
            .environment(move |_, context| {
                set.lock().unwrap().push(Received {
                    account: context.account.cloned(),
                    options: (
                        context.options.option("account")?,
                        context.options.option("data")?,
                        context.options.option("system")?,
                    ),
                    chosen: None,
                });
                Ok(Env::new())
            })
    });
    let words = with(&INSTALL, &["--data", "/srv/data"]);
    let ran = run_system(&system, &words, scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    let decision = Received {
        account: Some(ServiceAccount {
            name: "svc".to_owned(),
            home: system.account_home.clone(),
        }),
        options: (Some("svc".to_owned()), Some("/srv/data".to_owned()), true),
        chosen: Some(Chosen {
            uid: Some(0),
            program: system.program.clone(),
            changeable: None,
            output: Some(system.log.clone()),
            working_directory: system.account_home.clone(),
        }),
    };
    let environment = Received {
        chosen: None,
        ..decision.clone()
    };
    assert_eq!(*received.lock().unwrap(), [decision, environment]);
}

/// The state read of the user's own unit.
fn user_show() -> String {
    show(&format!("{LABEL}.service")).replace("systemctl", "systemctl --user")
}

#[tokio::test]
async fn the_system_callback_decides_a_system_install_alone_and_a_user_environment_has_no_account()
{
    let system = SystemBox::linux();
    let asked = Arc::new(AtomicUsize::new(0));
    let environment = Arc::new(Mutex::new(Vec::new()));
    let scenario = || {
        let (asked, environment) = (Arc::clone(&asked), Arc::clone(&environment));
        Scenario::default().settings(move |service| {
            let (asked, environment) = (Arc::clone(&asked), Arc::clone(&environment));
            service
                .system_with(move |_| {
                    asked.fetch_add(1, Ordering::Relaxed);
                    Box::pin(async { Ok(SystemChoices::new()) })
                })
                .environment(move |_, context| {
                    let named = context.options.option::<bool>("system")?;
                    environment
                        .lock()
                        .unwrap()
                        .push((context.account.is_some(), named));
                    Ok(Env::new())
                })
        })
    };
    let user = Scenario {
        uid: uid(),
        ..scenario().answer(user_show(), running("linux"))
    };
    let ran = run_system(&system, &["install"], user).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert_eq!(*environment.lock().unwrap(), [(false, false)]);
    assert_eq!(asked.load(Ordering::Relaxed), 0);
    installed(&system, scenario()).await;
    assert_eq!(asked.load(Ordering::Relaxed), 1);
    for child in ["start", "stop", "restart", "status", "uninstall"] {
        let ran = run_system(&system, &[child, "--system"], scenario()).await;
        assert_eq!(ran.status, 0, "{child}: {}", ran.stderr);
    }
    assert_eq!(asked.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn an_environment_callback_reads_an_option_with_no_system_service_allowed() {
    let system = SystemBox::linux();
    let data = Plugin::new("@fixture/data").on_command_attach(|command| {
        if command.path() == ["service", "install"] {
            command.option("data", Opt::string())?;
        }
        Ok(())
    });
    let scenario = Scenario {
        allowed: false,
        plugins: vec![data.into()],
        uid: uid(),
        ..Scenario::default()
    }
    .answer(user_show(), running("linux"))
    .settings(|service| {
        service.environment(|_, context| {
            let data = context.options.option::<Option<String>>("data")?;
            Ok(Env::from([("DATA".to_owned(), data.unwrap_or_default())]))
        })
    });
    let ran = run_system(&system, &["install", "--data", "/srv/data"], scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    let unit = fs::read_to_string(&system.user_unit).unwrap();
    assert!(
        unit.contains("\nEnvironment=\"DATA=/srv/data\"\n"),
        "{unit}"
    );
}

#[tokio::test]
async fn the_choices_replace_the_output_the_working_directory_and_every_word_of_the_program() {
    let system = SystemBox::linux();
    let output = folder(system.root.join("srv")).join("notes/out.log");
    let program = executable(system.root.join("opt/notes"));
    let work = folder(system.root.join("srv/work"));
    let choices = SystemChoices::new()
        .output(&output)
        .program(&program)
        .working_directory(&work);
    let scenario = returning(choices).program([
        system.program.clone().into_os_string(),
        "/opt/main.js".into(),
    ]);
    installed(&system, scenario).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        unit_text(&program, &work, Some(&output))
    );
    assert!(output.is_file());
    // The home answers Loom's own choice, then the returned paths are checked.
    assert_eq!(
        system.calls()[1..4],
        [
            system.asks("-x", &system.account_home),
            system.asks("-x", &program),
            system.asks("-x", &work),
        ]
    );
}

#[tokio::test]
async fn default_choices_keep_every_path_loom_chose() {
    let system = SystemBox::linux();
    installed(&system, returning(SystemChoices::default())).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        unit_text(&system.program, &system.account_home, None)
    );
}

#[tokio::test]
async fn an_error_of_the_system_callback_stops_the_install_with_nothing_written() {
    let system = SystemBox::linux();
    let sentence = "notes runs as root only from /usr/local/bin.";
    let scenario = Scenario::default().settings(move |service| {
        service
            .output("notes.log")
            .system_with(move |_| Box::pin(async move { Err(FatalError::new(sentence).into()) }))
    });
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(sentence)
    );
    system.assert_nothing_written();
}

#[tokio::test]
async fn the_walk_names_the_first_folder_or_file_its_group_or_others_can_write() {
    let system = SystemBox::linux();
    let program = system.program.as_path();
    assert_eq!(changeable_of(&system, &[program], None).await, None);
    set_mode(program, 0o775);
    assert_eq!(
        changeable_of(&system, &[program], None).await.as_deref(),
        Some(program)
    );
    let above = system.root.join("usr/local");
    set_mode(&above, 0o757);
    assert_eq!(changeable_of(&system, &[program], None).await, Some(above));
    // The first folder another account owns.
    assert_eq!(
        changeable_of(&system, &[program], Some(uid() + 1)).await,
        Some(system.root.clone())
    );
}

#[tokio::test]
async fn the_walk_counts_the_folders_a_link_leads_through_and_not_the_link() {
    let system = SystemBox::linux();
    let target = executable(system.root.join("home/me/app/notes"));
    let bin = system.root.join("usr/local/bin");
    let relative = bin.join("linked");
    symlink("../../../home/me/app/notes", &relative).unwrap();
    assert_eq!(changeable_of(&system, &[&relative], None).await, None);
    set_mode(&system.home, 0o777);
    let absolute = bin.join("absolute");
    symlink(target, &absolute).unwrap();
    for link in [relative, absolute] {
        assert_eq!(
            changeable_of(&system, &[&link], None).await,
            Some(system.home.clone())
        );
    }
}

#[tokio::test]
async fn the_walk_reads_a_later_word_that_is_an_absolute_path() {
    let system = SystemBox::linux();
    let script = executable(system.root.join("opt/app/main.js"));
    let above = script.parent().unwrap();
    set_mode(above, 0o777);
    let program = [system.program.as_path(), Path::new("--flag"), &script];
    assert_eq!(
        changeable_of(&system, &program, None).await.as_deref(),
        Some(above)
    );
}

fn cannot_run(path: &Path) -> Ran {
    failure(&format!(
        "svc cannot run {}. Install notes in a folder every account can open, such as /usr/local/bin, then run the command again.",
        path.display()
    ))
}

#[tokio::test]
async fn a_program_the_account_cannot_run_fails_before_a_write() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let scenario = Scenario::default()
            .answer(system.asks("-x", &system.program), Answer::code(1))
            .output("notes.log");
        assert_eq!(
            run_system(&system, &INSTALL, scenario).await,
            cannot_run(&system.program)
        );
        system.assert_nothing_written();
    }
}

#[tokio::test]
async fn a_script_a_runtime_runs_is_read_and_a_word_that_is_no_path_is_not_asked_about() {
    let system = SystemBox::linux();
    let script = system.root.join("opt/main.js");
    let scenario = Scenario::default()
        .answer(system.asks("-r", &script), Answer::code(1))
        .program([
            system.program.clone().into_os_string(),
            "--flag".into(),
            script.clone().into(),
        ]);
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        cannot_run(&script)
    );
    assert_eq!(
        system.calls()[1..],
        [
            system.asks("-x", &system.account_home),
            system.asks("-x", &system.program),
            system.asks("-r", &script),
        ]
    );
}

#[tokio::test]
async fn a_check_receives_path_alone() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let scenario = Scenario {
            env: vec![("DEPLOY_TOKEN", "s3cret".into())],
            ..Scenario::default()
        };
        installed(&system, scenario).await;
        let checks: Vec<Env> = system
            .records()
            .into_iter()
            .filter(|call| call.words.starts_with("runuser ") || call.words.starts_with("sudo "))
            .map(|call| call.env)
            .collect();
        let path = Env::from([("PATH".to_owned(), SYSTEM_PATH.to_owned())]);
        assert_eq!(checks, [path.clone(), path]);
    }
}

#[tokio::test]
async fn another_exit_code_of_a_check_names_the_whole_call() {
    let system = SystemBox::linux();
    let call = system.asks("-x", &system.program);
    let scenario = Scenario::default().answer(&call, Answer::code(126));
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(&format!(
            "{call} exited with 126. Run it as root to see why."
        ))
    );
}

const ROOT_INSTALL: [&str; 4] = ["install", "--system", "--account", "root"];

#[tokio::test]
async fn a_root_service_whose_program_others_can_change_installs_with_a_note() {
    let system = SystemBox::linux();
    let above = system.root.join("usr/local");
    set_mode(&above, 0o775);
    let root = || passwd("root", 0, &system.account_home);
    let scenario = Scenario::default().answer("getent passwd root", root());
    let ran = run_system(&system, &ROOT_INSTALL, scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert_eq!(
        ran.stdout,
        format!(
            "Installed com.acme.notes and started it (pid 4120).
  unit     {} (written)
  account  root
  note     An account other than root can change {}, so it can run a program of its own as root through com.acme.notes. Install notes in a folder that root alone can change, such as /usr/local/bin, then run sudo notes service install --system --account root again.
  next     Run notes service status --system to check on it.
",
            system.unit.display(),
            above.display()
        )
    );
    // The note judges the program the author returned, and another account gets none.
    let program = executable(system.root.join("opt/notes"));
    let returned = run_system(
        &system,
        &ROOT_INSTALL,
        returning(SystemChoices::new().program(program)).answer("getent passwd root", root()),
    )
    .await;
    assert_eq!(returned.status, 0, "{}", returned.stderr);
    assert!(!returned.stdout.contains("  note "), "{}", returned.stdout);
    let svc = passwd("svc", 999, &system.account_home);
    let other = installed(
        &system,
        Scenario::default().answer("getent passwd svc", svc),
    )
    .await;
    assert!(!other.stdout.contains("  note "), "{}", other.stdout);
}

#[tokio::test]
async fn an_account_with_user_id_0_under_another_name_gets_the_note() {
    let system = SystemBox::linux();
    let above = system.root.join("usr/local");
    set_mode(&above, 0o775);
    let toor = passwd("toor", 0, &system.account_home);
    let ran = run_system(
        &system,
        &["install", "--system", "--account", "toor"],
        Scenario::default().answer("getent passwd toor", toor),
    )
    .await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    let note = format!(
        "  note     An account other than root can change {}, ",
        above.display()
    );
    assert!(ran.stdout.contains(&note), "{}", ran.stdout);
}

#[tokio::test]
async fn the_working_directory_is_the_root_when_the_account_cannot_open_its_home() {
    let system = SystemBox::linux();
    let closed = system.asks("-x", &system.account_home);
    installed(&system, Scenario::default().answer(closed, Answer::code(1))).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        unit_text(&system.program, Path::new("/"), None)
    );
}

#[tokio::test]
async fn a_returned_working_directory_the_account_cannot_open_fails() {
    let system = SystemBox::linux();
    let closed = system.asks("-x", Path::new("/srv/notes"));
    let scenario = Scenario::default()
        .answer(closed, Answer::code(1))
        .settings(|service| {
            service.output("notes.log").system_with(|_| {
                Box::pin(async { Ok(SystemChoices::new().working_directory("/srv/notes")) })
            })
        });
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(
            "svc cannot open /srv/notes, which com.acme.notes runs from. Give svc access to that folder, then run the command again."
        )
    );
    system.assert_nothing_written();
}

/// Set in the process that runs [`the_files_hold_their_modes`] under a strict umask.
const STRICT_UMASK: &str = "LOOM_TEST_STRICT_UMASK";

/// The files a system install leaves, whose modes no umask decides. It runs under the umask of the
/// test process, and under 777 through [`the_files_hold_their_modes_under_a_strict_umask`].
#[tokio::test]
async fn the_files_hold_their_modes() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        installed(&system, Scenario::default().output("logs/notes.log")).await;
        let log = fs::metadata(&system.log).unwrap();
        assert_eq!((log.uid(), log.gid()), (uid(), gid()));
        assert_eq!(mode_of(&system.log), 0o600);
        assert_eq!(mode_of(system.log.parent().unwrap()), 0o755);
        assert_eq!(mode_of(&system.unit), 0o644);
        assert_eq!(mode_of(&system.record), 0o600);
        for above in system.record.ancestors().skip(1) {
            if above == system.root {
                break;
            }
            assert_eq!(mode_of(above), 0o755, "{}", above.display());
        }
    }
    if std::env::var_os(STRICT_UMASK).is_some() {
        println!("UMASK:held");
    }
}

// The umask belongs to the whole process, so this binary starts again under a shell that sets it.
// One that takes every bit away shows that each mode is set and none is left to the umask.
#[test]
fn the_files_hold_their_modes_under_a_strict_umask() {
    // The folder that holds every sandbox exists before the child needs it.
    drop(SystemBox::linux());
    let child = std::process::Command::new("/bin/sh")
        .args(["-c", "umask 777 && exec \"$@\"", "sh"])
        .arg(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "service::system_tests::the_files_hold_their_modes",
            "--nocapture",
        ])
        .env(STRICT_UMASK, "1")
        .output()
        .unwrap();
    assert!(child.status.success(), "{child:?}");
    assert!(
        String::from_utf8_lossy(&child.stdout).contains("UMASK:held"),
        "{child:?}"
    );
}

fn logged() -> Scenario {
    Scenario::default().output("logs/notes.log")
}

#[tokio::test]
async fn a_missing_output_is_created_again_and_an_existing_one_keeps_its_text() {
    let system = SystemBox::linux();
    installed(&system, logged()).await;
    fs::write(&system.log, "kept\n").unwrap();
    let second = installed(&system, logged()).await;
    assert_eq!(
        lines(&second.stderr),
        [format!("{} is unchanged.", system.unit.display())]
    );
    assert_eq!(fs::read_to_string(&system.log).unwrap(), "kept\n");
    fs::remove_file(&system.log).unwrap();
    installed(&system, logged()).await;
    assert_eq!(fs::read_to_string(&system.log).unwrap(), "");
    assert_eq!(mode_of(&system.log), 0o600);
}

fn not_owned(system: &SystemBox) -> String {
    format!(
        "{} is not a file that svc owns. Remove it, then run the command again.",
        system.log.display()
    )
}

fn changeable_folder(folder: &Path) -> String {
    format!(
        "notes cannot keep its service output in {}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.",
        folder.display()
    )
}

/// Puts something at the output's path or above it, and answers the sentence that refuses it.
type Occupy = fn(&SystemBox) -> String;

#[tokio::test]
async fn an_output_root_cannot_keep_for_the_account_fails_before_the_unit_is_written() {
    let refusals: [Occupy; 5] = [
        |system| {
            symlink(system.root.join("gone"), system.log.parent().unwrap()).unwrap();
            format!(
                "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.",
                system.log.display()
            )
        },
        |system| {
            let above = folder(system.log.parent().unwrap());
            set_mode(&above, 0o777);
            changeable_folder(&above)
        },
        |system| {
            let elsewhere = system.root.join("elsewhere");
            fs::write(&elsewhere, "").unwrap();
            folder(system.log.parent().unwrap());
            symlink(elsewhere, &system.log).unwrap();
            not_owned(system)
        },
        |system| {
            folder(&system.log);
            not_owned(system)
        },
        |system| {
            let blocked = system.log.parent().unwrap();
            fs::write(blocked, "").unwrap();
            set_mode(blocked, 0o644);
            format!(
                "Cannot create the service output folder {} because a file sits where a folder is needed. Remove or rename the file, then run {AGAIN} again.",
                blocked.display()
            )
        },
    ];
    for occupy in refusals {
        let system = SystemBox::linux();
        let sentence = occupy(&system);
        assert_eq!(
            run_system(&system, &INSTALL, logged()).await,
            failure(&sentence)
        );
        assert!(!system.unit.exists());
        assert!(!system.record.exists());
    }
}

#[tokio::test]
async fn an_output_folder_it_cannot_create_names_the_step() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    set_mode(&system.logs, 0o555);
    let ran = run_system(&system, &INSTALL, logged()).await;
    set_mode(&system.logs, 0o755);
    assert_eq!(
        ran,
        failure(&format!(
            "Cannot create the service output folder {} because you do not have permission to write or search there. Make the location writable and searchable, then run {AGAIN} again.",
            system.log.parent().unwrap().display()
        ))
    );
    assert!(!system.unit.exists());
}

#[tokio::test]
async fn another_accounts_output_file_fails() {
    let system = SystemBox::linux();
    folder(system.log.parent().unwrap());
    fs::write(&system.log, "").unwrap();
    let other = passwd("svc", uid() + 1, &system.account_home);
    let scenario = logged().answer(system.lookup("svc"), other);
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(&not_owned(&system))
    );
}

#[tokio::test]
async fn an_output_file_it_cannot_give_to_the_account_is_removed_again() {
    // Only root gives a file away, so a test user's own failure stands in for one of root's.
    let is_root = uid() == 0;
    let system = SystemBox::linux();
    let other = passwd("svc", uid() + 1, &system.account_home);
    let scenario = logged().answer(system.lookup("svc"), other);
    let ran = run_system(&system, &INSTALL, scenario).await;
    assert_eq!(ran.status, u8::from(!is_root));
    assert!(system.log.parent().unwrap().is_dir());
    assert_eq!(system.log.exists(), is_root);
    assert_eq!(system.unit.exists(), is_root);
}

#[tokio::test]
async fn the_log_folder_passes_above_the_folder_of_the_file_and_not_as_that_folder() {
    let system = SystemBox::linux();
    set_mode(&system.logs, 0o775);
    installed(&system, logged()).await;
    let direct = system.logs.join("notes.log");
    let scenario = Scenario::default().output(direct.to_str().unwrap());
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(&changeable_folder(&system.logs))
    );
}

#[tokio::test]
async fn a_folder_a_link_leads_to_is_judged_where_it_leads() {
    let system = SystemBox::linux();
    let target = folder(system.root.join("data/open"));
    set_mode(&target, 0o777);
    symlink(&target, system.root.join("linked")).unwrap();
    let output = system.root.join("linked/deep/notes.log");
    let scenario = Scenario::default().output(output.to_str().unwrap());
    assert_eq!(
        run_system(&system, &INSTALL, scenario).await,
        failure(&changeable_folder(&target))
    );
    assert!(!target.join("deep").exists());
}

#[tokio::test]
async fn on_linux_the_unit_names_the_account_and_is_reloaded_enabled_and_restarted() {
    let system = SystemBox::linux();
    let ran = installed(&system, Scenario::default().output("notes.log")).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        unit_text(&system.program, &system.account_home, Some(&system.log))
    );
    assert_eq!(mode_of(&system.unit), 0o644);
    assert_eq!(
        system.calls(),
        [
            "getent passwd svc".to_owned(),
            system.asks("-x", &system.account_home),
            system.asks("-x", &system.program),
            "systemctl daemon-reload".to_owned(),
            "systemctl enable com.acme.notes.service".to_owned(),
            "systemctl restart com.acme.notes.service".to_owned(),
            system.show.clone(),
            system.show.clone(),
        ]
    );
    for call in system.records() {
        assert_eq!(call.env["PATH"], SYSTEM_PATH);
    }
    let unit = system.unit.display();
    assert_eq!(lines(&ran.stderr), [format!("Wrote {unit}.")]);
    assert_eq!(
        ran.stdout,
        format!(
            "Installed com.acme.notes and started it (pid 4120).
  unit     {unit} (written)
  account  svc
  output   {}
  next     Run notes service status --system to check on it.
",
            system.log.display()
        )
    );
    let record: Value = serde_json::from_slice(&fs::read(&system.record).unwrap()).unwrap();
    assert_eq!(record["files"][0]["path"], json!(system.unit));
    assert!(!system.account_home.join(".local").exists());
    assert!(!system.home.join(".local").exists());
}

#[tokio::test]
async fn on_darwin_the_plist_names_the_account_and_is_enabled_unloaded_and_bootstrapped() {
    let system = SystemBox::new("darwin");
    installed(&system, Scenario::default()).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        plist_text(&system, &system.account_home)
    );
    assert_eq!(mode_of(&system.unit), 0o644);
    assert_eq!(
        system.calls(),
        [
            "dscl . -read /Users/svc RecordName UniqueID PrimaryGroupID NFSHomeDirectory"
                .to_owned(),
            system.asks("-x", &system.account_home),
            system.asks("-x", &system.program),
            "launchctl enable system/com.acme.notes".to_owned(),
            "launchctl bootout system/com.acme.notes".to_owned(),
            system.show.clone(),
            format!("launchctl bootstrap system {}", system.unit.display()),
            system.show.clone(),
            system.show.clone(),
        ]
    );
}

#[tokio::test]
async fn on_darwin_a_login_variable_the_author_returns_wins() {
    let system = SystemBox::new("darwin");
    let scenario = Scenario::default().settings(|service| {
        service.environment(|_, _| Ok(Env::from([("HOME".to_owned(), "/srv/home".to_owned())])))
    });
    installed(&system, scenario).await;
    assert_eq!(
        fs::read_to_string(&system.unit).unwrap(),
        plist_text(&system, Path::new("/srv/home"))
    );
}

#[tokio::test]
async fn an_unchanged_install_sets_the_mode_again() {
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    set_mode(&system.unit, 0o600);
    let ran = installed(&system, Scenario::default()).await;
    assert_eq!(
        lines(&ran.stderr),
        [format!("{} is unchanged.", system.unit.display())]
    );
    assert_eq!(mode_of(&system.unit), 0o644);
}

#[tokio::test]
async fn an_install_after_the_label_changed_stops_the_earlier_unit_once_the_checks_pass() {
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    let renamed = || Scenario {
        label: "com.acme.renamed",
        ..Scenario::default()
    };
    let refused = renamed().answer(system.asks("-x", &system.program), Answer::code(1));
    assert_eq!(run_system(&system, &INSTALL, refused).await.status, 1);
    assert!(
        !system
            .calls()
            .iter()
            .any(|call| call.starts_with("systemctl"))
    );
    let state = show("com.acme.renamed.service");
    installed(&system, renamed().answer(state, running("linux"))).await;
    let calls = system.calls();
    for verb in ["stop", "disable"] {
        assert!(calls.contains(&format!("systemctl {verb} com.acme.notes.service")));
    }
    assert!(!system.unit.exists());
}

#[tokio::test]
async fn the_json_result_places_the_account_after_the_unit() {
    let system = SystemBox::linux();
    let words = with(&INSTALL, &["--format", "json"]);
    let ran = run_system(&system, &words, Scenario::default()).await;
    let result: Value = serde_json::from_str(&ran.stdout).unwrap();
    // The members are compared as text, whose order is the result's.
    assert_eq!(
        result.to_string(),
        json!({
            "label": LABEL,
            "unit": system.unit,
            "account": "svc",
            "manager": "systemd",
            "written": true,
            "start": "now",
            "running": true,
            "pid": 4120,
            "notes": [],
            "statusCommand": "notes service status --system",
        })
        .to_string()
    );
}

#[tokio::test]
async fn at_v_each_read_and_check_is_named_and_the_output_file_is_recorded() {
    let system = SystemBox::linux();
    let words = with(&INSTALL, &["-v"]);
    let ran = run_system(&system, &words, Scenario::default().output("notes.log")).await;
    let program = system.asks("-x", &system.program);
    for line in [
        "Ran getent passwd svc.".to_owned(),
        format!("Ran {program}."),
        "Program run.".to_owned(),
    ] {
        assert!(ran.stderr.contains(&line), "{line}: {}", ran.stderr);
    }
    let written = format!("File written. path={}", system.log.display());
    assert_eq!(ran.stderr.matches(&written).count(), 1, "{}", ran.stderr);
    assert!(!ran.stderr.contains("loginctl"));
}

#[tokio::test]
async fn on_linux_the_children_call_the_system_manager() {
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    for (child, line) in [
        ("start", "Started com.acme.notes (pid 4120)."),
        ("restart", "Restarted com.acme.notes (pid 4120)."),
    ] {
        let ran = run_system(&system, &[child, "--system"], Scenario::default()).await;
        assert_eq!(lines(&ran.stderr), [line]);
        assert_eq!(
            system.calls(),
            [
                format!("systemctl {child} com.acme.notes.service"),
                system.show.clone(),
                system.show.clone(),
            ]
        );
    }
    run_system(&system, &["stop", "--system"], Scenario::default()).await;
    assert_eq!(system.calls(), ["systemctl stop com.acme.notes.service"]);
    let removed = run_system(&system, &["uninstall", "--system"], Scenario::default()).await;
    assert_eq!(
        lines(&removed.stderr),
        [format!("Removed {}.", system.unit.display())]
    );
    assert_eq!(
        system.calls(),
        [
            "systemctl stop com.acme.notes.service",
            "systemctl disable com.acme.notes.service",
            "systemctl daemon-reload",
        ]
    );
    assert!(!system.unit.exists());
    assert!(!system.record.exists());
}

#[tokio::test]
async fn on_darwin_the_children_enable_a_stopped_service_and_only_kick_a_loaded_one() {
    let system = SystemBox::new("darwin");
    installed(&system, Scenario::default()).await;
    for child in ["start", "restart"] {
        let stopped =
            Scenario::default().answers(&system.show, vec![Answer::code(113), running("darwin")]);
        let ran = run_system(&system, &[child, "--system"], stopped).await;
        assert_eq!(ran.status, 0, "{}", ran.stderr);
        assert_eq!(
            system.calls()[..3],
            [
                system.show.clone(),
                "launchctl enable system/com.acme.notes".to_owned(),
                format!("launchctl bootstrap system {}", system.unit.display()),
            ]
        );
    }
    run_system(&system, &["restart", "--system"], Scenario::default()).await;
    assert_eq!(
        system.calls()[..2],
        [
            system.show.clone(),
            "launchctl kickstart -k system/com.acme.notes".to_owned(),
        ]
    );
    let gone = || Scenario::default().answer(&system.show, Answer::code(113));
    run_system(&system, &["stop", "--system"], gone()).await;
    assert_eq!(
        system.calls(),
        [
            "launchctl bootout system/com.acme.notes",
            system.show.as_str(),
        ]
    );
    let removed = run_system(&system, &["uninstall", "--system"], gone()).await;
    assert_eq!(
        lines(&removed.stderr),
        [format!("Removed {}.", system.unit.display())]
    );
}

#[tokio::test]
async fn start_and_restart_fail_before_the_manager_when_the_output_file_is_gone() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        installed(&system, Scenario::default().output("notes.log")).await;
        fs::remove_file(&system.log).unwrap();
        for child in ["start", "restart"] {
            // The setting has changed since, and the unit file still says where the output goes.
            assert_eq!(
                run_system(&system, &[child, "--system"], Scenario::default()).await,
                failure(&format!(
                    "{} is missing, and only install creates it. Run {AGAIN}.",
                    system.log.display()
                ))
            );
            assert_eq!(system.calls(), Vec::<String>::new());
        }
    }
}

#[tokio::test]
async fn status_reads_the_account_and_the_output_from_the_unit() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let name = "100% & \"notes\".log";
        installed(&system, Scenario::default().output(name)).await;
        let log = system.log.with_file_name(name);
        // Neither the settings nor the options of this run name the account or the output.
        let other = || Scenario {
            uid: 501,
            ..Scenario::default()
        };
        assert_eq!(
            run_system(&system, &["status", "--system"], other()).await,
            Ran {
                status: 0,
                stderr: String::new(),
                stdout: format!(
                    "com.acme.notes: running (pid 4120)
  unit     {}
  account  svc
  output   {}
",
                    system.unit.display(),
                    log.display()
                ),
            }
        );
        assert_eq!(system.calls(), [system.show.as_str()]);
        let ran = run_system(
            &system,
            &["status", "--system", "--format", "json"],
            other(),
        )
        .await;
        let status: Value = serde_json::from_str(&ran.stdout).unwrap();
        let members: Vec<&String> = status.as_object().unwrap().keys().take(3).collect();
        assert_eq!(members, ["label", "unit", "account"]);
        assert_eq!(status["account"], "svc");
        assert_eq!(status["notes"], json!([]));
        assert_eq!(status["output"], json!({ "path": log, "exists": true }));
    }
}

/// Rewrites the installed unit as an editor or a formatter can, without changing a value.
fn reformat(system: &SystemBox) {
    let text = fs::read_to_string(&system.unit).unwrap();
    let lines = text.lines().map(|line| {
        if system.platform == "linux" {
            return line.split_once('=').map_or_else(
                || line.to_owned(),
                |(name, value)| format!("  {name} = {value} "),
            );
        }
        let words = line.trim_start_matches(' ');
        "\t".repeat((line.len() - words.len()) / 2) + words
    });
    fs::write(&system.unit, lines.collect::<Vec<_>>().join("\n") + "\n").unwrap();
}

#[tokio::test]
async fn status_and_start_read_a_unit_an_editor_formatted() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        // Variables that share a name with a key of the plist, which holds them before its output.
        let scenario = Scenario::default().settings(|service| {
            service.output("notes.log").environment(|_, _| {
                Ok(Env::from([
                    ("StandardOutPath".to_owned(), "/srv/other.log".to_owned()),
                    ("UserName".to_owned(), "other".to_owned()),
                ]))
            })
        });
        installed(&system, scenario).await;
        reformat(&system);
        let console = Scenario {
            logging: console(),
            ..Scenario::default()
        };
        let status = run_system(&system, &["status", "--system"], console).await;
        assert_eq!(
            status.stdout,
            format!(
                "com.acme.notes: running (pid 4120)
  unit     {}
  account  svc
  output   {}
",
                system.unit.display(),
                system.log.display()
            )
        );
        fs::remove_file(&system.log).unwrap();
        assert_eq!(
            run_system(&system, &["start", "--system"], Scenario::default()).await,
            failure(&format!(
                "{} is missing, and only install creates it. Run {AGAIN}.",
                system.log.display()
            ))
        );
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn status_reads_the_last_assignment_of_a_directive() {
    let system = SystemBox::linux();
    let unit =
        "[Service]\nUser=svc\nUser=other\nStandardOutput=append:/a.log\nStandardOutput=journal\n";
    fs::write(&system.unit, unit).unwrap();
    let status = run_system(&system, &["status", "--system"], Scenario::default()).await;
    assert_eq!(
        status.stdout,
        format!(
            "com.acme.notes: running (pid 4120)\n  unit     {}\n  account  other\n",
            system.unit.display()
        )
    );
    fs::write(&system.unit, "[Service]\nUser=svc\nUser=\n").unwrap();
    let status = run_system(&system, &["status", "--system"], Scenario::default()).await;
    assert_eq!(
        status.stdout,
        format!(
            "com.acme.notes: running (pid 4120)\n  unit  {}\n",
            system.unit.display()
        )
    );
}

#[tokio::test]
async fn status_reads_the_directives_of_the_service_sections_alone() {
    let system = SystemBox::linux();
    let service = "[Service]\nUser=svc\nStandardOutput=append:/a.log\n";
    let appended = " [Install] \nUser=root\nStandardOutput=append:/b.log\n";
    for (unit, account) in [
        (format!("{service}{appended}"), "svc"),
        (
            format!("{service}{appended}[Service]\nUser=other\n"),
            "other",
        ),
    ] {
        fs::write(&system.unit, unit).unwrap();
        let words = ["status", "--system", "--format", "json"];
        let ran = run_system(&system, &words, Scenario::default()).await;
        let status: Value = serde_json::from_str(&ran.stdout).unwrap();
        assert_eq!(status["account"], account);
        assert_eq!(status["output"]["path"], "/a.log");
    }
}

#[tokio::test]
async fn status_says_nothing_of_a_unit_it_cannot_read() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    set_mode(&system.unit, 0o000);
    let console = Scenario {
        logging: console(),
        ..Scenario::default()
    };
    let status = run_system(&system, &["status", "--system"], console).await;
    assert_eq!(
        status.stdout,
        format!(
            "com.acme.notes: running (pid 4120)\n  unit  {}\n",
            system.unit.display()
        )
    );
}

#[tokio::test]
async fn status_leaves_out_what_a_unit_does_not_name() {
    let system = SystemBox::linux();
    fs::write(&system.unit, "[Service]\nExecStart=/bin/true\n").unwrap();
    let ran = run_system(
        &system,
        &["status", "--system"],
        Scenario::default().output("notes.log"),
    )
    .await;
    assert_eq!(
        ran.stdout,
        format!(
            "com.acme.notes: running (pid 4120)\n  unit  {}\n",
            system.unit.display()
        )
    );
}

#[tokio::test]
async fn console_capture_is_reported_only_for_a_unit_that_names_no_output() {
    let system = SystemBox::linux();
    let capture = "Service console output goes to journald.";
    let console = || Scenario {
        logging: console(),
        ..Scenario::default()
    };
    let ran = installed(&system, console()).await;
    assert!(ran.stdout.contains(capture), "{}", ran.stdout);
    let status = async |scenario| {
        run_system(&system, &["status", "--system"], scenario)
            .await
            .stdout
    };
    // The setting names an output the installed unit does not.
    assert!(
        status(console().output("notes.log"))
            .await
            .contains(capture)
    );
    installed(&system, Scenario::default().output("notes.log")).await;
    assert!(!status(console()).await.contains(capture));
    run_system(&system, &["uninstall", "--system"], Scenario::default()).await;
    assert!(!status(console()).await.contains(capture));
}

/// The variable the unit sets for the sandbox's account.
fn service_variable(system: &SystemBox) -> String {
    format!(
        r#"{{"account":"svc","home":"{}","uid":{}}}"#,
        system.account_home.display(),
        uid()
    )
}

/// The permission bits of a folder, the set-group-ID bit included.
fn folder_bits(path: &Path) -> u32 {
    fs::symlink_metadata(path).unwrap().mode() & 0o7777
}

/// The names in a folder.
fn names_in(path: &Path) -> Vec<OsString> {
    fs::read_dir(path)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect()
}

fn file(path: &Path) -> FileDestination {
    FileDestination::new().file(path.to_str().unwrap())
}

/// A file destination that names `path` in the system service alone, so the install logs elsewhere.
fn in_service(path: impl AsRef<Path>) -> FileDestination {
    let path = path.as_ref().to_str().unwrap().to_owned();
    FileDestination::new().place(move |place| {
        if place.system {
            LogPlaceChoices::new().file(&path)
        } else {
            LogPlaceChoices::new()
        }
    })
}

fn logs_to(
    destinations: impl loomcli_core::IntoList<crate::logging::LoggingDestination>,
) -> Scenario {
    Scenario::default().logging(logging().destinations(destinations))
}

/// A group of the test's user that is not its own.
fn spare_group() -> Option<u32> {
    rustix::process::getgroups()
        .unwrap()
        .into_iter()
        .map(rustix::process::Gid::as_raw)
        .find(|group| *group != gid())
}

fn unwritable_note(path: &Path, folder: &Path) -> String {
    format!(
        "  note     svc cannot write to {}, so com.acme.notes keeps no log there. Create the folder {} if it is missing, give svc write access to it, and move away any file already at that path.\n",
        path.display(),
        folder.display()
    )
}

#[tokio::test]
async fn install_prepares_the_account_folder_and_install_and_status_name_the_file() {
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let own = system.logs.join("notes/svc");
        let path = own.join("notes.jsonl");
        let ran = installed(
            &system,
            Scenario::default().logging(logging()).output("notes.log"),
        )
        .await;
        let rows = format!(
            "\n  output   {}\n  log      {} (no records yet)\n  next ",
            system.log.display(),
            path.display()
        );
        assert!(ran.stdout.contains(&rows), "{}", ran.stdout);
        assert_eq!(folder_bits(&own), 0o711);
        assert_eq!(folder_bits(own.parent().unwrap()), 0o755);
        assert_eq!(names_in(&own), Vec::<OsString>::new());
        assert!(system.calls().contains(&system.asks("-w", &own)));
        fs::write(&path, "").unwrap();
        let words = ["status", "--system", "--format", "json"];
        let scenario = Scenario {
            uid: 501,
            ..Scenario::default().logging(logging())
        };
        let ran = run_system(&system, &words, scenario).await;
        let status: Value = serde_json::from_str(&ran.stdout).unwrap();
        assert_eq!(
            status["logs"],
            json!({ "kind": "files", "files": [{ "path": path, "exists": true }] })
        );
    }
}

#[tokio::test]
async fn the_unit_names_the_account_and_status_reads_it_from_a_formatted_unit() {
    const ODD: &str = "a \"b\" \\ %h $x \u{e9}\t\n&<>\r'";
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let scenario = Scenario::default().logging(logging()).settings(|service| {
            service.environment(|_, _| {
                Ok(Env::from(
                    [
                        ("NOTES_LOG_FILE", "moved.jsonl"),
                        ("NOTES_SYSTEM_SERVICE", "mine"),
                        ("ODD", ODD),
                    ]
                    .map(|(name, value)| (name.to_owned(), value.to_owned())),
                ))
            })
        });
        installed(&system, scenario).await;
        let variable = service_variable(&system);
        let line = if platform == "linux" {
            let value = variable.replace('"', "\\\"");
            format!("Environment=\"NOTES_SYSTEM_SERVICE={value}\"\n")
        } else {
            format!("<string>{}</string>\n", variable.replace('"', "&quot;"))
        };
        let unit = fs::read_to_string(&system.unit).unwrap();
        assert!(unit.contains(&line), "{unit}");
        reformat(&system);
        let received = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&received);
        let scenario = Scenario::default().logging(logging().place(move |place| {
            seen.lock().unwrap().push(place.clone());
            LogPlaceChoices::new()
        }));
        let status = run_system(&system, &["status", "--system"], scenario).await;
        let own = system.logs.join("notes/svc");
        let row = format!(
            "  log      {} (no records yet)\n",
            own.join("moved.jsonl").display()
        );
        assert!(status.stdout.contains(&row), "{}", status.stdout);
        let places = received.lock().unwrap();
        let place = places.iter().find(|place| place.system).unwrap();
        assert_eq!(place.env["ODD"], ODD);
        assert_eq!(place.home, system.account_home);
        assert_eq!(place.path, Some(own.join("notes.jsonl")));
        assert_eq!(place.uid, Some(uid()));
    }
}

#[tokio::test]
async fn no_file_destination_sets_no_variable_and_prepares_no_folder() {
    let system = SystemBox::linux();
    let scenario = Scenario {
        logging: console(),
        ..Scenario::default()
    };
    installed(&system, scenario).await;
    let unit = fs::read_to_string(&system.unit).unwrap();
    assert!(!unit.contains("Environment"), "{unit}");
    assert_eq!(names_in(&system.logs), Vec::<OsString>::new());
}

#[tokio::test]
async fn the_folder_takes_the_group_and_the_bits_of_its_files_and_a_new_releases_at_the_next_install()
 {
    let system = SystemBox::linux();
    let own = system.logs.join("notes/svc");
    installed(&system, Scenario::default().logging(logging().mode(0o644))).await;
    assert_eq!(folder_bits(&own), 0o755);
    let group = spare_group().unwrap_or(gid());
    let audit = FileDestination::new().file("sub/audit.jsonl").group(group);
    let ran = installed(&system, logs_to((FileDestination::new(), audit))).await;
    assert!(ran.stderr.contains("is unchanged"), "{}", ran.stderr);
    assert_eq!(folder_bits(&own), 0o2751);
    assert_eq!(fs::metadata(&own).unwrap().gid(), group);
    // The account creates what is below its own folder.
    assert_eq!(names_in(&own), Vec::<OsString>::new());
}

#[tokio::test]
async fn a_file_the_install_logs_to_as_well_is_the_accounts_with_the_bits_of_the_services_log() {
    let system = SystemBox::linux();
    let path = system.root.join("srv/notes/notes.jsonl");
    let ran = installed(&system, logs_to((file(&path),)).output("notes.log")).await;
    let row = format!("  log      {}\n", path.display());
    assert!(ran.stdout.contains(&row), "{}", ran.stdout);
    assert!(!ran.stdout.contains("  note "), "{}", ran.stdout);
    let records = fs::read_to_string(&path).unwrap();
    assert!(records.contains("File written."), "{records}");
    assert_eq!(folder_bits(path.parent().unwrap()), 0o711);
    assert_eq!(mode_of(&path), 0o600);
}

#[tokio::test]
async fn the_folder_of_the_output_stays_roots_and_a_log_there_gets_a_note() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    let path = system.logs.join("notes/notes.jsonl");
    let folder = path.parent().unwrap();
    // The first install finds no folder, and the second finds the one the output is in.
    for _ in 0..2 {
        let scenario = logs_to((in_service(&path),))
            .output("notes.log")
            .answer(system.asks("-w", folder), Answer::code(1));
        let ran = installed(&system, scenario).await;
        let note = format!(
            "  note     com.acme.notes keeps no log at {}, because only root can change {}, which holds its output, {}. Give the log a folder that does not hold the output.\n",
            path.display(),
            folder.display(),
            system.log.display()
        );
        assert!(ran.stdout.contains(&note), "{}", ran.stdout);
        assert_eq!(folder_bits(folder), 0o755);
    }
}

#[tokio::test]
async fn a_log_above_the_output_gets_the_note_before_the_folder_is_there() {
    let system = SystemBox::linux();
    let path = system.logs.join("notes/notes.jsonl");
    let output = system.logs.join("notes/out/notes.log");
    let output = output.to_str().unwrap();
    let ran = installed(&system, logs_to((in_service(path),)).output(output)).await;
    let note = format!("which holds its output, {output}. Give the log");
    assert_eq!(ran.stdout.contains(&note), uid() != 0, "{}", ran.stdout);
}

#[tokio::test]
async fn a_missing_file_in_a_folder_that_is_there_is_created_for_the_account_alone() {
    let system = SystemBox::linux();
    let path = system.root.join("srv/notes/notes.jsonl");
    let audit = system.root.join("srv/notes/audit.jsonl");
    installed(&system, logs_to((file(&path),))).await;
    fs::remove_file(&path).unwrap();
    // An output makes the unit another one, so the install logs a record to each file.
    installed(
        &system,
        logs_to((file(&path), file(&audit))).output("notes.log"),
    )
    .await;
    for path in [path, audit] {
        assert!(!fs::read_to_string(&path).unwrap().is_empty());
        assert_eq!(mode_of(&path), 0o600, "{}", path.display());
    }
}

#[tokio::test]
async fn a_folder_that_holds_another_logs_folder_stays_roots_in_either_order() {
    if uid() == 0 {
        return;
    }
    for words in [
        ["srv/n/notes.jsonl", "srv/n/audit/audit.jsonl"],
        ["srv/n/audit/audit.jsonl", "srv/n/notes.jsonl"],
    ] {
        let system = SystemBox::linux();
        let outer = system.root.join("srv/n");
        let inner = outer.join("audit/audit.jsonl");
        let [first, second] = words.map(|word| in_service(system.root.join(word)));
        let scenario = logs_to((first, second)).answer(system.asks("-w", &outer), Answer::code(1));
        let ran = installed(&system, scenario).await;
        let note = format!(
            "  note     com.acme.notes keeps no log at {outer}/notes.jsonl, because only root can change {outer}, which holds the folder of another log, {}. Give each log a folder that does not hold another's.\n",
            inner.display(),
            outer = outer.display()
        );
        assert!(ran.stdout.contains(&note), "{}", ran.stdout);
        // The sandbox's one user stands in for both, so the mode tells whose folder each is.
        assert_eq!(folder_bits(&outer), 0o755);
        assert_eq!(fs::read_dir(&outer).unwrap().count(), 1);
        assert_eq!(folder_bits(inner.parent().unwrap()), 0o711);
        assert_eq!(mode_of(&inner), 0o600);
    }
}

#[tokio::test]
async fn a_folder_is_seen_through_a_link_that_spells_it_another_way() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    let real = folder(system.root.join("srv/real"));
    let alias = system.root.join("srv/alias");
    symlink(&real, &alias).unwrap();
    let shared = real.join("n");
    let outer = || in_service(shared.join("notes.jsonl"));
    let inner = alias.join("n/audit/audit.jsonl");
    let scenario =
        logs_to((outer(), in_service(&inner))).answer(system.asks("-w", &shared), Answer::code(1));
    let ran = installed(&system, scenario).await;
    let note = format!("holds the folder of another log, {}.", inner.display());
    assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    assert_eq!(folder_bits(&shared), 0o755);
    let output = alias.join("n/notes.log");
    let scenario = logs_to((outer(),))
        .answer(system.asks("-w", &shared), Answer::code(1))
        .output(output.to_str().unwrap());
    let ran = installed(&system, scenario).await;
    let note = format!("which holds its output, {}.", output.display());
    assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    assert_eq!(folder_bits(&shared), 0o755);
}

#[tokio::test]
async fn two_logs_in_one_folder_spelled_two_ways_are_kept() {
    let system = SystemBox::linux();
    let real = folder(system.root.join("srv/real"));
    let alias = system.root.join("srv/alias");
    symlink(&real, &alias).unwrap();
    let paths = [real.join("n/notes.jsonl"), alias.join("n/audit.jsonl")];
    let scenario = logs_to((in_service(&paths[0]), in_service(&paths[1])));
    let ran = installed(&system, scenario).await;
    assert!(!ran.stdout.contains("  note "), "{}", ran.stdout);
    for path in paths {
        assert_eq!(mode_of(&path), 0o600);
    }
}

#[tokio::test]
async fn nothing_is_created_in_the_accounts_home_under_another_spelling() {
    let system = SystemBox::linux();
    let alias = system.root.join("alias");
    symlink(&system.account_home, &alias).unwrap();
    let home = format!("{}/", system.account_home.display());
    let scenario = logs_to((
        in_service("~/logs/notes.jsonl"),
        in_service(alias.join("notes.jsonl")),
        in_service(alias.join("below/notes.jsonl")),
    ))
    .answer(system.lookup("svc"), passwd("svc", uid(), Path::new(&home)));
    installed(&system, scenario).await;
    assert_eq!(fs::read_dir(&system.account_home).unwrap().count(), 0);
}

#[tokio::test]
async fn a_folder_the_account_can_write_to_and_not_open_is_a_note() {
    let system = SystemBox::linux();
    let srv = folder(system.root.join("srv"));
    let path = srv.join("notes.jsonl");
    let scenario = logs_to((in_service(&path),)).answer(system.asks("-x", &srv), Answer::code(1));
    let ran = installed(&system, scenario).await;
    assert!(
        ran.stdout.contains(&unwritable_note(&path, &srv)),
        "{}",
        ran.stdout
    );
    assert_eq!(fs::read_dir(&srv).unwrap().count(), 0);
}

#[tokio::test]
async fn a_folder_the_author_chose_is_created_and_one_that_exists_stays_as_it_is() {
    let system = SystemBox::linux();
    let created = system.root.join("srv/new/notes.jsonl");
    let kept = folder(system.root.join("srv/kept"));
    set_mode(&kept, 0o750);
    let scenario = logs_to((
        in_service(&created).group(gid()),
        in_service(kept.join("notes.jsonl")),
    ));
    let ran = installed(&system, scenario).await;
    assert_eq!(folder_bits(created.parent().unwrap()), 0o2751);
    assert_eq!(mode_of(&created), 0o640);
    assert_eq!(folder_bits(&kept), 0o750);
    assert!(!ran.stdout.contains("  note "), "{}", ran.stdout);
}

#[tokio::test]
async fn nothing_is_created_in_the_accounts_home_or_on_a_path_another_account_can_change() {
    let system = SystemBox::linux();
    let shared = folder(system.root.join("shared"));
    set_mode(&shared, 0o777);
    let scenario = logs_to((
        in_service("~/logs/notes.jsonl"),
        in_service(shared.join("app/notes.jsonl")),
    ));
    installed(&system, scenario).await;
    assert_eq!(names_in(&system.account_home), Vec::<OsString>::new());
    assert_eq!(names_in(&shared), Vec::<OsString>::new());
    let calls = system.calls();
    assert!(calls.contains(&system.asks("-w", &system.account_home)));
    assert!(calls.contains(&system.asks("-w", &shared)));
}

#[tokio::test]
async fn a_log_of_an_account_whose_home_is_the_root_folder_is_prepared() {
    let system = SystemBox::linux();
    let path = system.root.join("srv/new/notes.jsonl");
    let scenario = logs_to((in_service(&path),))
        .answer(system.lookup("svc"), passwd("svc", uid(), Path::new("/")));
    installed(&system, scenario).await;
    assert_eq!(folder_bits(path.parent().unwrap()), 0o711);
    assert_eq!(mode_of(&path), 0o600);
}

#[tokio::test]
async fn a_log_the_account_cannot_write_is_a_note_and_the_install_goes_ahead() {
    let system = SystemBox::linux();
    let missing = system.account_home.join("notes.jsonl");
    let srv = folder(system.root.join("srv"));
    let present = srv.join("notes.jsonl");
    fs::write(&present, "").unwrap();
    let scenario = logs_to((in_service(&missing), in_service(&present)))
        .answer(system.asks("-w", &system.account_home), Answer::code(1))
        .answer(system.asks("-w", &present), Answer::code(1));
    let ran = installed(&system, scenario).await;
    for note in [
        unwritable_note(&missing, &system.account_home),
        unwritable_note(&present, &srv),
    ] {
        assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    }
}

#[tokio::test]
async fn a_file_or_a_link_in_the_place_of_the_folder_is_a_note_and_nothing_else_changes() {
    let system = SystemBox::linux();
    let own = folder(system.logs.join("notes")).join("svc");
    fs::write(&own, "mine").unwrap();
    let ran = installed(&system, Scenario::default().logging(logging())).await;
    let note = unwritable_note(&own.join("notes.jsonl"), &own);
    assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    assert_eq!(fs::read_to_string(&own).unwrap(), "mine");
    fs::remove_file(&own).unwrap();
    let elsewhere = folder(system.root.join("elsewhere"));
    set_mode(&elsewhere, 0o700);
    symlink(&elsewhere, &own).unwrap();
    installed(&system, Scenario::default().logging(logging())).await;
    assert_eq!(folder_bits(&elsewhere), 0o700);
}

#[tokio::test]
async fn a_file_in_the_place_of_a_folder_the_author_chose_is_a_note() {
    let system = SystemBox::linux();
    let srv = folder(system.root.join("srv"));
    let blocked = [srv.join("notes"), srv.join("audit")];
    for path in &blocked {
        fs::write(path, "mine").unwrap();
    }
    let paths = [
        srv.join("notes/notes.jsonl"),
        srv.join("audit/below/audit.jsonl"),
    ];
    let scenario = logs_to((in_service(&paths[0]), in_service(&paths[1])));
    let ran = installed(&system, scenario).await;
    for path in paths {
        let note = unwritable_note(&path, path.parent().unwrap());
        assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    }
    for path in blocked {
        assert_eq!(fs::read_to_string(path).unwrap(), "mine");
    }
}

#[tokio::test]
async fn nothing_is_left_that_could_not_be_given_to_the_account() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    let present = folder(system.root.join("srv/present"));
    let missing = system.root.join("srv/missing/notes.jsonl");
    let scenario = logs_to((
        in_service(present.join("notes.jsonl")),
        in_service(&missing),
    ))
    .answer(
        system.lookup("svc"),
        passwd("svc", uid() + 1, &system.account_home),
    );
    installed(&system, scenario).await;
    assert_eq!(fs::read_dir(&present).unwrap().count(), 0);
    assert!(!missing.parent().unwrap().exists());
}

#[tokio::test]
async fn a_folder_that_gives_new_files_another_group_is_a_note() {
    // Root gives each file its group itself, so the case needs an account that is not root.
    if uid() == 0 {
        return;
    }
    for platform in PLATFORMS {
        let system = SystemBox::new(platform);
        let srv = folder(system.root.join("my notes"));
        let path = srv.join("notes.jsonl");
        let group = gid() + 1;
        let ran = installed(&system, logs_to((in_service(&path).group(group),))).await;
        let (path, srv) = (path.display(), srv.display());
        let step = if platform == "linux" {
            format!(", then sudo chmod g+s '{srv}'")
        } else {
            String::new()
        };
        let note = format!(
            "  note     The group {group} cannot read the log at {path}, because new files in {srv} do not take that group. Run sudo chgrp {group} '{srv}'{step}, then move away any file at {path}.\n"
        );
        assert!(ran.stdout.contains(&note), "{}", ran.stdout);
    }
}

// A panic is how an author's `place` fails, and core lets it end the run.
#[tokio::test]
async fn a_place_that_panics_stops_the_install_with_nothing_written() {
    let system = Arc::new(SystemBox::linux());
    let run = Arc::clone(&system);
    let ended = tokio::spawn(async move {
        let place = |place: &LogPlaceContext| {
            assert!(!place.system, "notes keeps no log on this computer.");
            LogPlaceChoices::new()
        };
        let scenario = Scenario::default().logging(logging().place(place));
        run_system(&run, &INSTALL, scenario).await
    })
    .await;
    assert!(ended.is_err_and(|error| error.is_panic()));
    system.assert_nothing_written();
}

/// Installs, changes something, and answers the sentence the next run fails with.
async fn refusal(
    system: &SystemBox,
    change: impl FnOnce(),
    words: &[&str],
    scenario: Scenario,
) -> String {
    installed(system, Scenario::default()).await;
    change();
    let ran = run_system(system, words, scenario).await;
    assert_eq!(ran.status, 1, "{}", ran.stderr);
    lines(&ran.stderr).pop().unwrap()
}

#[tokio::test]
async fn the_sentence_about_a_build_ends_with_sudo() {
    let system = SystemBox::linux();
    let scenario = Scenario {
        build: Build::Source,
        ..Scenario::default()
    };
    assert_eq!(
        refusal(&system, || {}, &INSTALL, scenario).await,
        "notes is a source build, so it cannot install a service that would outlive it. Build it with loom build, then run the built notes service install --system --account svc with sudo."
    );
}

/// Changes something an install left.
type Change = fn(&SystemBox);

#[tokio::test]
async fn a_changed_an_unrecorded_and_an_irregular_unit_name_the_whole_command() {
    let cases: [(Change, &str); 3] = [
        (
            |system| fs::write(&system.unit, "changed\n").unwrap(),
            "changed since notes service install wrote it, so install leaves it alone. Remove it, then run",
        ),
        (
            |system| fs::remove_file(&system.record).unwrap(),
            "was not written by notes service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run",
        ),
        (
            |system| {
                fs::remove_file(&system.unit).unwrap();
                fs::create_dir(&system.unit).unwrap();
            },
            "is not a regular file, so install leaves it alone. Remove it, then run",
        ),
    ];
    for (change, reason) in cases {
        let system = SystemBox::linux();
        assert_eq!(
            refusal(&system, || change(&system), &INSTALL, Scenario::default()).await,
            format!("{} {reason} {AGAIN} again.", system.unit.display())
        );
    }
}

#[tokio::test]
async fn a_value_the_unit_cannot_hold_names_the_whole_command() {
    let system = SystemBox::linux();
    let control = Scenario::default().settings(|service| {
        service.environment(|_, _| Ok(Env::from([("NAME".to_owned(), "a\u{7}b".to_owned())])))
    });
    assert_eq!(
        refusal(&system, || {}, &INSTALL, control).await,
        format!(
            "notes cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run {AGAIN} again."
        )
    );
    let system = SystemBox::linux();
    let undecoded = Scenario {
        env: vec![("DATA", OsString::from_vec(b"a\xFF".to_vec()))],
        ..Scenario::default()
    }
    .settings(|service| {
        service.environment(|host, _| {
            let data = host.env.get("DATA").cloned().unwrap_or_default();
            Ok(Env::from([("DATA".to_owned(), data)]))
        })
    });
    assert_eq!(
        refusal(&system, || {}, &INSTALL, undecoded).await,
        format!(
            "notes cannot write the value of DATA into its service unit, because the value is not UTF-8. Set DATA to a UTF-8 value, then run {AGAIN} again."
        )
    );
}

#[tokio::test]
async fn a_damaged_record_names_the_whole_command() {
    for (words, command) in [
        (INSTALL.to_vec(), AGAIN),
        (
            vec!["uninstall", "--system"],
            "sudo notes service uninstall --system",
        ),
    ] {
        let system = SystemBox::linux();
        let damage = || fs::write(&system.record, "no").unwrap();
        assert_eq!(
            refusal(&system, damage, &words, Scenario::default()).await,
            format!(
                "{} cannot be read, so notes will not change the files it lists. Remove it and the files it lists, then run {command} again.",
                system.record.display()
            )
        );
    }
}

#[tokio::test]
async fn a_service_that_is_not_installed_names_the_install() {
    for words in [
        vec!["start"],
        vec!["stop"],
        vec!["restart"],
        vec!["status", "--check"],
    ] {
        let system = SystemBox::linux();
        let scenario =
            Scenario::default().answer(&system.show, Answer::stdout("ActiveState=inactive\n"));
        let remove = || fs::remove_file(&system.unit).unwrap();
        assert_eq!(
            refusal(&system, remove, &with(&words, &["--system"]), scenario).await,
            "com.acme.notes is not installed as a system service. Run sudo notes service install --system --account <account> first."
        );
    }
}

#[tokio::test]
async fn a_stopped_and_a_restarting_service_name_the_whole_command() {
    let system = SystemBox::linux();
    let stopped =
        Scenario::default().answer(&system.show, Answer::stdout("ActiveState=inactive\n"));
    assert_eq!(
        refusal(&system, || {}, &["status", "--check", "--system"], stopped).await,
        "com.acme.notes is inactive. Run sudo notes service start --system to start it."
    );
    let restarting = Scenario::default().answer(
        &system.show,
        Answer::stdout(
            "ActiveState=activating\nSubState=auto-restart\nExecMainCode=1\nExecMainStatus=1\n",
        ),
    );
    assert_eq!(
        refusal(&system, || {}, &["start", "--system"], restarting).await,
        "com.acme.notes started, then exited with 1, and systemd keeps restarting it. Run systemctl status com.acme.notes.service to see why, or sudo notes service stop --system to stop it."
    );
}

#[tokio::test]
async fn the_managers_own_reports_name_no_user_manager() {
    let system = SystemBox::linux();
    let refused =
        Scenario::default().answer("systemctl stop com.acme.notes.service", Answer::code(1));
    assert_eq!(
        refusal(&system, || {}, &["stop", "--system"], refused).await,
        "systemctl stop com.acme.notes.service exited with 1. Run systemctl status com.acme.notes.service to see why."
    );
}

/// A run by the test's own user whose user service is not loaded.
fn absent() -> Scenario {
    Scenario {
        uid: uid(),
        ..Scenario::default()
    }
    .answer(user_show(), Answer::stdout("ActiveState=inactive\n"))
}

#[tokio::test]
async fn without_the_option_a_child_names_the_system_service_that_is_installed() {
    for child in ["start", "stop", "restart", "uninstall"] {
        let system = SystemBox::linux();
        installed(&system, Scenario::default()).await;
        assert_eq!(
            run_system(&system, &[child], absent()).await,
            failure(&format!(
                "com.acme.notes is installed as a system service. Run sudo notes service {child} --system."
            ))
        );
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn without_the_option_status_notes_the_system_service_and_check_fails_with_the_note() {
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    let note = "com.acme.notes is installed as a system service. Run notes service status --system to check on it.";
    let report = format!(
        "com.acme.notes: not installed\n  unit  {}\n  note  {note}\n",
        system.user_unit.display()
    );
    assert_eq!(
        run_system(&system, &["status"], absent()).await,
        Ran {
            status: 0,
            stderr: String::new(),
            stdout: report.clone(),
        }
    );
    assert_eq!(
        run_system(&system, &["status", "--check"], absent()).await,
        Ran {
            status: 1,
            stderr: format!("{note}\n"),
            stdout: report,
        }
    );
    // A process an earlier user service left, and a user manager that cannot answer.
    for answer in [running("linux"), Answer::code(1)] {
        let scenario = absent().answer(user_show(), answer);
        let ran = run_system(&system, &["status", "--check"], scenario).await;
        assert_eq!((ran.status, ran.stderr), (1, format!("{note}\n")));
    }
}

#[tokio::test]
async fn without_the_option_a_user_service_or_none_keeps_every_sentence() {
    let system = SystemBox::linux();
    assert_eq!(
        run_system(&system, &["stop"], absent()).await,
        failure("com.acme.notes is not installed. Run notes service install first.")
    );
    let own = Scenario {
        uid: uid(),
        ..Scenario::default()
    }
    .answer(user_show(), running("linux"));
    let ran = run_system(&system, &["install"], own).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    installed(&system, Scenario::default()).await;
    let removed = run_system(&system, &["uninstall"], absent()).await;
    assert_eq!(
        lines(&removed.stderr),
        [format!("Removed {}.", system.user_unit.display())]
    );
    assert!(system.unit.exists());
}

#[tokio::test]
async fn root_installs_no_user_service_in_another_home() {
    if uid() == 0 {
        return;
    }
    let system = SystemBox::linux();
    assert_eq!(
        run_system(&system, &["install"], Scenario::default()).await,
        failure(&format!(
            "notes cannot install a user service as root in {}. Run the command again without sudo, or run sudo notes service install --system --account <account> for a system service.",
            system.home.display()
        ))
    );
    assert_eq!(system.calls(), Vec::<String>::new());
    assert!(!system.user_unit.exists());
}

#[test]
fn the_plugin_reads_the_places_the_reference_names_all_owned_by_root() {
    let places = system_places();
    for (place, units, logs, records) in [
        (
            places.systemd,
            "/etc/systemd/system",
            "/var/log",
            "/var/lib/loomcli",
        ),
        (
            places.launchd,
            "/Library/LaunchDaemons",
            "/Library/Logs",
            "/Library/Application Support/loomcli",
        ),
    ] {
        assert_eq!(place.units, Path::new(units));
        assert_eq!(place.logs, Path::new(logs));
        assert_eq!(place.records, Path::new(records));
        assert_eq!(place.start, Path::new("/"));
        assert_eq!(place.owner, 0);
    }
}

#[tokio::test]
async fn the_first_name_the_database_holds_names_the_account() {
    let system = SystemBox::new("darwin");
    let answer = Answer::stdout(format!(
        "NFSHomeDirectory: {}\nPrimaryGroupID: {}\nRecordName: notes-svc svc\nUniqueID: {}\n",
        system.account_home.display(),
        gid(),
        uid()
    ));
    let scenario = Scenario::default().answer(system.lookup("svc"), answer);
    let ran = installed(&system, scenario).await;
    assert!(
        ran.stdout.contains("  account  notes-svc\n"),
        "{}",
        ran.stdout
    );
    assert_eq!(
        system.calls()[1],
        system.asks_as("notes-svc", "-x", &system.account_home)
    );
}

#[tokio::test]
async fn a_unit_folder_that_cannot_be_read_names_the_path() {
    if uid() == 0 {
        return;
    }
    for child in ["status", "stop"] {
        let system = SystemBox::linux();
        let above = system.unit.parent().unwrap();
        set_mode(above, 0o000);
        let ran = run_system(&system, &[child, "--system"], Scenario::default()).await;
        set_mode(above, 0o755);
        assert_eq!(
            ran,
            failure(&format!(
                "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.",
                system.unit.display()
            ))
        );
        assert_eq!(system.calls(), Vec::<String>::new());
    }
}

#[tokio::test]
async fn a_returned_path_outside_utf8_cannot_be_named_by_the_unit() {
    let odd = || PathBuf::from(OsString::from_vec(b"/srv/\xFF".to_vec()));
    let text = "notes cannot use /srv/\\xFF, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again.";
    let program = "notes cannot write the command that starts it, because the path of its program, /srv/\\xFF, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.";
    for (choices, sentence) in [
        (SystemChoices::new().program(odd()), program),
        (SystemChoices::new().working_directory(odd()), text),
        (SystemChoices::new().output(odd()), text),
    ] {
        let system = SystemBox::linux();
        assert_eq!(
            run_system(&system, &INSTALL, returning(choices)).await,
            failure(sentence)
        );
        system.assert_nothing_written();
    }
}

#[tokio::test]
async fn an_existing_system_service_without_cli_input_has_no_suggested_command() {
    let system = SystemBox::linux();
    installed(&system, Scenario::default()).await;
    let note = "com.acme.notes is installed as a system service. Use the system service manager to control it.";
    for removed in [false, true] {
        let scenario = || Scenario {
            system_cli: false,
            system_removed: removed,
            ..absent()
        };
        assert_eq!(
            run_system(&system, &["start"], scenario()).await,
            failure(note)
        );
        let status = run_system(&system, &["status", "--check"], scenario()).await;
        assert_eq!(status.status, 1);
        assert_eq!(status.stderr, format!("{note}\n"));
    }
}

#[tokio::test]
async fn an_install_by_name_without_cli_input_offers_the_manager_status_command() {
    use loomcli_core::{InvocationOutcome, InvocationValues, InvokeOptions};
    for (platform, expected) in [
        ("linux", "systemctl status com.acme.notes.service"),
        ("darwin", "launchctl print system/com.acme.notes"),
    ] {
        let system = SystemBox::new(platform);
        let mut scenario = Scenario {
            system_cli: false,
            ..Scenario::default()
        };
        let process = fixture::process_for(&system, &["install"], &mut scenario);
        let app = application(&system, &mut scenario);
        let result = app
            .invoke(
                &["service", "install"],
                InvocationValues::new()
                    .option("system", true)
                    .option("account", "svc"),
                InvokeOptions::new().view("json"),
                Some(process),
            )
            .await;
        let InvocationOutcome::Completed { output, .. } = result else {
            panic!("the host can install a system service: {result:?}");
        };
        let installed: Value = serde_json::from_str(&output).unwrap();
        assert_eq!(installed["statusCommand"], expected);
    }
}

#[tokio::test]
async fn an_account_only_the_host_supplies_has_no_suggested_install_command() {
    let configured = |uid| Scenario {
        account_configured: true,
        uid,
        ..Scenario::default()
    };
    let system = SystemBox::linux();
    assert_eq!(
        run_system(&system, &["start", "--system"], configured(0)).await,
        failure(
            "com.acme.notes is not installed as a system service. Run the system service install through the host first."
        )
    );
    // Root's install of a user service offers no system install an operator cannot finish typing.
    let install = run_system(&system, &["install"], configured(0)).await;
    assert_eq!(install.status, 1);
    assert!(
        !install.stderr.contains("service install --system"),
        "{}",
        install.stderr
    );
    system.assert_nothing_written();
}
