//! Ports the `installing` cases of `service.test.ts`: the pinned unit and plist, the record, the
//! manager calls of `install` in order, the unchanged line, the quoting of odd words, and an
//! install after the label changed, and the mode an unchanged install leaves on a unit.

use crate::service_support;
use std::fs;
use std::os::unix::fs::PermissionsExt;

use crate::service_support::{
    Answer, ObservedService, SHOW, Scenario, agent, bootstrapping, committed_record, digest_of,
    domain, domain_read, lines, linger_read, loaded, one, ran, run, sandbox, started_text, turns,
};

#[tokio::test(start_paused = true)]
async fn systemd_renders_environment_output_and_timeout_and_uninstall_keeps_output() {
    let box_ = sandbox();
    let bin = box_.root.join("bin");
    let output = box_.home.join("logs/nested/notes \"%$.log");
    let zed = "space \"quote\" & < > % $HOME \\tail\nnext\rreturn\ttab";
    let scenario = Scenario::default()
        .with_env("PATH", bin.to_str().unwrap())
        .environment([("ZED", zed), ("EMPTY", "")])
        .output("logs/nested/notes \"%$.log")
        .stop_timeout(180_001);
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    assert!(
        installed
            .stdout
            .starts_with("Installed com.acme.notes and started it (pid 4120).\n"),
        "{}",
        installed.stdout
    );
    assert!(output.parent().unwrap().is_dir());
    assert!(!output.exists());

    let directives = [
        "Environment=\"EMPTY=\"".to_owned(),
        format!("Environment=\"PATH={}\"", bin.display()),
        r#"Environment="ZED=space \"quote\" & < > %% $HOME \\tail\nnext\rreturn\ttab""#.to_owned(),
        format!(
            "StandardOutput=append:{}/logs/nested/notes \"%%$.log",
            box_.home.display()
        ),
        format!(
            "StandardError=append:{}/logs/nested/notes \"%%$.log",
            box_.home.display()
        ),
        "TimeoutStopSec=180001ms".to_owned(),
    ];
    assert_eq!(
        fs::read_to_string(box_.unit_path("linux")).unwrap(),
        box_.pinned_unit().replace(
            "\n\n[Install]",
            &format!("\n{}\n\n[Install]", directives.join("\n"))
        )
    );

    fs::write(&output, "service output\n").unwrap();
    let again = scenario
        .clone()
        .environment([("EMPTY", ""), ("ZED", zed)])
        .output("logs/unused/../nested/./notes \"%$.log");
    let reinstalled = run(&box_, &["service", "install"], &again).await;
    assert_eq!(reinstalled.status, 0, "{}", reinstalled.stderr);
    assert!(reinstalled.stderr.contains("is unchanged."));
    let uninstalled = run(&box_, &["service", "uninstall"], &scenario).await;
    assert_eq!(uninstalled.status, 0, "{}", uninstalled.stderr);
    assert_eq!(fs::read_to_string(output).unwrap(), "service output\n");
}

#[tokio::test(start_paused = true)]
async fn launchd_renders_environment_and_output_as_xml_and_rounds_timeout_up() {
    let box_ = sandbox();
    let bin = box_.root.join("bin");
    let output = box_.home.join("logs/notes & < > \" ' %$.log");
    let scenario = Scenario::darwin()
        .answers(bootstrapping("com.acme.notes", []))
        .with_env("PATH", bin.to_str().unwrap())
        .environment([
            (
                "ZED",
                "space \"quote\" & < > % $HOME \\tail\nnext\rreturn\ttab",
            ),
            ("EMPTY", ""),
        ])
        .output(output.to_str().unwrap())
        .stop_timeout(180_001);
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    assert!(
        installed
            .stdout
            .starts_with("Installed com.acme.notes and started it.\n"),
        "{}",
        installed.stdout
    );
    assert!(output.parent().unwrap().is_dir());
    assert!(!output.exists());

    let path = format!(
        "  <string>{}/logs/notes &amp; &lt; &gt; &quot; &apos; %$.log</string>",
        box_.home.display()
    );
    let directives = [
        "  <key>EnvironmentVariables</key>",
        "  <dict>",
        "    <key>EMPTY</key>",
        "    <string></string>",
        "    <key>PATH</key>",
        &format!("    <string>{}</string>", bin.display()),
        "    <key>ZED</key>",
        "    <string>space &quot;quote&quot; &amp; &lt; &gt; % $HOME \\tail\nnext&#13;return\ttab</string>",
        "  </dict>",
        "  <key>StandardOutPath</key>",
        &path,
        "  <key>StandardErrorPath</key>",
        &path,
        "  <key>ExitTimeOut</key>",
        "  <integer>181</integer>",
    ];
    assert_eq!(
        fs::read_to_string(box_.unit_path("darwin")).unwrap(),
        box_.pinned_plist().replace(
            "\n</dict>",
            &format!("\n{}\n</dict>", directives.join("\n"))
        )
    );
}

#[tokio::test(start_paused = true)]
async fn launchd_escapes_environment_variable_names_as_xml_keys() {
    let box_ = sandbox();
    let scenario = Scenario::darwin()
        .answers(bootstrapping("com.acme.notes", []))
        .environment([("A&B<C", "value")]);
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    let plist = fs::read_to_string(box_.unit_path("darwin")).unwrap();
    assert!(
        plist.contains("    <key>A&amp;B&lt;C</key>\n    <string>value</string>\n"),
        "{plist}"
    );
}

#[tokio::test(start_paused = true)]
async fn a_distributed_install_on_linux_writes_the_pinned_unit_records_it_and_reloads_enables_and_restarts_and_a_second_is_unchanged()
 {
    let box_ = sandbox();
    let result = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    let unit = box_.systemd_path("com.acme.notes");
    assert_eq!(result.stdout, started_text(&unit, true, Some(4120)));
    assert_eq!(
        lines(&result.stderr),
        [format!("Wrote {}.", unit.display())]
    );
    assert_eq!(fs::read_to_string(&unit).unwrap(), box_.pinned_unit());
    let systemd = box_.config.join("systemd");
    assert_eq!(
        fs::read_to_string(box_.linux_record()).unwrap(),
        committed_record(
            &[&systemd, &systemd.join("user")],
            &unit,
            &box_.pinned_unit()
        )
    );
    assert_eq!(
        box_.calls(),
        [
            "systemctl --user daemon-reload",
            "systemctl --user enable com.acme.notes.service",
            "systemctl --user restart com.acme.notes.service",
            SHOW,
            SHOW,
            &linger_read(),
        ]
    );
    box_.clear_calls();
    let second = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(second.status, 0);
    assert_eq!(second.stdout, started_text(&unit, false, Some(4120)));
    assert_eq!(
        lines(&second.stderr),
        [format!("{} is unchanged.", unit.display())]
    );
    assert_eq!(
        box_.calls(),
        [
            "systemctl --user enable com.acme.notes.service",
            "systemctl --user restart com.acme.notes.service",
            SHOW,
            SHOW,
            &linger_read(),
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn install_after_a_refused_commit_reloads_the_manager_and_commits_the_record() {
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    let record = box_.linux_record();
    let committed = fs::read_to_string(&record).unwrap();
    // The unit had been written when the record's folder refused the commit.
    let pending = committed
        .replace("\"state\":\"committed\"", "\"state\":\"pending\"")
        .replace("\"digest\":", "\"prior\":null,\"intended\":");
    fs::write(&record, pending).unwrap();
    box_.clear_calls();

    let result = run(&box_, &["service", "install"], &scenario).await;

    assert_eq!(
        result,
        ran(
            0,
            &started_text(&box_.unit_path("linux"), true, Some(4120)),
            &format!("ℹ Wrote {}.\n", box_.unit_path("linux").display())
        )
    );
    assert_eq!(
        box_.calls(),
        [
            "systemctl --user daemon-reload",
            "systemctl --user enable com.acme.notes.service",
            "systemctl --user restart com.acme.notes.service",
            SHOW,
            SHOW,
            &linger_read(),
        ]
    );
    assert_eq!(fs::read_to_string(record).unwrap(), committed);
}

#[tokio::test(start_paused = true)]
async fn install_commits_a_pending_record_when_the_unchanged_units_folder_is_unwritable() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    let record = box_.linux_record();
    let committed = fs::read_to_string(&record).unwrap();
    let pending = committed
        .replace("\"state\":\"committed\"", "\"state\":\"pending\"")
        .replace("\"digest\":", "\"prior\":null,\"intended\":");
    fs::write(&record, pending).unwrap();
    let unit = box_.unit_path("linux");
    let folder = unit.parent().unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "install"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(
        result,
        ran(
            0,
            &started_text(&unit, true, Some(4120)),
            &format!("ℹ Wrote {}.\n", unit.display())
        )
    );
    assert_eq!(fs::read_to_string(record).unwrap(), committed);
}

#[tokio::test(start_paused = true)]
async fn a_distributed_install_on_darwin_writes_the_pinned_plist_enables_and_bootstraps_and_a_second_unloads_waits_and_bootstraps_changed_or_not()
 {
    let box_ = sandbox();
    let plist = box_.launchd_path("com.acme.notes");
    let target = agent("com.acme.notes");
    let first = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    assert_eq!(first.stdout, started_text(&plist, true, None));
    assert_eq!(
        lines(&first.stderr),
        [format!("Wrote {}.", plist.display())]
    );
    assert_eq!(fs::read_to_string(&plist).unwrap(), box_.pinned_plist());
    let record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(box_.darwin_record()).unwrap()).unwrap();
    assert_eq!(
        record["files"],
        serde_json::json!([{ "digest": digest_of(&box_.pinned_plist()), "path": plist }])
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

    box_.clear_calls();
    let again = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping(
            "com.acme.notes",
            [Answer::exit(0).after(std::time::Duration::from_secs(6))],
        )),
    )
    .await;
    assert_eq!(again.status, 0, "{}", again.stderr);
    assert_eq!(again.stdout, started_text(&plist, false, None));
    assert_eq!(
        lines(&again.stderr),
        [format!("{} is unchanged.", plist.display())]
    );
    assert_eq!(
        box_.calls(),
        [
            domain_read(),
            format!("launchctl enable {target}"),
            format!("launchctl bootout {target}"),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
            format!("launchctl bootstrap {} {}", domain(), plist.display()),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
        ]
    );

    box_.clear_calls();
    let changed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().run(&["serve"]).answers(bootstrapping(
            "com.acme.notes",
            [Answer::exit(0), Answer::exit(0)],
        )),
    )
    .await;
    assert_eq!(changed.status, 0, "{}", changed.stderr);
    assert_eq!(changed.stdout, started_text(&plist, true, None));
    assert_eq!(
        box_.calls(),
        [
            domain_read(),
            format!("launchctl enable {target}"),
            format!("launchctl bootout {target}"),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
            format!("launchctl bootstrap {} {}", domain(), plist.display()),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
        ]
    );
    assert!(
        fs::read_to_string(&plist).unwrap().contains(
            "<string>/opt/notes/bin/notes</string>\n    <string>serve</string>\n  </array>"
        )
    );
}

#[tokio::test(start_paused = true)]
async fn an_interpreter_and_a_script_a_run_word_with_a_space_quote_dollar_and_percent_and_a_description_with_ampersand_and_angle_render_with_the_pinned_quoting()
 {
    let scenario = Scenario::default()
        .description(Some("Notes & <more> at 100%"))
        .program(&["/usr/bin/node", "/srv/my notes/main.js"])
        .run(&["serve", "--port", "a b\"c$d%e"]);
    let linux = sandbox();
    let result = run(&linux, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        fs::read_to_string(linux.systemd_path("com.acme.notes")).unwrap(),
        format!(
            "[Unit]\nDescription=Notes & <more> at 100%%\nStartLimitIntervalSec=0\n\n[Service]\nExecStart=\"/usr/bin/node\" \"/srv/my notes/main.js\" \"serve\" \"--port\" \"a b\\\"c$$d%%e\"\nWorkingDirectory={}\nRestart=always\nRestartSec=10\nSuccessExitStatus=130 143\n\n[Install]\nWantedBy=default.target\n",
            linux.home.display()
        )
    );
    let darwin = sandbox();
    let scenario = Scenario {
        platform: "darwin".to_owned(),
        answers: bootstrapping("com.acme.notes", []),
        ..scenario
    };
    let result = run(&darwin, &["service", "install"], &scenario).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(
        fs::read_to_string(darwin.launchd_path("com.acme.notes"))
            .unwrap()
            .contains("  <array>\n    <string>/usr/bin/node</string>\n    <string>/srv/my notes/main.js</string>\n    <string>serve</string>\n    <string>--port</string>\n    <string>a b&quot;c$d%e</string>\n  </array>")
    );
}

#[tokio::test(start_paused = true)]
async fn an_install_after_the_label_changed_stops_and_disables_the_earlier_unit_and_removes_its_file()
 {
    let box_ = sandbox();
    let first = run(
        &box_,
        &["service", "install"],
        &Scenario::default().label("com.acme.old"),
    )
    .await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let result = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        result.stdout,
        started_text(&box_.systemd_path("com.acme.notes"), true, Some(4120))
    );
    let old = box_.systemd_path("com.acme.old");
    assert_eq!(
        lines(&result.stderr),
        [
            format!("Wrote {}.", box_.systemd_path("com.acme.notes").display()),
            format!("Removed {}.", old.display()),
        ]
    );
    assert!(!old.exists());
    assert_eq!(
        box_.calls(),
        [
            "systemctl --user stop com.acme.old.service",
            "systemctl --user disable com.acme.old.service",
            "systemctl --user daemon-reload",
            "systemctl --user enable com.acme.notes.service",
            "systemctl --user restart com.acme.notes.service",
            SHOW,
            SHOW,
            &linger_read(),
        ]
    );
    let record: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(box_.linux_record()).unwrap()).unwrap();
    assert_eq!(
        record["files"],
        serde_json::json!([{
            "digest": digest_of(&box_.pinned_unit()),
            "path": box_.systemd_path("com.acme.notes"),
        }])
    );
}

#[tokio::test(start_paused = true)]
async fn an_install_after_an_earlier_one_failed_between_its_write_and_bootstrap_prints_the_unchanged_line_and_loads_the_plist_on_disk()
 {
    let box_ = sandbox();
    let plist = box_.launchd_path("com.acme.notes");
    let target = agent("com.acme.notes");
    let first = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(first.status, 0);
    box_.clear_calls();
    let failed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin()
            .run(&["serve"])
            .answers(service_support::both(
                loaded(),
                one(format!("launchctl enable {target}"), Answer::exit(1)),
            )),
    )
    .await;
    assert_eq!(failed.status, 1);
    assert_eq!(
        lines(&failed.stderr)[0],
        format!("Wrote {}.", plist.display())
    );
    assert_eq!(
        box_.calls(),
        [domain_read(), format!("launchctl enable {target}")]
    );
    box_.clear_calls();
    let rerun = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin()
            .run(&["serve"])
            .answers(bootstrapping("com.acme.notes", [Answer::exit(0)])),
    )
    .await;
    assert_eq!(rerun.status, 0, "{}", rerun.stderr);
    assert_eq!(rerun.stdout, started_text(&plist, false, None));
    assert_eq!(
        lines(&rerun.stderr),
        [format!("{} is unchanged.", plist.display())]
    );
    assert_eq!(
        box_.calls(),
        [
            domain_read(),
            format!("launchctl enable {target}"),
            format!("launchctl bootout {target}"),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
            format!("launchctl bootstrap {} {}", domain(), plist.display()),
            format!("launchctl print {target}"),
            format!("launchctl print {target}"),
        ]
    );
    assert!(!box_.calls().iter().any(|words| words.contains("kickstart")));
}

#[tokio::test(start_paused = true)]
async fn an_install_on_darwin_after_the_label_changed_unloads_the_earlier_agent_and_removes_its_plist()
 {
    let box_ = sandbox();
    let old = agent("com.acme.old");
    let answers = service_support::both(
        bootstrapping("com.acme.notes", []),
        one(format!("launchctl print {old}"), Answer::exit(113)),
    );
    let first = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin()
            .label("com.acme.old")
            .answers(bootstrapping("com.acme.old", [])),
    )
    .await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let result = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(answers),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(!box_.launchd_path("com.acme.old").exists());
    assert_eq!(
        box_.calls()[..2],
        [
            format!("launchctl bootout {old}"),
            format!("launchctl print {old}")
        ]
    );
}

#[tokio::test(start_paused = true)]
async fn an_application_with_no_description_renders_its_name_as_the_description() {
    let box_ = sandbox();
    let result = run(
        &box_,
        &["service", "install"],
        &Scenario::default().description(None),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(
        fs::read_to_string(box_.systemd_path("com.acme.notes"))
            .unwrap()
            .contains("\nDescription=notes\n")
    );
}

#[tokio::test(start_paused = true)]
async fn a_description_with_a_line_break_installs_with_a_space_in_its_place() {
    for line_break in ["\n", "\r\n"] {
        let box_ = sandbox();
        let result = run(
            &box_,
            &["service", "install"],
            &Scenario::default().description(Some(&format!("Keep notes{line_break}in sync."))),
        )
        .await;
        assert_eq!(result.status, 0, "{}", result.stderr);
        assert!(
            fs::read_to_string(box_.systemd_path("com.acme.notes"))
                .unwrap()
                .contains("\nDescription=Keep notes in sync.\n"),
            "{line_break:?}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn an_install_that_finds_a_unit_with_mode_644_unchanged_leaves_it_with_mode_600() {
    let linux = sandbox();
    let darwin = sandbox();
    let cases = [
        (
            &linux,
            linux.systemd_path("com.acme.notes"),
            Scenario::default(),
        ),
        (
            &darwin,
            darwin.launchd_path("com.acme.notes"),
            Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
        ),
    ];
    for (box_, path, scenario) in cases {
        let installed = run(box_, &["service", "install"], &scenario).await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        let again = run(box_, &["service", "install"], &scenario).await;
        assert_eq!(again.status, 0, "{}", again.stderr);
        assert!(again.stderr.contains("is unchanged."), "{}", again.stderr);
        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "{}", path.display());
    }
}

#[tokio::test(start_paused = true)]
async fn launchd_allows_the_first_launch_after_bootstrap_only() {
    let box_ = sandbox();
    let observed = ObservedService::new(&box_, "darwin");
    let pending = Answer::stdout("\tstate = spawn scheduled\n\truns = 0\n\tpid = 17\n");
    let running = Answer::stdout("\tstate = running\n\tpid = 4120\n\truns = 1\n");
    let report = run(
        &box_,
        &["service", "status"],
        &observed
            .scenario
            .clone()
            .answers(one(&observed.status, pending.clone())),
    )
    .await;
    assert_eq!(
        report,
        ran(
            0,
            &format!(
                "com.acme.notes: activating\n  unit  {}\n",
                observed.path.display()
            ),
            ""
        )
    );

    let started = run(
        &box_,
        &["service", "install"],
        &observed.after_bootstrap(vec![pending.clone(), running.clone()]),
    )
    .await;
    assert_eq!(started.status, 0, "{}", started.stderr);
    assert_eq!(
        started.stdout,
        started_text(&observed.path, true, Some(4120))
    );

    let refused = run(
        &box_,
        &["service", "start"],
        &observed.scenario.clone().answers(turns(
            &observed.status,
            vec![running.clone(), pending.clone(), running],
        )),
    )
    .await;
    assert_eq!(
        refused,
        ran(
            1,
            "",
            &format!(
                "com.acme.notes is activating. Run {} to see why.\n",
                observed.report
            )
        )
    );

    let restarted = run(
        &box_,
        &["service", "restart"],
        &observed.after_bootstrap(vec![
            pending,
            Answer::stdout("\tstate = running\n\tpid = 4120\n\truns = 2\n"),
        ]),
    )
    .await;
    assert_eq!(
        restarted,
        ran(
            1,
            "",
            &format!(
                "com.acme.notes restarted during the check. Run {} to see why.\n",
                observed.report
            )
        )
    );
}

#[tokio::test(start_paused = true)]
async fn an_output_folder_under_one_the_user_can_write_but_not_search_asks_for_both_permissions() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let parent = box_.home.join("logs");
    fs::create_dir(&parent).unwrap();
    fs::set_permissions(&parent, fs::Permissions::from_mode(0o600)).unwrap();
    let scenario = Scenario::default().output("logs/notes/console.log");

    let result = run(&box_, &["service", "install"], &scenario).await;

    fs::set_permissions(&parent, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(
        result,
        ran(
            1,
            "",
            &format!(
                "Cannot create the service output folder {} because you do not have permission to write or search there. Make the location writable and searchable, then run notes service install again.\n",
                parent.join("notes").display()
            )
        )
    );
    assert!(!box_.unit_path("linux").exists());
    assert_eq!(box_.calls(), Vec::<String>::new());
}

#[tokio::test(start_paused = true)]
async fn every_child_that_looks_for_the_unit_names_it_when_its_folder_cannot_be_searched() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let unit = box_.unit_path("linux");
    let folder = unit.parent().unwrap();
    fs::create_dir_all(folder).unwrap();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o600)).unwrap();
    let mut results = Vec::new();
    for child in ["status", "start", "stop", "restart", "uninstall"] {
        results.push(run(&box_, &["service", child], &Scenario::default()).await);
    }
    fs::set_permissions(folder, fs::Permissions::from_mode(0o755)).unwrap();
    for result in results {
        assert_eq!(
            result,
            ran(
                1,
                "",
                &format!(
                    "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.\n",
                    unit.display()
                )
            )
        );
    }
    assert_eq!(box_.calls(), Vec::<String>::new());
}

#[tokio::test(start_paused = true)]
async fn uninstall_names_a_record_folder_it_cannot_list_before_it_stops_or_disables_the_unit() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    box_.clear_calls();
    let record = box_.linux_record();
    let folder = record.parent().unwrap().to_owned();
    let unit = fs::read_to_string(box_.unit_path("linux")).unwrap();
    let held = fs::read_to_string(&record).unwrap();
    // The record reads by name, and the folder that holds it cannot be listed.
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o300)).unwrap();

    let result = run(&box_, &["service", "uninstall"], &scenario).await;

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(
        result,
        ran(
            1,
            "",
            &format!(
                "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.\n",
                folder.display()
            )
        )
    );
    assert_eq!(box_.calls(), Vec::<String>::new());
    assert_eq!(fs::read_to_string(box_.unit_path("linux")).unwrap(), unit);
    assert_eq!(fs::read_to_string(record).unwrap(), held);
}

/// The start window, which a mock process records and ends at once.
const START_WINDOW: std::time::Duration = std::time::Duration::from_secs(3);

#[tokio::test(start_paused = true)]
async fn install_start_and_restart_of_a_running_unit_each_record_one_start_window_wait_and_spend_no_real_time()
 {
    let box_ = sandbox();
    let scenario = Scenario::default();
    let began = tokio::time::Instant::now();
    for words in [
        ["service", "install"],
        ["service", "start"],
        ["service", "restart"],
    ] {
        let (result, waited) = service_support::run_waited(&box_, &words, &scenario).await;
        assert_eq!(result.status, 0, "{}: {}", words[1], result.stderr);
        assert_eq!(waited, vec![START_WINDOW], "{}", words[1]);
    }
    assert_eq!(
        began.elapsed(),
        std::time::Duration::ZERO,
        "the waits advanced Tokio's clock"
    );
}

#[tokio::test(start_paused = true)]
async fn a_launchd_unload_poll_records_one_wait_per_poll_and_spends_no_real_time() {
    let box_ = sandbox();
    let installed = run(
        &box_,
        &["service", "install"],
        &Scenario::darwin().answers(bootstrapping("com.acme.notes", [])),
    )
    .await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    let scenario = Scenario::darwin().answers(turns(
        format!("launchctl print {}", agent("com.acme.notes")),
        vec![Answer::exit(0), Answer::exit(0), Answer::exit(113)],
    ));
    let began = tokio::time::Instant::now();
    let (result, waited) =
        service_support::run_waited(&box_, &["service", "stop"], &scenario).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(waited, vec![std::time::Duration::from_millis(250); 2]);
    assert_eq!(
        began.elapsed(),
        std::time::Duration::ZERO,
        "the polls advanced Tokio's clock"
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn the_unit_is_under_the_folder_xdg_config_home_names_by_its_bytes() {
    use crate::native_pair::{PATH_NOT_UTF8, pair};

    let box_ = sandbox();
    let (selected, spelled) = pair(box_.home.parent().unwrap(), "config");
    let other = spelled.join("systemd/user/com.acme.notes.service");
    fs::create_dir_all(other.parent().unwrap()).unwrap();
    fs::write(&other, "other profile").unwrap();
    let scenario = Scenario::default().with_native_env("XDG_CONFIG_HOME", selected.as_os_str());

    let stopped = run(&box_, &["service", "stop"], &scenario).await;
    assert_eq!(
        stopped,
        ran(
            1,
            "",
            "com.acme.notes is not installed. Run notes service install first.\n"
        )
    );
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed, ran(1, "", PATH_NOT_UTF8));
    assert_eq!(fs::read_dir(&selected).unwrap().count(), 0);
    assert_eq!(fs::read_to_string(&other).unwrap(), "other profile");
    assert_eq!(box_.calls(), Vec::<String>::new());
}

/// A path whose last folder's name ends in byte 0xFF.
fn native_path(start: &std::path::Path) -> std::ffi::OsString {
    use std::os::unix::ffi::OsStringExt;

    let mut bytes = start.as_os_str().as_encoded_bytes().to_vec();
    bytes.push(0xff);
    std::ffi::OsString::from_vec(bytes)
}

#[tokio::test]
async fn an_install_refuses_a_program_path_outside_utf8_before_it_writes() {
    let box_ = sandbox();
    let mut program = native_path("/opt/bin-".as_ref());
    program.push("/notes");
    let refused = run(
        &box_,
        &["service", "install"],
        &Scenario::default()
            .output("log/notes.log")
            .program_os(&[program]),
    )
    .await;
    assert_eq!(
        refused,
        ran(
            1,
            "",
            "notes cannot write the command that starts it, because the path of its program, /opt/bin-\\xFF/notes, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.\n"
        )
    );
    assert!(!box_.home.join("log").exists());
    assert_eq!(fs::read_dir(&box_.config).map_or(0, Iterator::count), 0);
    assert_eq!(box_.calls(), Vec::<String>::new());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn an_install_refuses_a_home_outside_utf8_which_the_unit_would_name() {
    use crate::native_pair::pair;

    let box_ = sandbox();
    let (selected, spelled) = pair(&box_.home, "home");
    let scenario = Scenario::default()
        .output("log/notes.log")
        .with_native_env("HOME", selected.as_os_str());
    let refused = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(
        refused,
        ran(
            1,
            "",
            &format!(
                "notes cannot use {}/home\\xFF, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again.\n",
                box_.home.display()
            )
        )
    );
    for folder in [&selected, &spelled] {
        assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
    }
    assert_eq!(box_.calls(), Vec::<String>::new());

    // A literal U+FFFD is the folder's own name.
    let home = spelled.to_str().unwrap();
    let scenario = Scenario::default().home(home);
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    let unit = box_.config.join("systemd/user/com.acme.notes.service");
    assert!(
        fs::read_to_string(unit)
            .unwrap()
            .contains(&format!("WorkingDirectory={home}\n"))
    );
}

#[tokio::test]
async fn an_install_refuses_to_copy_a_variable_outside_utf8_into_the_unit() {
    let box_ = sandbox();
    let path = native_path("/opt/tools".as_ref());
    // What an `environment` callback that copies PATH reads from `host.env`.
    let copied = || Scenario::default().environment([("PATH", "/opt/tools\u{fffd}")]);
    let refused = run(
        &box_,
        &["service", "install"],
        &copied().with_native_env("PATH", &path),
    )
    .await;
    assert_eq!(
        refused,
        ran(
            1,
            "",
            "notes cannot write the value of PATH into its service unit, because the value is not UTF-8. Set PATH to a UTF-8 value, then run notes service install again.\n"
        )
    );
    assert_eq!(box_.calls(), Vec::<String>::new());

    let installed = run(&box_, &["service", "install"], &copied()).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
}

#[tokio::test]
async fn a_refused_unit_names_the_variable_its_value_repeats() {
    let box_ = sandbox();
    let folder = native_path("/srv/data".as_ref());
    let mut search = std::ffi::OsString::from("/usr/bin:");
    search.push(&folder);
    search.push("/bin");
    // PATH has a folder added, and one of its own folders is under HOME.
    let added = Scenario::default()
        .environment([("PATH", "/opt/notes/bin:/usr/bin:/srv/data\u{fffd}/bin")])
        .with_native_env("PATH", &search)
        .with_native_env("HOME_FOLDER", &folder);
    // A shell sets PWD to the value WORKSPACE holds.
    let shared = Scenario::default()
        .environment([("WORKSPACE", "/srv/data\u{fffd}")])
        .with_native_env("PWD", &folder)
        .with_native_env("WORKSPACE", &folder);
    // No entry has the variable's own name, so the longest text is the one it repeats.
    let renamed = Scenario::default()
        .environment([("NOTES_PATH", "/usr/bin:/srv/data\u{fffd}/bin")])
        .with_native_env("PATH", &search)
        .with_native_env("HOME_FOLDER", &folder);
    for (scenario, variable) in [(added, "PATH"), (shared, "WORKSPACE"), (renamed, "PATH")] {
        assert_eq!(
            run(&box_, &["service", "install"], &scenario).await,
            ran(
                1,
                "",
                &format!(
                    "notes cannot write the value of {variable} into its service unit, because the value is not UTF-8. Set {variable} to a UTF-8 value, then run notes service install again.\n"
                )
            )
        );
    }
    assert_eq!(box_.calls(), Vec::<String>::new());
}

#[tokio::test]
async fn an_install_copies_an_exact_variable_another_one_outside_utf8_reads_like() {
    let box_ = sandbox();
    let scenario = Scenario::default()
        .environment([("DATA", "/srv/data\u{fffd}")])
        .with_native_env("DATA", "/srv/data\u{fffd}".as_ref())
        .with_native_env("OLD_DATA", &native_path("/srv/data".as_ref()));
    let installed = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
}
