//! Ports the `status` cases of `service.test.ts`: the text and JSON of each state, an unreadable
//! state, the session notes, and the `status` callback.

use crate::service_support;
use std::fs;
use std::time::Duration;

use crate::service_support::{
    Answer, Answers, Callback, ObservedService, SHOW, Scenario, UID, agent, bootstrapping, both,
    domain, invoke_view, not_loaded, one, ran, run, sandbox, turns,
};
use serde_json::{Value, json};

async fn read_status(box_: &service_support::Sandbox, scenario: &Scenario) -> Value {
    #[cfg(feature = "format")]
    let output = {
        let report = run(box_, &["service", "status", "--format", "json"], scenario).await;
        assert_eq!(report.status, 0, "{}", report.stderr);
        report.stdout
    };
    #[cfg(not(feature = "format"))]
    let output = invoke_view(box_, &["service", "status"], "json", scenario)
        .await
        .unwrap();
    serde_json::from_str(&output).unwrap()
}

fn linger_read() -> String {
    format!("loginctl show-user {UID} --property=State --property=Linger")
}

/// The answers of one systemd show and a lingering user.
fn shown(active: &str, pid: u32) -> Answers {
    both(
        one(
            SHOW,
            Answer::stdout(&format!("ActiveState={active}\nMainPID={pid}\n")),
        ),
        one(linger_read(), Answer::stdout("Linger=yes\n")),
    )
}

#[tokio::test(start_paused = true)]
async fn checking_a_running_process_waits_three_seconds_after_the_read_even_with_a_previous_exit() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        observed.write_unit();
        let answer = observed.running(4120, 3);
        let scenario = observed
            .scenario
            .clone()
            .status(Callback::Extras)
            .answers(turns(
                &observed.status,
                vec![answer.clone().after(Duration::from_millis(1250)), answer],
            ))
            .real_waits();
        let started = tokio::time::Instant::now();
        let result = run(&box_, &["service", "status", "--check"], &scenario).await;
        assert_eq!(started.elapsed(), Duration::from_millis(4250));
        assert_eq!(
            result,
            ran(
                0,
                &format!(
                    "com.acme.notes: running (pid 4120)\n  unit    {}\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n",
                    observed.path.display()
                ),
                ""
            )
        );
        assert_eq!(
            box_.calls(),
            [
                observed.status.as_str(),
                observed.status.as_str(),
                observed.session.as_str()
            ]
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_new_pid_or_restart_count_fails_check_after_one_final_report_and_fails_restart() {
    for platform in ["linux", "darwin"] {
        for (pid, restarts) in [(4121, 3), (4120, 4)] {
            let box_ = sandbox();
            let observed = ObservedService::new(&box_, platform);
            observed.write_unit();
            let first = observed.running(4120, 3);
            let last = observed.running(pid, restarts);
            let scenario = observed
                .scenario
                .clone()
                .answers(turns(&observed.status, vec![first.clone(), last.clone()]));
            let failure = format!(
                "com.acme.notes exited with 78 and restarted during the check. Run {} to see why.",
                observed.report
            );
            let result = run(&box_, &["service", "status", "--check"], &scenario).await;
            assert_eq!(
                result,
                ran(
                    1,
                    &format!(
                        "com.acme.notes: running (pid {pid})\n  unit  {}\n",
                        observed.path.display()
                    ),
                    &format!("{failure}\n")
                )
            );
            assert_eq!(
                box_.calls(),
                [
                    observed.status.as_str(),
                    observed.status.as_str(),
                    observed.session.as_str()
                ]
            );

            #[cfg(feature = "format")]
            {
                let formatted = run(
                    &box_,
                    &["service", "status", "--check", "--format", "json"],
                    &scenario,
                )
                .await;
                let state = if observed.linux { "active" } else { "running" };
                let session = if observed.linux {
                    ""
                } else {
                    "  \"session\": {\n    \"loggedIn\": true\n  },\n"
                };
                let stdout = format!(
                    "{{\n  \"label\": \"com.acme.notes\",\n  \"unit\": {},\n  \"installed\": true,\n  \"running\": true,\n  \"state\": \"{state}\",\n  \"pid\": {pid},\n  \"restarts\": {restarts},\n  \"lastExitCode\": 78,\n{session}  \"notes\": []\n}}\n",
                    serde_json::to_string(&observed.path).unwrap()
                );
                let stderr = format!(
                    "{}\n",
                    json!({ "error": { "code": "fatal", "exitCode": 1, "message": failure, "hints": [] } })
                );
                assert_eq!(formatted, ran(1, &stdout, &stderr));
            }

            box_.clear_calls();
            let prior = (!observed.linux).then(|| first.clone());
            let answers = turns(
                &observed.status,
                prior.into_iter().chain([first, last]).collect(),
            );
            let scenario = observed
                .scenario
                .clone()
                .status(Callback::Throw)
                .answers(answers);
            let restarted = run(&box_, &["service", "restart"], &scenario).await;
            assert_eq!(restarted, ran(1, "", &format!("{failure}\n")));
            // On launchd the session check precedes the restart; the start window itself reads no
            // session.
            let sessions = box_
                .calls()
                .into_iter()
                .filter(|call| *call == observed.session)
                .count();
            assert_eq!(sessions, usize::from(!observed.linux));
            let opening = if observed.linux {
                "systemctl --user restart com.acme.notes.service".to_owned()
            } else {
                observed.session.clone()
            };
            assert_eq!(box_.calls()[0], opening);
            assert!(box_.callback_log.lock().unwrap().is_none());
        }
    }
}

#[tokio::test(start_paused = true)]
async fn check_reports_the_missing_or_stopped_service_without_comparing() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        let (stopped, answer) = if observed.linux {
            (
                "inactive",
                Answer::stdout("ActiveState=inactive\nNRestarts=3\n"),
            )
        } else {
            ("not loaded", Answer::exit(113))
        };
        let scenario = observed
            .scenario
            .clone()
            .answers(one(&observed.status, answer));
        let result = run(&box_, &["service", "status", "--check"], &scenario).await;
        let path = observed.path.display();
        assert_eq!(
            result,
            ran(
                1,
                &format!("com.acme.notes: not installed\n  unit  {path}\n"),
                "com.acme.notes is not installed. Run notes service install first.\n"
            )
        );
        assert_eq!(box_.calls(), [observed.status.as_str()]);

        observed.write_unit();
        box_.clear_calls();
        let result = run(&box_, &["service", "status", "--check"], &scenario).await;
        assert_eq!(
            result,
            ran(
                1,
                &format!("com.acme.notes: {stopped}\n  unit  {path}\n"),
                &format!("com.acme.notes is {stopped}. Run notes service start to start it.\n")
            )
        );
        assert_eq!(
            box_.calls(),
            [observed.status.as_str(), observed.session.as_str()]
        );
    }
}

#[tokio::test(start_paused = true)]
async fn activating_and_pending_restart_keep_their_own_exit_facts() {
    let cases = [
        (
            "linux",
            "ActiveState=activating\nSubState=start\nMainPID=17\nNRestarts=0\nResult=exit-code\nExecMainCode=0\nExecMainStatus=78\n",
            "activating",
            "activating",
            json!({ "pid": 17, "restarts": 0 }),
        ),
        (
            "linux",
            "ActiveState=activating\nSubState=auto-restart-queued\nResult=signal\nExecMainCode=dumped\nExecMainStatus=9\n",
            "restarting",
            "restarting (exit 137)",
            json!({ "lastExitCode": 137 }),
        ),
        (
            "linux",
            "ActiveState=activating\nSubState=auto-restart\nNRestarts=2\nResult=exit-code\nExecMainStatus=1\n",
            "restarting",
            "restarting (restarts 2)",
            json!({ "restarts": 2 }),
        ),
        (
            "darwin",
            "\tstate = spawn scheduled\n\tpid = 17\n\tlast terminating signal = Killed: 9\n\t\truns = 12\n",
            "restarting",
            "restarting (exit 137)",
            json!({ "pid": 17, "lastExitCode": 137 }),
        ),
    ];
    for (platform, output, state, summary, fields) in cases {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        let scenario = observed
            .scenario
            .clone()
            .answers(one(&observed.status, Answer::stdout(output)));
        let result = run(&box_, &["service", "status", "--check"], &scenario).await;
        assert_eq!(
            result,
            ran(
                1,
                &format!(
                    "com.acme.notes: {summary}\n  unit  {}\n",
                    observed.path.display()
                ),
                &format!(
                    "The state of com.acme.notes is {state}. Run {} to see why.\n",
                    observed.report
                )
            )
        );
        assert_eq!(box_.calls(), [observed.status.as_str()]);
        let report = read_status(&box_, &scenario).await;
        assert_eq!(report["state"], state);
        assert_eq!(report["running"], false);
        for field in ["pid", "restarts", "lastExitCode"] {
            assert_eq!(report.get(field), fields.get(field), "{field}");
        }
    }
}

async fn installed_linux() -> service_support::Sandbox {
    let box_ = sandbox();
    let installed = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    box_
}

async fn installed_darwin() -> service_support::Sandbox {
    let box_ = sandbox();
    let installed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    box_
}

#[tokio::test(start_paused = true)]
async fn status_still_reports_state_when_a_file_blocks_the_output_folder() {
    let box_ = installed_linux().await;
    fs::write(box_.home.join("logs"), "").unwrap();
    let scenario = Scenario::default()
        .answers(shown("active", 4120))
        .output("logs/console.log");
    let report = read_status(&box_, &scenario).await;
    assert_eq!(
        report["output"],
        json!({"path": box_.home.join("logs/console.log"), "exists": false})
    );
    assert_eq!(report["state"], "active");
    assert_eq!(report["running"], true);
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_names_each_log_file_in_order_even_before_the_first_record() {
    for platform in ["linux", "darwin"] {
        let box_ = if platform == "linux" {
            installed_linux().await
        } else {
            installed_darwin().await
        };
        let first = box_.root.join("first.jsonl");
        let second = box_.root.join("second.jsonl");
        fs::write(&first, "a record\n").unwrap();
        let scenario = status_scenario(platform).log_files([&first, &second]);
        let text = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(text.status, 0, "{}", text.stderr);
        assert!(
            text.stdout.contains(&format!(
                "  log   {}\n  log   {} (no records yet)\n",
                first.display(),
                second.display()
            )),
            "{}",
            text.stdout
        );
        let report = read_status(&box_, &scenario).await;
        assert_eq!(
            report["logs"],
            json!({
                "kind": "files", "files": [
                    {"path": first, "exists": true},
                    {"path": second, "exists": false},
                ],
            })
        );
        assert!(!second.exists());
    }
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_names_the_managers_default_console_capture_without_file_destinations() {
    for (platform, capture, line) in [
        (
            "linux",
            "journald",
            "Service console output goes to journald.",
        ),
        (
            "darwin",
            "none",
            "Service console output goes nowhere: launchd discards it.",
        ),
    ] {
        let box_ = if platform == "linux" {
            installed_linux().await
        } else {
            installed_darwin().await
        };
        let scenario = status_scenario(platform).log_to_console();
        let text = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(text.status, 0, "{}", text.stderr);
        assert!(
            text.stdout.contains(&format!("  log   {line}\n")),
            "{}",
            text.stdout
        );
        let report = read_status(&box_, &scenario).await;
        assert_eq!(
            report["logs"],
            json!({"kind": "manager", "capture": capture})
        );
    }
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_separates_redirected_console_output_from_log_files() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let path = box_.home.join("console.log");
        let answers = if platform == "linux" {
            shown("inactive", 0)
        } else {
            not_loaded()
        };
        let scenario = Scenario::default()
            .platform(platform)
            .answers(answers)
            .output("console.log")
            .log_to_console();
        let text = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(
            text,
            ran(
                0,
                &format!(
                    "com.acme.notes: not installed\n  unit    {}\n  output  {} (file missing)\n",
                    box_.unit_path(platform).display(),
                    path.display(),
                ),
                ""
            )
        );
        let missing = read_status(&box_, &scenario).await;
        assert_eq!(missing["output"], json!({"path": path, "exists": false}));
        assert!(!missing.as_object().unwrap().contains_key("logs"));

        fs::create_dir(&path).unwrap();
        let directory = read_status(&box_, &scenario).await;
        assert_eq!(directory["output"], json!({"path": path, "exists": false}));
        fs::remove_dir(&path).unwrap();
        fs::write(&path, "").unwrap();
        let log_path = box_.home.join("records.log");
        let present = read_status(&box_, &scenario.log_files([&log_path])).await;
        assert_eq!(present["output"], json!({"path": path, "exists": true}));
        assert_eq!(
            present["logs"],
            json!({
                "kind": "files", "files": [{"path": log_path, "exists": false}],
            })
        );
    }
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_checks_for_log_files_before_its_debug_records_reach_them() {
    for platform in ["linux", "darwin"] {
        let box_ = if platform == "linux" {
            installed_linux().await
        } else {
            installed_darwin().await
        };
        let path = box_.root.join("logs/debug.jsonl");
        let scenario = status_scenario(platform)
            .log_files([&path])
            .with_env("NOTES_LOG_LEVEL", "debug")
            .status(Callback::Debug);
        let report = read_status(&box_, &scenario).await;
        assert_eq!(
            report["logs"],
            json!({
                "kind": "files", "files": [{"path": path, "exists": false}],
            })
        );
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .contains("The callback ran.")
        );
    }
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_resolves_the_first_file_override_and_other_files_from_its_own_host() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let override_path = box_.root.join("operator.jsonl");
        let other = box_.home.join("other.jsonl");
        let scenario = status_scenario(platform)
            .log_files(["declared.jsonl", "~/other.jsonl"])
            .with_env("NOTES_LOG_FILE", override_path.to_str().unwrap());
        let text = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(text.status, 0, "{}", text.stderr);
        assert!(
            text.stdout.contains(&format!(
                "  log   {} (no records yet)\n  log   {} (no records yet)\n",
                override_path.display(),
                other.display(),
            )),
            "{}",
            text.stdout
        );
        let report = read_status(&box_, &scenario).await;
        assert_eq!(
            report["logs"],
            json!({
                "kind": "files", "files": [
                    {"path": override_path, "exists": false},
                    {"path": other, "exists": false},
                ],
            })
        );
        assert!(!override_path.exists());
    }
}

// Linux stores a name outside UTF-8 beside the literal U+FFFD spelling.
#[cfg(all(feature = "logging", target_os = "linux"))]
#[tokio::test(start_paused = true)]
async fn status_looks_for_the_native_file_the_log_variable_names() {
    use std::os::unix::ffi::OsStrExt;

    let box_ = sandbox();
    let target = box_
        .root
        .join(std::ffi::OsStr::from_bytes(b"operator\xff.jsonl"));
    let shown = format!(r"{}/operator\xFF.jsonl", box_.root.display());
    fs::write(box_.root.join("operator\u{fffd}.jsonl"), "").unwrap();
    let scenario = status_scenario("linux")
        .log_files(["declared.jsonl"])
        .with_native_env("NOTES_LOG_FILE", target.as_os_str());
    for exists in [false, true] {
        if exists {
            fs::write(&target, "").unwrap();
        }
        let report = read_status(&box_, &scenario).await;
        assert_eq!(
            report["logs"]["files"],
            json!([{"path": shown, "exists": exists}])
        );
    }
    let text = run(&box_, &["service", "status"], &scenario).await;
    assert!(
        text.stdout.contains(&format!("  log   {shown}\n")),
        "{}",
        text.stdout
    );
}

#[cfg(feature = "logging")]
#[tokio::test(start_paused = true)]
async fn status_escapes_controls_in_text_log_paths_and_keeps_them_in_json() {
    let box_ = sandbox();
    let path = box_.root.join("a\nb.jsonl");
    let scenario = status_scenario("linux").log_files([&path]);
    let text = run(&box_, &["service", "status"], &scenario).await;
    assert_eq!(text.status, 0, "{}", text.stderr);
    assert!(
        text.stdout.contains(&format!(
            "  log   {}/a\\u000ab.jsonl (no records yet)\n",
            box_.root.display(),
        )),
        "{}",
        text.stdout
    );
    let report = read_status(&box_, &scenario).await;
    assert_eq!(
        report["logs"]["files"],
        json!([{"path": path, "exists": false}])
    );
}

#[cfg(feature = "logging")]
fn status_scenario(platform: &str) -> Scenario {
    let answers = if platform == "linux" {
        shown("active", 4120)
    } else {
        service_support::loaded()
    };
    Scenario::default().platform(platform).answers(answers)
}

/// The status JSON of an installed unit, its members in the type's order.
fn status_json(unit: &std::path::Path, pid: Option<u32>, running: bool, state: &str) -> String {
    status_json_with(unit, pid, running, state, None)
}

/// The status JSON of an installed unit, with the session the session read reported.
fn status_json_with(
    unit: &std::path::Path,
    pid: Option<u32>,
    running: bool,
    state: &str,
    logged_in: Option<bool>,
) -> String {
    let pid = pid.map_or(String::new(), |pid| format!("  \"pid\": {pid},\n"));
    let session = logged_in.map_or(String::new(), |logged_in| {
        format!("  \"session\": {{\n    \"loggedIn\": {logged_in}\n  }},\n")
    });
    format!(
        "{{\n  \"label\": \"com.acme.notes\",\n  \"unit\": {},\n  \"installed\": true,\n  \"running\": {running},\n  \"state\": \"{state}\",\n{pid}{session}  \"notes\": []\n}}\n",
        serde_json::to_string(&unit.to_string_lossy()).unwrap()
    )
}

#[tokio::test(start_paused = true)]
async fn it_prints_the_same_bytes_on_a_narrow_terminal_as_on_a_pipe_its_unit_path_whole() {
    let box_ = installed_linux().await;
    let scenario = Scenario::default()
        .answers(shown("active", 4120))
        .narrow_terminal();
    let text = run(&box_, &["service", "status"], &scenario).await;
    assert_eq!(
        text,
        ran(
            0,
            &format!(
                "com.acme.notes: running (pid 4120)\n  unit  {}\n",
                box_.systemd_path("com.acme.notes").display()
            ),
            ""
        )
    );
}

#[tokio::test(start_paused = true)]
async fn each_active_state_gives_the_pinned_text_and_json() {
    let cases = [
        (
            "active",
            4120,
            "running (pid 4120)",
            Some(4120),
            true,
            "active",
        ),
        ("inactive", 0, "inactive", None, false, "inactive"),
        ("failed", 0, "failed", None, false, "failed"),
        (
            "activating",
            77,
            "activating",
            Some(77),
            false,
            "activating",
        ),
    ];
    for (active, pid, summary, json_pid, running, state) in cases {
        let box_ = installed_linux().await;
        let scenario = Scenario::default().answers(shown(active, pid));
        let text = run(&box_, &["service", "status"], &scenario).await;
        let unit = box_.systemd_path("com.acme.notes");
        assert_eq!(
            text,
            ran(
                0,
                &format!("com.acme.notes: {summary}\n  unit  {}\n", unit.display()),
                ""
            ),
            "{active}"
        );
        let json = invoke_view(&box_, &["service", "status"], "json", &scenario)
            .await
            .unwrap();
        assert_eq!(
            json,
            status_json(&unit, json_pid, running, state),
            "{active}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_launchd_print_gives_the_pinned_text_and_json() {
    let target = agent("com.acme.notes");
    let cases = [
        (
            Answer::stdout(&format!(
                "{target} = {{\n\tstate = running\n\tpid = 4120\n\tendpoints = {{\n\t\tstate = other\n\t}}\n}}\n"
            )),
            "running (pid 4120)",
            Some(4120),
            true,
            "running",
        ),
        (
            Answer::stdout(&format!(
                "{target} = {{\n\tstate = not running\n\t\tpid = 9\n}}\n"
            )),
            "not running",
            None,
            false,
            "not running",
        ),
        (Answer::exit(113), "not loaded", None, false, "not loaded"),
    ];
    for (answer, summary, pid, running, state) in cases {
        let box_ = installed_darwin().await;
        let answers = both(
            one(format!("launchctl print {target}"), answer),
            one(format!("launchctl print {}", domain()), Answer::exit(0)),
        );
        let scenario = Scenario::darwin().answers(answers);
        let text = run(&box_, &["service", "status"], &scenario).await;
        let unit = box_.launchd_path("com.acme.notes");
        assert_eq!(
            text,
            ran(
                0,
                &format!("com.acme.notes: {summary}\n  unit  {}\n", unit.display()),
                ""
            ),
            "{state}"
        );
        let json = invoke_view(&box_, &["service", "status"], "json", &scenario)
            .await
            .unwrap();
        assert_eq!(
            json,
            status_json_with(&unit, pid, running, state, Some(true)),
            "{state}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn a_unit_with_no_file_and_no_loaded_job_reads_not_installed_and_one_whose_job_runs_reads_its_state_and_pid()
 {
    let box_ = sandbox();
    let scenario = Scenario::default().answers(shown("inactive", 0));
    let json = invoke_view(&box_, &["service", "status"], "json", &scenario)
        .await
        .unwrap();
    let document: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(
        document,
        serde_json::json!({
            "installed": false,
            "label": "com.acme.notes",
            "notes": [],
            "running": false,
            "state": "not installed",
            "unit": box_.systemd_path("com.acme.notes"),
        })
    );
    let darwin = run(
        &box_,
        &["service", "status"],
        &Scenario::darwin().answers(not_loaded()),
    )
    .await;
    assert_eq!(
        darwin,
        ran(
            0,
            &format!(
                "com.acme.notes: not installed\n  unit  {}\n",
                box_.launchd_path("com.acme.notes").display()
            ),
            ""
        )
    );
    let orphan = run(
        &box_,
        &["service", "status"],
        &Scenario::default().answers(shown("active", 31)),
    )
    .await;
    assert_eq!(
        orphan.stdout,
        format!(
            "com.acme.notes: running (pid 31)\n  unit  {}\n",
            box_.systemd_path("com.acme.notes").display()
        )
    );
    // Status asks no session question of a unit that is not installed.
    assert!(
        !box_
            .calls()
            .iter()
            .any(|words| words.starts_with("loginctl"))
    );
}

#[tokio::test(start_paused = true)]
async fn a_show_that_exits_1_gives_unknown_with_its_note_and_exits_0() {
    let box_ = installed_linux().await;
    let scenario =
        Scenario::default().answers(both(shown("active", 1), one(SHOW, Answer::exit(1))));
    let result = run(&box_, &["service", "status"], &scenario).await;
    assert_eq!(
        result,
        ran(
            0,
            &format!(
                "com.acme.notes: unknown\n  unit  {}\n  note  systemctl --user could not report com.acme.notes.service (exit 1). Run systemctl --user status com.acme.notes.service to see why.\n",
                box_.systemd_path("com.acme.notes").display()
            ),
            ""
        )
    );
    let target = agent("com.acme.notes");
    let darwin = run(
        &box_,
        &["service", "status"],
        &Scenario::darwin().answers(one(format!("launchctl print {target}"), Answer::exit(5))),
    )
    .await;
    assert_eq!(darwin.status, 0);
    assert!(darwin.stdout.contains(&format!(
        "  note  launchctl could not report {target} (exit 5). Run launchctl print {target} to see why.\n"
    )));
    let missing = run(
        &box_,
        &["service", "status"],
        &Scenario::default().missing("systemctl"),
    )
    .await;
    assert_eq!(missing.status, 0);
    assert!(missing.stdout.contains(
        "  note  notes cannot find systemctl. Install systemd, or run the command where it is available.\n"
    ));
}

#[tokio::test(start_paused = true)]
async fn a_read_that_exits_143_or_137_on_its_own_is_an_exit_and_not_a_read_that_ran_out() {
    let box_ = installed_linux().await;
    for code in [143, 137] {
        let scenario =
            Scenario::default().answers(both(shown("active", 1), one(SHOW, Answer::exit(code))));
        let result = run(&box_, &["service", "status"], &scenario).await;
        assert_eq!(result.status, 0, "{code}");
        assert!(
            result.stdout.contains(&format!(
                "  note  systemctl --user could not report com.acme.notes.service (exit {code}). Run systemctl --user status com.acme.notes.service to see why.\n"
            )),
            "{code}: {}",
            result.stdout
        );
    }
}

#[tokio::test(start_paused = true)]
async fn linger_no_and_a_print_of_the_domain_that_exits_113_add_their_notes() {
    let box_ = installed_linux().await;
    let answers = both(
        shown("active", 4120),
        one(linger_read(), Answer::stdout("Linger=no\n")),
    );
    let linger = run(
        &box_,
        &["service", "status"],
        &Scenario::default().answers(answers),
    )
    .await;
    assert_eq!(
        linger.stdout,
        format!(
            "com.acme.notes: running (pid 4120)\n  unit  {}\n  note  Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.\n",
            box_.systemd_path("com.acme.notes").display()
        )
    );
    let darwin = installed_darwin().await;
    let answers = both(
        not_loaded(),
        one(format!("launchctl print {}", domain()), Answer::exit(113)),
    );
    let session = run(
        &darwin,
        &["service", "status"],
        &Scenario::darwin().answers(answers),
    )
    .await;
    assert_eq!(
        session.stdout,
        format!(
            "com.acme.notes: not loaded, starts at next login\n  unit  {}\n  note  There is no login session, so com.acme.notes starts when you log in.\n",
            darwin.launchd_path("com.acme.notes").display()
        )
    );
}

#[cfg(feature = "localization")]
#[tokio::test(start_paused = true)]
async fn a_view_that_replaces_a_service_text_prints_the_merged_results_notes_in_the_run_language() {
    let box_ = installed_linux().await;
    let scenario = Scenario::default()
        .answers(both(
            shown("active", 4120),
            one(linger_read(), Answer::stdout("Linger=no\n")),
        ))
        .with_env("LANG", "de_DE.UTF-8")
        .installed(Callback::Extras)
        .status(Callback::Extras)
        .german_notes();
    for child in ["install", "status"] {
        let text = run(&box_, &["service", child], &scenario).await;
        assert_eq!(
            text.stdout,
            "127.0.0.1:8080\nLingering ist aus, also hält com.acme.notes beim Abmelden an.\n",
            "{child}: {}",
            text.stderr
        );
        let json = invoke_view(&box_, &["service", child], "json", &scenario)
            .await
            .unwrap();
        let document: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(document["listen"], json!("127.0.0.1:8080"));
        assert_eq!(
            document["notes"],
            json!([
                "Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running."
            ])
        );
    }
}

#[tokio::test(start_paused = true)]
async fn the_authors_members_follow_looms_in_status_print_under_the_notes_and_the_callback_receives_looms_result()
 {
    let box_ = installed_linux().await;
    let answers = both(
        shown("active", 4120),
        one(linger_read(), Answer::stdout("State=active\nLinger=no\n")),
    );
    let scenario = Scenario::default()
        .answers(answers)
        .output("logs/notes.log")
        .status(Callback::Extras);
    let result = run(&box_, &["service", "status"], &scenario).await;
    let note = "Lingering is off, so com.acme.notes stops when you log out. Run loginctl enable-linger to keep it running.";
    let output = box_.home.join("logs/notes.log");
    assert_eq!(
        result,
        ran(
            0,
            &format!(
                "com.acme.notes: running (pid 4120)\n  unit    {}\n  output  {} (file missing)\n  note    {note}\n  health  ok, v1.5.0\n  listen  127.0.0.1:8080\n  port    8080\n  secure  false\n",
                box_.systemd_path("com.acme.notes").display(),
                output.display()
            ),
            ""
        )
    );
    let log = box_.callback_log.lock().unwrap().clone().unwrap();
    assert!(!log.aborted);
    assert_eq!(log.platform, "linux");
    assert_eq!(
        log.result,
        json!({
            "label": "com.acme.notes",
            "unit": box_.systemd_path("com.acme.notes"),
            "installed": true,
            "running": true,
            "state": "active",
            "pid": 4120,
            "session": { "loggedIn": true, "lingering": false },
            "notes": [note],
            "output": { "path": output, "exists": false },
        })
    );
    let json = invoke_view(&box_, &["service", "status"], "json", &scenario)
        .await
        .unwrap();
    let document: serde_json::Value = serde_json::from_str(&json).unwrap();
    let keys: Vec<&str> = document
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        [
            "label",
            "unit",
            "installed",
            "running",
            "state",
            "pid",
            "session",
            "notes",
            "output",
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
    assert_eq!(document["nothing"], serde_json::Value::Null);
}

#[tokio::test(start_paused = true)]
async fn a_reserved_name_the_status_callback_returns_is_dropped_and_looms_value_stands_even_where_loom_omits_it()
 {
    let box_ = installed_linux().await;
    let scenario = Scenario::default()
        .answers(shown("failed", 0))
        .status(Callback::Reserved);
    let document = read_status(&box_, &scenario).await;
    assert_eq!(document["label"], "com.acme.notes");
    assert!(document.get("pid").is_none());
    assert_eq!(document["listen"], "127.0.0.1:8080");
}

#[tokio::test(start_paused = true)]
async fn an_applications_override_of_the_status_view_receives_the_merged_result_and_leaves_the_json()
 {
    let box_ = installed_linux().await;
    let scenario = Scenario::default()
        .answers(shown("active", 4120))
        .status(Callback::Extras)
        .override_status();
    let text = run(&box_, &["service", "status"], &scenario).await;
    assert_eq!(
        text,
        ran(0, "com.acme.notes is active on 127.0.0.1:8080.\n", "")
    );
    let document = read_status(&box_, &scenario).await;
    assert_eq!(document["state"], "active");
    assert_eq!(document["listen"], "127.0.0.1:8080");
}

#[tokio::test(start_paused = true)]
async fn the_status_callback_is_not_called_for_a_unit_that_is_not_installed_and_one_that_fails_exits_1_with_no_report()
 {
    let box_ = sandbox();
    let missing = run(
        &box_,
        &["service", "status"],
        &Scenario::default()
            .answers(shown("inactive", 0))
            .status(Callback::Throw),
    )
    .await;
    assert_eq!(missing.status, 0);
    assert!(box_.callback_log.lock().unwrap().is_none());
    let installed = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(installed.status, 0);
    let thrown = run(
        &box_,
        &["service", "status"],
        &Scenario::default()
            .answers(shown("active", 1))
            .status(Callback::Throw),
    )
    .await;
    assert_eq!(thrown.status, 1);
    assert_eq!(thrown.stdout, "");
    assert!(box_.callback_log.lock().unwrap().is_some());
}

#[cfg(feature = "format")]
#[tokio::test(start_paused = true)]
async fn the_installed_formatter_selects_json_and_jsonl_for_status() {
    let box_ = installed_linux().await;
    let scenario = Scenario::default().answers(shown("active", 4120));
    let json = run(&box_, &["service", "status", "--format", "json"], &scenario).await;
    assert_eq!(json.status, 0, "{}", json.stderr);
    assert_eq!(
        json.stdout,
        status_json(
            &box_.systemd_path("com.acme.notes"),
            Some(4120),
            true,
            "active"
        )
    );
    let jsonl = run(
        &box_,
        &["service", "status", "--format", "jsonl"],
        &scenario,
    )
    .await;
    assert_eq!(jsonl.status, 0, "{}", jsonl.stderr);
    assert_eq!(
        jsonl.stdout,
        format!(
            "{{\"label\":\"com.acme.notes\",\"unit\":{},\"installed\":true,\"running\":true,\"state\":\"active\",\"pid\":4120,\"notes\":[]}}\n",
            serde_json::to_string(&box_.systemd_path("com.acme.notes").to_string_lossy()).unwrap()
        )
    );
}

#[tokio::test]
async fn status_fails_below_a_link_whose_folder_is_gone_naming_the_unit() {
    let box_ = installed_linux().await;
    let unit = box_.unit_path("linux");
    let folder = unit.parent().unwrap();
    fs::remove_dir_all(folder).unwrap();
    std::os::unix::fs::symlink(box_.root.join("gone"), folder).unwrap();
    let result = run(&box_, &["service", "status"], &Scenario::default()).await;
    assert_eq!(
        result,
        ran(
            1,
            "",
            &format!(
                "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
                unit.display()
            )
        )
    );
}
