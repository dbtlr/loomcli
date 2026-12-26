//! Ports the `no login session` and `the install result` cases of `service.test.ts`: install on
//! launchd with no login session, start and restart refused, stop, uninstall, and status reading
//! 112 and 125 as not loaded, the install result in text and JSON, the `installed` callback, and an
//! application's override of the install view.

use std::fs;

use crate::service_support::{
    Answer, Callback, NO_SESSION_NOTE, SHOW, Sandbox, Scenario, UID, agent, bootstrapping, both,
    domain, domain_read, lines, linger_read, loaded, no_session, not_loaded, one, run, sandbox,
    turns,
};
use serde_json::{Value, json};

#[cfg(not(feature = "format"))]
use crate::service_support::invoke_view;

/// The JSON of one invocation: through `--format json` with the formatter, else the `json` view
/// through `Application::invoke`. Answers the exit status and the parsed document.
async fn json_of(box_: &Sandbox, path: &[&str], scenario: &Scenario) -> (u8, Option<Value>) {
    #[cfg(feature = "format")]
    {
        let words: Vec<&str> = path.iter().copied().chain(["--format", "json"]).collect();
        let report = run(box_, &words, scenario).await;
        let parsed = serde_json::from_str(&report.stdout).ok();
        (report.status, parsed)
    }
    #[cfg(not(feature = "format"))]
    {
        let output = invoke_view(box_, path, "json", scenario).await;
        let parsed = output
            .as_deref()
            .and_then(|text| serde_json::from_str(text).ok());
        (if parsed.is_some() { 0 } else { 1 }, parsed)
    }
}

fn keys(document: &Value) -> Vec<&str> {
    document
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect()
}

/// The answers of one systemd show and a user with the session `loginctl` reports.
fn shown(stdout: &str) -> crate::service_support::Answers {
    both(
        one(SHOW, Answer::stdout("ActiveState=active\nMainPID=4120\n")),
        one(linger_read(), Answer::stdout(stdout)),
    )
}

// as root in another user's home

/// The user id that owns the sandbox's home, which is not root's.
fn home_owner(box_: &Sandbox) -> Option<u32> {
    use std::os::unix::fs::MetadataExt;
    let owner = fs::metadata(&box_.home).unwrap().uid();
    (owner != 0).then_some(owner)
}

/// A sandbox whose user has installed the agent on darwin, with its calls cleared.
async fn installed_agent() -> Sandbox {
    let box_ = sandbox();
    let scenario = Scenario::darwin().answers(no_session(125));
    let made = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(made.status, 0, "{}", made.stderr);
    box_.clear_calls();
    box_
}

#[tokio::test(start_paused = true)]
async fn as_root_stop_and_uninstall_act_on_the_domain_of_the_homes_owner() {
    for child in ["stop", "uninstall"] {
        let box_ = installed_agent().await;
        let Some(owner) = home_owner(&box_) else {
            return;
        };
        let target = format!("gui/{owner}/com.acme.notes");
        let print = format!("launchctl print {target}");
        let scenario = Scenario::darwin()
            .uid(0)
            .answers(one(&print, Answer::exit(113)));
        let result = run(&box_, &["service", child], &scenario).await;
        assert_eq!(result.status, 0, "{child}: {}", result.stderr);
        assert_eq!(
            box_.calls(),
            [format!("launchctl bootout {target}"), print],
            "{child}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn as_root_start_restart_and_status_act_on_the_domain_of_the_homes_owner_alone() {
    for child in ["start", "restart", "status"] {
        let box_ = installed_agent().await;
        let Some(owner) = home_owner(&box_) else {
            return;
        };
        let domain = format!("gui/{owner}");
        let target = format!("{domain}/com.acme.notes");
        let running = format!("{target} = {{\n\tstate = running\n\tpid = 4120\n}}\n");
        let scenario = Scenario::darwin().uid(0).answers(one(
            format!("launchctl print {target}"),
            Answer::stdout(&running),
        ));
        let result = run(&box_, &["service", child], &scenario).await;
        assert_eq!(result.status, 0, "{child}: {}", result.stderr);
        assert!(box_.calls().len() > 1, "{child}");
        for call in box_.calls() {
            assert!(call.contains(&domain), "{child}: {call}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn as_root_a_home_that_is_a_link_gives_the_owner_of_the_folder_it_leads_to() {
    let box_ = installed_agent().await;
    let Some(owner) = home_owner(&box_) else {
        return;
    };
    let link = box_.home.with_file_name("link");
    std::os::unix::fs::symlink(&box_.home, &link).unwrap();
    let target = format!("gui/{owner}/com.acme.notes");
    let print = format!("launchctl print {target}");
    let scenario = Scenario::darwin()
        .uid(0)
        .home(&link.display().to_string())
        .answers(one(&print, Answer::exit(113)));
    let result = run(&box_, &["service", "stop"], &scenario).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(box_.calls(), [format!("launchctl bootout {target}"), print]);
}

#[tokio::test(start_paused = true)]
async fn as_root_install_is_refused_with_nothing_written_and_nothing_called() {
    for platform in ["darwin", "linux"] {
        let box_ = sandbox();
        if home_owner(&box_).is_none() {
            return;
        }
        let scenario = Scenario::default().platform(platform).uid(0);
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!((result.status, result.stdout.as_str()), (1, ""));
        assert_eq!(
            result.stderr,
            format!(
                "notes cannot install a user service as root in {}. Run the command again without sudo.\n",
                box_.home.display()
            )
        );
        assert_eq!(box_.calls(), Vec::<String>::new());
        assert!(!box_.unit_path(platform).exists());
        assert!(!box_.record_path(platform).exists());
    }
}

#[tokio::test(start_paused = true)]
async fn as_root_install_goes_ahead_when_the_author_allows_it() {
    for platform in ["darwin", "linux"] {
        let box_ = sandbox();
        let Some(owner) = home_owner(&box_) else {
            return;
        };
        let answers = if platform == "darwin" {
            one(format!("launchctl print gui/{owner}"), Answer::exit(125))
        } else {
            one(SHOW, Answer::stdout("ActiveState=active\nMainPID=4120\n"))
        };
        let scenario = Scenario::default()
            .platform(platform)
            .uid(0)
            .allow_root_install()
            .answers(answers);
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(result.status, 0, "{platform}: {}", result.stderr);
        assert!(box_.unit_path(platform).exists(), "{platform}");
    }
}

// no login session

#[tokio::test(start_paused = true)]
async fn an_install_on_darwin_with_no_session_writes_and_records_the_agent_starts_nothing_and_reports_at_login()
 {
    for code in [112, 113, 125] {
        let box_ = sandbox();
        let plist = box_.launchd_path("com.acme.notes");
        let scenario = Scenario::darwin().answers(no_session(code));
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(result.status, 0, "{code}: {}", result.stderr);
        assert_eq!(
            result.stdout,
            format!(
                "Installed com.acme.notes. It starts at the next login.\n  unit  {} (written)\n  note  {NO_SESSION_NOTE}\n  next  Run notes service status after logging in to check on it.\n",
                plist.display()
            ),
            "{code}"
        );
        assert_eq!(
            lines(&result.stderr),
            [format!("Wrote {}.", plist.display())]
        );
        assert_eq!(fs::read_to_string(&plist).unwrap(), box_.pinned_plist());
        let record: Value =
            serde_json::from_str(&fs::read_to_string(box_.darwin_record()).unwrap()).unwrap();
        assert_eq!(record["state"], "committed");
        assert_eq!(box_.calls(), [domain_read()], "{code}");
    }
}

#[tokio::test(start_paused = true)]
async fn the_json_view_reports_the_at_login_start_the_session_and_the_note() {
    let box_ = sandbox();
    let scenario = Scenario::darwin().answers(no_session(125));
    let (status, document) = json_of(&box_, &["service", "install"], &scenario).await;
    assert_eq!(status, 0);
    let document = document.unwrap();
    assert_eq!(
        document,
        json!({
            "label": "com.acme.notes",
            "unit": box_.launchd_path("com.acme.notes"),
            "manager": "launchd",
            "written": true,
            "start": "at-login",
            "running": false,
            "session": { "loggedIn": false },
            "notes": [NO_SESSION_NOTE],
            "statusCommand": "notes service status",
        })
    );
    assert_eq!(
        keys(&document),
        [
            "label",
            "unit",
            "manager",
            "written",
            "start",
            "running",
            "session",
            "notes",
            "statusCommand"
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn a_second_install_with_no_session_finds_the_agent_unchanged_and_still_starts_nothing() {
    let box_ = sandbox();
    let scenario = Scenario::darwin().answers(no_session(125));
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let again = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(again.status, 0, "{}", again.stderr);
    let plist = box_.launchd_path("com.acme.notes");
    assert_eq!(
        lines(&again.stderr),
        [format!("{} is unchanged.", plist.display())]
    );
    assert!(
        again
            .stdout
            .contains(&format!("  unit  {} (unchanged)\n", plist.display())),
        "{}",
        again.stdout
    );
    assert_eq!(box_.calls(), [domain_read()]);
}

#[tokio::test(start_paused = true)]
async fn an_install_whose_domain_read_exits_with_another_code_fails_naming_the_read() {
    let box_ = sandbox();
    let scenario = Scenario::darwin().answers(one(domain_read(), Answer::exit(5)));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    let read = domain_read();
    assert!(
        result
            .stderr
            .contains(&format!("{read} exited with 5. Run {read} to see why.")),
        "{}",
        result.stderr
    );
    assert_eq!(box_.calls(), [read]);
}

// Unescaped, U+E003 and the code after it read as the escape of U+E002, so the path loses characters.
#[tokio::test(start_paused = true)]
async fn a_launchctl_call_whose_path_holds_a_style_delimiter_prints_the_path_as_it_is() {
    let mut box_ = sandbox();
    box_.home = box_.root.join("my\u{e002}\u{e003}E002home");
    fs::create_dir(&box_.home).unwrap();
    let plist = box_.launchd_path("com.acme.notes");
    let call = format!("launchctl bootstrap {} {}", domain(), plist.display());
    let scenario =
        Scenario::darwin().answers(both(not_loaded(), one(call.clone(), Answer::exit(5))));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr).last().map(String::as_str),
        Some(
            format!(
                "{call} exited with 5. Run launchctl print {} to see why.",
                agent("com.acme.notes")
            )
            .as_str()
        )
    );
}

#[tokio::test(start_paused = true)]
async fn an_install_whose_domain_read_never_answers_fails_at_the_read_limit() {
    let box_ = sandbox();
    let scenario = Scenario::darwin().answers(one(domain_read(), Answer::hang()));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 1);
    let domain = domain();
    assert!(
        result.stderr.contains(&format!(
            "launchctl did not report {domain} within 5 seconds, so install ended the call. Run launchctl print {domain} to see why."
        )),
        "{}",
        result.stderr
    );
    assert_eq!(box_.calls(), [domain_read()]);
}

#[tokio::test(start_paused = true)]
async fn start_and_restart_with_no_session_fail_with_the_plain_sentence_and_run_nothing_more() {
    for verb in ["start", "restart"] {
        let box_ = sandbox();
        let scenario = Scenario::darwin().answers(no_session(112));
        let installed = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
        box_.clear_calls();
        let result = run(&box_, &["service", verb], &scenario).await;
        assert_eq!(result.status, 1, "{verb}");
        assert_eq!(result.stdout, "");
        assert_eq!(
            lines(&result.stderr),
            [format!(
                "com.acme.notes cannot {verb} because there is no login session. Log in to start it."
            )]
        );
        assert_eq!(box_.calls(), [domain_read()], "{verb}");
    }
}

#[tokio::test(start_paused = true)]
async fn stop_and_uninstall_succeed_when_launchctl_answers_112_or_125() {
    for code in [112, 125] {
        let box_ = sandbox();
        let scenario = Scenario::darwin().answers(no_session(code));
        let installed = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
        box_.clear_calls();
        let stopped = run(&box_, &["service", "stop"], &scenario).await;
        assert_eq!(stopped.status, 0, "{code}: {}", stopped.stderr);
        assert_eq!(lines(&stopped.stderr), ["Stopped com.acme.notes."]);
        let target = agent("com.acme.notes");
        assert_eq!(
            box_.calls(),
            [
                format!("launchctl bootout {target}"),
                format!("launchctl print {target}")
            ]
        );
        box_.clear_calls();
        let removed = run(&box_, &["service", "uninstall"], &scenario).await;
        assert_eq!(removed.status, 0, "{code}: {}", removed.stderr);
        let plist = box_.launchd_path("com.acme.notes");
        assert_eq!(
            lines(&removed.stderr),
            [format!("Removed {}.", plist.display())]
        );
        assert!(!plist.exists());
    }
}

#[tokio::test(start_paused = true)]
async fn status_reads_an_agent_launchctl_answers_112_or_125_for_as_not_loaded_waiting_for_the_next_login()
 {
    for code in [112, 125] {
        let box_ = sandbox();
        let scenario = Scenario::darwin().answers(no_session(code));
        let installed = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
        let text = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(text.status, 0, "{}", text.stderr);
        assert_eq!(text.stderr, "");
        assert_eq!(
            text.stdout,
            format!(
                "com.acme.notes: not loaded, starts at next login\n  unit  {}\n  note  {NO_SESSION_NOTE}\n",
                box_.launchd_path("com.acme.notes").display()
            )
        );
        let (_, document) = json_of(&box_, &["service", "status"], &scenario).await;
        let document = document.unwrap();
        assert_eq!(document["running"], false);
        assert_eq!(document["state"], "not loaded");
        assert_eq!(document["session"], json!({ "loggedIn": false }));
        let check = run(&box_, &["service", "status", "--check"], &scenario).await;
        assert_eq!(check.status, 1);
        assert!(
            check.stderr.contains(
                "com.acme.notes is not loaded because there is no login session. Log in to start it."
            ),
            "{}",
            check.stderr
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_status_with_a_session_reports_it_as_logged_in() {
    let box_ = sandbox();
    let installed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    let (_, document) = json_of(
        &box_,
        &["service", "status"],
        &Scenario::darwin().answers(loaded()),
    )
    .await;
    assert_eq!(document.unwrap()["session"], json!({ "loggedIn": true }));
}

// the install result

#[tokio::test(start_paused = true)]
async fn an_install_on_darwin_with_a_session_reads_the_domain_then_makes_the_calls_and_the_start_window_it_always_has()
 {
    let box_ = sandbox();
    let plist = box_.launchd_path("com.acme.notes");
    let target = agent("com.acme.notes");
    let scenario = Scenario::darwin().answers(turns(
        format!("launchctl print {target}"),
        vec![
            Answer::exit(113),
            Answer::stdout("\tstate = running\n\tpid = 4120\n"),
        ],
    ));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        result.stdout,
        format!(
            "Installed com.acme.notes and started it (pid 4120).\n  unit  {} (written)\n  next  Run notes service status to check on it.\n",
            plist.display()
        )
    );
    assert_eq!(
        lines(&result.stderr),
        [format!("Wrote {}.", plist.display())]
    );
    assert_eq!(
        box_.calls(),
        [
            domain_read(),
            format!("launchctl enable {target}"),
            format!("launchctl bootout {target}"),
            format!("launchctl print {target}"),
            format!("launchctl bootstrap {} {}", domain(), plist.display()),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn an_install_on_linux_reads_the_session_after_the_start_window_and_reports_lingering() {
    let box_ = sandbox();
    let scenario = Scenario::default()
        .answers(shown("State=active\nLinger=no\n"))
        .output("logs/notes.log");
    let (status, document) = json_of(&box_, &["service", "install"], &scenario).await;
    assert_eq!(status, 0);
    let output = box_.home.join("logs").join("notes.log");
    assert_eq!(
        document.unwrap(),
        json!({
            "label": "com.acme.notes",
            "unit": box_.systemd_path("com.acme.notes"),
            "manager": "systemd",
            "written": true,
            "start": "now",
            "running": true,
            "pid": 4120,
            "session": { "loggedIn": true, "lingering": false },
            "notes": [
                "Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running."
            ],
            "output": { "path": output, "exists": false },
            "statusCommand": "notes service status",
        })
    );
    assert_eq!(box_.calls().last().unwrap(), &linger_read());
    assert_eq!(
        box_.calls().last().unwrap(),
        &format!("loginctl show-user {UID} --property=State --property=Linger")
    );
    let text = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(text.status, 0, "{}", text.stderr);
    assert_eq!(
        text.stdout,
        format!(
            "Installed com.acme.notes and started it (pid 4120).\n  unit    {} (unchanged)\n  output  {} (file missing)\n  note    Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.\n  next    Run notes service status to check on it.\n",
            box_.systemd_path("com.acme.notes").display(),
            output.display()
        )
    );
}

#[tokio::test(start_paused = true)]
async fn a_start_that_fails_its_window_sends_no_result() {
    let box_ = sandbox();
    let scenario = Scenario::default().answers(one(
        SHOW,
        Answer::stdout("ActiveState=failed\nExecMainCode=1\nExecMainStatus=1\n"),
    ));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
}

#[tokio::test(start_paused = true)]
async fn the_authors_members_follow_looms_scalars_print_as_rows_and_the_callback_receives_looms_result()
 {
    let box_ = sandbox();
    let scenario = Scenario::default()
        .answers(shown("Linger=yes\n"))
        .installed(Callback::Extras);
    let text = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(text.status, 0, "{}", text.stderr);
    let unit = box_.systemd_path("com.acme.notes");
    assert_eq!(
        text.stdout,
        format!(
            "Installed com.acme.notes and started it (pid 4120).\n  unit    {} (written)\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n  next    Run notes service status to check on it.\n",
            unit.display()
        )
    );
    let received = box_.callback_log.lock().unwrap().clone().unwrap();
    assert!(!received.aborted);
    assert_eq!(received.platform, "linux");
    assert_eq!(
        received.result,
        json!({
            "label": "com.acme.notes",
            "unit": unit,
            "manager": "systemd",
            "written": true,
            "start": "now",
            "running": true,
            "pid": 4120,
            "notes": [],
            "statusCommand": "notes service status",
        })
    );
    let (status, document) = json_of(&box_, &["service", "install"], &scenario).await;
    assert_eq!(status, 0);
    let document = document.unwrap();
    assert_eq!(
        keys(&document),
        [
            "label",
            "unit",
            "manager",
            "written",
            "start",
            "running",
            "pid",
            "notes",
            "statusCommand",
            "health",
            "listen",
            "nothing",
            "port",
            "routes",
            "secure",
            "tls"
        ]
    );
    assert_eq!(document["routes"], json!(["/", "/notes"]));
    assert_eq!(document["tls"], json!({ "enabled": false }));
    assert_eq!(document["nothing"], Value::Null);
}

#[tokio::test(start_paused = true)]
async fn a_reserved_name_the_author_returns_is_dropped_and_looms_value_stands_even_where_loom_omits_it()
 {
    let box_ = sandbox();
    let scenario = Scenario::darwin()
        .answers(no_session(125))
        .installed(Callback::Reserved);
    let (status, document) = json_of(&box_, &["service", "install"], &scenario).await;
    assert_eq!(status, 0);
    let document = document.unwrap();
    assert_eq!(document["label"], "com.acme.notes");
    assert!(document.get("pid").is_none());
    assert_eq!(document["listen"], "127.0.0.1:8080");
}

#[tokio::test(start_paused = true)]
async fn a_callback_that_fails_fails_the_run_sends_no_result_and_leaves_the_unit_installed() {
    let box_ = sandbox();
    let scenario = Scenario::default()
        .answers(shown("Linger=yes\n"))
        .installed(Callback::Throw);
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    let unit = box_.systemd_path("com.acme.notes");
    assert_eq!(
        lines(&result.stderr)[0],
        format!("Wrote {}.", unit.display())
    );
    assert_eq!(fs::read_to_string(unit).unwrap(), box_.pinned_unit());
}

#[tokio::test(start_paused = true)]
async fn an_applications_override_of_the_install_view_replaces_the_text_and_leaves_the_json() {
    let box_ = sandbox();
    let scenario = Scenario::darwin()
        .answers(no_session(125))
        .installed(Callback::Extras)
        .override_install();
    let text = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(text.status, 0, "{}", text.stderr);
    assert_eq!(
        text.stdout,
        "com.acme.notes is waiting for a login on 127.0.0.1:8080.\n"
    );
    let (status, document) = json_of(&box_, &["service", "install"], &scenario).await;
    assert_eq!(status, 0);
    let document = document.unwrap();
    assert_eq!(document["start"], "at-login");
    assert_eq!(document["listen"], "127.0.0.1:8080");
}

// children: the launchd calls of start, stop, and restart, the session check first

#[tokio::test(start_paused = true)]
async fn start_stop_and_restart_call_the_pinned_launchd_commands_and_stop_leaves_the_plist() {
    let box_ = sandbox();
    let installed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    let target = agent("com.acme.notes");
    let print = format!("launchctl print {target}");
    let bootstrap = format!(
        "launchctl bootstrap {} {}",
        domain(),
        box_.launchd_path("com.acme.notes").display()
    );
    let cases = [
        (
            "start",
            loaded(),
            vec![print.clone(), format!("launchctl kickstart {target}")],
        ),
        (
            "start",
            bootstrapping("com.acme.notes", []),
            vec![print.clone(), bootstrap.clone()],
        ),
        (
            "stop",
            turns(&print, vec![Answer::exit(0), Answer::exit(113)]),
            vec![
                format!("launchctl bootout {target}"),
                print.clone(),
                print.clone(),
            ],
        ),
        (
            "restart",
            loaded(),
            vec![print.clone(), format!("launchctl kickstart -k {target}")],
        ),
        (
            "restart",
            bootstrapping("com.acme.notes", []),
            vec![print.clone(), bootstrap],
        ),
    ];
    for (child, answers, expected) in cases {
        box_.clear_calls();
        let result = run(
            &box_,
            &["service", child],
            &Scenario::darwin().answers(answers),
        )
        .await;
        assert_eq!(result.status, 0, "{child}: {}", result.stderr);
        assert_eq!(result.stdout, "");
        let expected: Vec<String> = if child == "stop" {
            expected
        } else {
            std::iter::once(domain_read())
                .chain(expected)
                .chain([print.clone(), print.clone()])
                .collect()
        };
        assert_eq!(box_.calls(), expected, "{child}");
    }
    assert_eq!(
        fs::read_to_string(box_.launchd_path("com.acme.notes")).unwrap(),
        box_.pinned_plist()
    );
}
