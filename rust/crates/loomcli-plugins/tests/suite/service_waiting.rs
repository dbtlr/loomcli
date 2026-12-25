//! Ports the `waiting` cases of `service.test.ts` and the read cases of `service-reads.test.ts`: a
//! run cancelled while launchd's unload is polled, during a manager call, and during a status read
//! exits 130, and a status read that runs out ends at the 5-second limit with `SIGKILL` and reads
//! `unknown`. A manager that ignores `SIGTERM` is a child of `service_support::deaf`, which wraps
//! the mock process, because the mock ends a child at once on any ending signal.

use crate::service_support;
use std::fs;
use std::time::Duration;
use tokio::time::Instant;

use crate::service_support::{
    Answer, Answers, ObservedService, SHOW, Scenario, UID, agent, bootstrapping, both,
    committed_record, lines, one, ran, run, sandbox, turns,
};

#[tokio::test(start_paused = true)]
async fn a_run_cancelled_while_the_launchd_unload_is_polled_exits_130_and_leaves_the_record() {
    let box_ = sandbox();
    let installed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(installed.status, 0);
    let before = fs::read_to_string(box_.darwin_record()).unwrap();
    let scenario = Scenario::darwin().answers(turns(
        format!("launchctl print {}", agent("com.acme.notes")),
        vec![Answer::exit(0), Answer::exit(0).abort()],
    ));
    let result = run(&box_, &["service", "stop"], &scenario).await;
    assert_eq!(result.status, 130, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert!(!lines(&result.stderr).join("\n").contains("Stopped"));
    assert_eq!(fs::read_to_string(box_.darwin_record()).unwrap(), before);
    assert_eq!(
        fs::read_to_string(box_.launchd_path("com.acme.notes")).unwrap(),
        box_.pinned_plist()
    );
}

#[tokio::test(start_paused = true)]
async fn a_run_cancelled_during_a_manager_call_ends_the_call_and_exits_130_with_the_record_the_module_left()
 {
    let box_ = sandbox();
    let scenario = Scenario::default().answers(one(
        "systemctl --user restart com.acme.notes.service",
        Answer::hang().abort(),
    ));
    let result = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 130, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    let systemd = box_.config.join("systemd");
    assert_eq!(
        fs::read_to_string(box_.linux_record()).unwrap(),
        committed_record(
            &[&systemd, &systemd.join("user")],
            &box_.systemd_path("com.acme.notes"),
            &box_.pinned_unit()
        )
    );
}

#[tokio::test(start_paused = true)]
async fn an_accepted_systemd_install_fails_when_the_process_has_exited() {
    accepted_install_with_early_exit("linux").await;
}

#[tokio::test(start_paused = true)]
async fn an_accepted_launchd_install_fails_when_the_process_has_exited() {
    accepted_install_with_early_exit("darwin").await;
}

async fn accepted_install_with_early_exit(platform: &str) {
    let box_ = sandbox();
    let print = format!("launchctl print {}", agent("com.acme.notes"));
    let scenario = if platform == "linux" {
        Scenario::default().answers(one(
                SHOW,
                Answer::stdout("ActiveState=activating\nSubState=auto-restart\nNRestarts=0\nExecMainCode=1\nExecMainStatus=78\n"),
            ))
    } else {
        Scenario::darwin().answers(turns(
            &print,
            vec![
                Answer::exit(113),
                Answer::stdout(
                    "\tstate = spawn scheduled\n\truns = 1\n\tlast exit code = 78: EX_CONFIG\n",
                ),
            ],
        ))
    };
    let result = run(&box_, &["service", "install"], &scenario).await;
    let (path, record, manager, report) = if platform == "linux" {
        (
            box_.systemd_path("com.acme.notes"),
            box_.linux_record(),
            "systemd",
            "systemctl --user status com.acme.notes.service",
        )
    } else {
        (
            box_.launchd_path("com.acme.notes"),
            box_.darwin_record(),
            "launchd",
            print.as_str(),
        )
    };
    assert_eq!(result.status, 1, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert_eq!(
        lines(&result.stderr),
        [
            format!("Wrote {}.", path.display()),
            format!(
                "com.acme.notes started, then exited with 78, and {manager} keeps restarting it. Run {report} to see why, or notes service stop to stop it."
            ),
        ]
    );
    assert!(path.is_file());
    assert!(record.is_file());
}

#[tokio::test(start_paused = true)]
async fn ordinary_systemd_status_reports_pending_restarts_and_exits_zero() {
    ordinary_status_with_pending_restart("linux").await;
}

#[tokio::test(start_paused = true)]
async fn ordinary_launchd_status_reports_pending_restarts_and_exits_zero() {
    ordinary_status_with_pending_restart("darwin").await;
}

async fn ordinary_status_with_pending_restart(platform: &str) {
    let box_ = sandbox();
    let systemd_answer = Answer::stdout(
        "ActiveState=activating\nSubState=auto-restart\nNRestarts=3\nResult=success\nExecMainCode=1\nExecMainStatus=0\n",
    );
    let print = format!("launchctl print {}", agent("com.acme.notes"));
    let (scenario, path) = if platform == "linux" {
        (
            Scenario::default().answers(one(SHOW, systemd_answer)),
            box_.systemd_path("com.acme.notes"),
        )
    } else {
        (
            Scenario::darwin().answers(one(
                print,
                Answer::stdout("\tstate = spawn scheduled\n\truns = 4\n\tlast exit code = 0\n"),
            )),
            box_.launchd_path("com.acme.notes"),
        )
    };
    let result = run(&box_, &["service", "status"], &scenario).await;
    assert_eq!(
        result,
        ran(
            0,
            &format!(
                "com.acme.notes: restarting (exit 0, restarts 3)\n  unit  {}\n",
                path.display()
            ),
            ""
        )
    );
}

fn shown(active: &str, pid: u32) -> Answers {
    both(
        one(
            SHOW,
            Answer::stdout(&format!("ActiveState={active}\nMainPID={pid}\n")),
        ),
        one(
            format!("loginctl show-user {UID} --property=State --property=Linger"),
            Answer::stdout("Linger=yes\n"),
        ),
    )
}

async fn installed_linux() -> service_support::Sandbox {
    let box_ = sandbox();
    let installed = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    box_
}

#[tokio::test(start_paused = true)]
async fn a_run_cancelled_during_the_read_exits_130_with_no_note() {
    let box_ = installed_linux().await;
    let result = run(
        &box_,
        &["service", "status"],
        &Scenario::default().answers(both(shown("active", 1), one(SHOW, Answer::hang().abort()))),
    )
    .await;
    assert_eq!(result.status, 130, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert!(!result.stderr.contains("did not report"));
}

#[tokio::test(start_paused = true)]
async fn a_state_read_that_ignores_sigterm_ends_at_5_seconds_with_sigkill_and_reads_unknown() {
    let box_ = installed_linux().await;
    let result = run(
        &box_,
        &["service", "status"],
        &Scenario::default()
            .answers(shown("active", 1))
            .deaf(SHOW, false),
    )
    .await;
    assert_eq!(
        result,
        ran(
            0,
            &format!(
                "com.acme.notes: unknown\n  unit  {}\n  note  systemctl --user did not report com.acme.notes.service within 5 seconds, so status ended the call. Run systemctl --user status com.acme.notes.service to see why.\n",
                box_.systemd_path("com.acme.notes").display()
            ),
            ""
        )
    );
    assert_eq!(
        *box_.kills.lock().unwrap(),
        [loomcli_core::KillSignal::Kill]
    );
}

#[tokio::test(start_paused = true)]
async fn a_shutdown_while_a_read_ignores_sigterm_kills_it_with_sigkill_before_the_limit() {
    let box_ = installed_linux().await;
    let started = std::time::Instant::now();
    let result = run(
        &box_,
        &["service", "status"],
        &Scenario::default()
            .answers(shown("active", 1))
            .deaf(SHOW, true),
    )
    .await;
    assert!(started.elapsed() < std::time::Duration::from_secs(5));
    assert_eq!(result.status, 143, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert!(!result.stderr.contains("did not report"));
    assert!(
        box_.kills
            .lock()
            .unwrap()
            .contains(&loomcli_core::KillSignal::Kill)
    );
}

#[tokio::test(start_paused = true)]
async fn each_start_window_read_has_five_seconds_from_its_own_start() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        let scenario = observed
            .after_bootstrap(vec![
                observed.running(4120, 3).after(Duration::from_millis(4500)),
                Answer::hang(),
            ])
            .real_waits();
        let started = Instant::now();
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(started.elapsed(), Duration::from_millis(12_500));
        assert_eq!(result.status, 1);
        assert_eq!(result.stdout, "");
        let (manager, target) = if observed.linux {
            ("systemctl --user", "com.acme.notes.service".to_owned())
        } else {
            ("launchctl", agent("com.acme.notes"))
        };
        assert_eq!(
            lines(&result.stderr),
            [
                format!("Wrote {}.", observed.path.display()),
                format!(
                    "{manager} did not report {target} within 5 seconds, so install ended the call. Run {} to see why.",
                    observed.report
                ),
            ]
        );
        assert!(observed.path.is_file());
        assert!(observed.record.is_file());
        assert_eq!(
            box_.calls()
                .iter()
                .filter(|call| **call == observed.status)
                .count(),
            if observed.linux { 2 } else { 3 }
        );
        // On launchd the session check precedes the bootstrap; the start window reads no session.
        let sessions = box_
            .calls()
            .into_iter()
            .filter(|call| *call == observed.session)
            .count();
        assert_eq!(sessions, usize::from(!observed.linux));
        if !observed.linux {
            assert_eq!(box_.calls()[0], observed.session);
        }
    }
}

#[tokio::test(start_paused = true)]
async fn cancellation_ends_either_the_start_window_or_its_second_read() {
    for platform in ["linux", "darwin"] {
        for elapsed in [100, 3100] {
            let box_ = sandbox();
            let observed = ObservedService::new(&box_, platform);
            let mut scenario = observed
                .after_bootstrap(vec![observed.running(4120, 3), Answer::hang()])
                .real_waits();
            let cancellation_at = Duration::from_millis(elapsed);
            scenario.cancel_after = Some(cancellation_at);
            let started = Instant::now();
            let result = run(&box_, &["service", "install"], &scenario).await;
            assert_eq!(started.elapsed(), cancellation_at);
            assert_eq!(result.status, 130);
            assert_eq!(result.stdout, "");
            assert_eq!(
                lines(&result.stderr),
                [format!("Wrote {}.", observed.path.display())]
            );
            assert!(observed.record.is_file());
            let reads = box_
                .calls()
                .iter()
                .filter(|call| **call == observed.status)
                .count();
            assert_eq!(
                reads,
                1 + usize::from(!observed.linux) + usize::from(elapsed == 3100)
            );
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_start_waits_for_an_unbounded_manager_call_before_the_window() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        observed.write_unit();
        let change = if observed.linux {
            "systemctl --user start com.acme.notes.service".to_owned()
        } else {
            format!("launchctl kickstart {}", agent("com.acme.notes"))
        };
        let answer = observed.running(4120, 3);
        let answers = if observed.linux {
            both(
                one(&observed.status, answer),
                one(&change, Answer::exit(0).after(Duration::from_secs(6))),
            )
        } else {
            turns(
                &observed.status,
                vec![answer.clone().after(Duration::from_secs(6)), answer],
            )
        };
        let started = Instant::now();
        let result = run(
            &box_,
            &["service", "start"],
            &observed.scenario.answers(answers).real_waits(),
        )
        .await;
        assert_eq!(started.elapsed(), Duration::from_secs(9));
        assert_eq!(result, ran(0, "", "✔ Started com.acme.notes (pid 4120).\n"));
        let expected = if observed.linux {
            vec![&change, &observed.status, &observed.status]
        } else {
            vec![
                &observed.session,
                &observed.status,
                &change,
                &observed.status,
                &observed.status,
            ]
        };
        assert_eq!(box_.calls().iter().collect::<Vec<_>>(), expected);
    }
}

#[tokio::test(start_paused = true)]
async fn status_check_reports_an_unknown_final_state_after_its_second_read_times_out() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let observed = ObservedService::new(&box_, platform);
        observed.write_unit();
        let scenario = observed
            .scenario
            .clone()
            .answers(turns(
                &observed.status,
                vec![observed.running(4120, 3), Answer::hang()],
            ))
            .real_waits();
        let started = Instant::now();
        let result = run(&box_, &["service", "status", "--check"], &scenario).await;
        assert_eq!(started.elapsed(), Duration::from_secs(8));
        let (manager, target) = if observed.linux {
            ("systemctl --user", "com.acme.notes.service".to_owned())
        } else {
            ("launchctl", agent("com.acme.notes"))
        };
        assert_eq!(
            result,
            ran(
                1,
                &format!(
                    "com.acme.notes: unknown\n  unit  {}\n  note  {manager} did not report {target} within 5 seconds, so status ended the call. Run {} to see why.\n",
                    observed.path.display(),
                    observed.report,
                ),
                &format!(
                    "The state of com.acme.notes is unknown. Run {} to see why.\n",
                    observed.report
                )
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
