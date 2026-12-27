//! Ports `service-parts.test.ts`: the unit files' quoting, the manager readers, the status members
//! and their order, and the text view's padding and escaping. These pieces are private, so they are
//! read here; the Commands that use them are driven through the public surface by
//! `tests/service_*.rs`.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use loomcli_core::{Env, MessageText, nowrap};
use loomcli_testing::{ViewValues, view_context};
use serde_json::{Map, Value};

use super::backend::{Reading, SessionReading};
use super::launchd::read_printed;
use super::status::{
    ServiceFile, ServiceLogs, ServiceStatus, ServiceStatusResult, Subject, status_text,
};
use super::systemd::read_shown;
use super::unit::{UnitValues, launchd_plist, named_in_unit, systemd_unit};

/// The state, whether it runs, and its pid.
type Expected = (&'static str, bool, Option<u64>);

fn words() -> Vec<String> {
    [
        "/bin/notes",
        "a\\b",
        "say \"hi\"",
        "$HOME",
        "%h",
        "it's <b>&",
    ]
    .iter()
    .map(|word| (*word).to_owned())
    .collect()
}

fn values(words: &[String]) -> UnitValues<'_> {
    UnitValues {
        environment: &[],
        output: None,
        stop_timeout: None,
        label: "com.acme.notes",
        words,
        working_directory: "/home/me 50%",
        account: None,
        description: "Notes 100% & <sync>",
    }
}

#[test]
fn systemd_wraps_each_exec_start_word_in_quotes_escapes_backslash_quote_and_dollar_and_doubles_percent_in_every_value()
 {
    let words = words();
    let unit = systemd_unit(&values(&words));
    assert_eq!(
        unit.split('\n').nth(1),
        Some("Description=Notes 100%% & <sync>")
    );
    assert!(unit.contains(
        "ExecStart=\"/bin/notes\" \"a\\\\b\" \"say \\\"hi\\\"\" \"$$HOME\" \"%%h\" \"it's <b>&\"\n"
    ));
    assert!(unit.contains("\nWorkingDirectory=/home/me 50%%\n"));
    assert!(unit.ends_with("WantedBy=default.target\n"));
    assert!(!unit.ends_with("\n\n"));
}

#[test]
fn a_property_list_escapes_ampersand_angle_quote_and_apostrophe_as_xml_entities_in_every_value() {
    let words = words();
    let plist = launchd_plist(&values(&words));
    assert!(plist.contains("    <string>a\\b</string>\n"));
    assert!(plist.contains("    <string>say &quot;hi&quot;</string>\n"));
    assert!(plist.contains("    <string>it&apos;s &lt;b&gt;&amp;</string>\n"));
    assert!(plist.contains("    <string>%h</string>\n"));
    assert!(plist.contains("  <string>/home/me 50%</string>\n"));
    assert!(plist.ends_with("</plist>\n"));
}

#[test]
fn systemctl_show_reads_its_state() {
    let cases: [(&str, bool, Expected); 7] = [
        (
            "ActiveState=active\nMainPID=4120\n",
            true,
            ("active", true, Some(4120)),
        ),
        (
            "ActiveState=active\nMainPID=0\n",
            true,
            ("active", false, None),
        ),
        (
            "MainPID=12\nActiveState=activating\n",
            true,
            ("activating", false, Some(12)),
        ),
        (
            "ActiveState=inactive\nMainPID=0\n",
            false,
            ("not installed", false, None),
        ),
        (
            "ActiveState=inactive\nMainPID=0\n",
            true,
            ("inactive", false, None),
        ),
        (
            "ActiveState=failed\nMainPID=0\n",
            false,
            ("failed", false, None),
        ),
        (
            "ActiveState=active\nMainPID=31\n",
            false,
            ("active", true, Some(31)),
        ),
    ];
    for (stdout, installed, (state, running, pid)) in cases {
        let actual = read_shown(stdout, installed);
        assert_eq!(
            (actual.state.as_str(), actual.running, actual.pid),
            (state, running, pid),
            "{stdout:?} {installed}"
        );
    }
}

#[test]
fn launchctl_print_reads_its_top_level_one_tab_in() {
    let cases: [(&str, Expected); 4] = [
        (
            "gui/501/com.acme.notes = {\n\tactive count = 1\n\tstate = running\n\tpid = 4120\n}\n",
            ("running", true, Some(4120)),
        ),
        (
            "gui/501/com.acme.notes = {\n\tstate = not running\n\tendpoints = {\n\t\tpid = 5\n\t\tstate = running\n\t}\n}\n",
            ("not running", false, None),
        ),
        (
            "gui/501/com.acme.notes = {\n\tstate = waiting\n\tpid = 77\n}\n",
            ("waiting", true, Some(77)),
        ),
        (
            "gui/501/com.acme.notes = {\n\tpid = 7a\n}\n",
            ("unknown", false, None),
        ),
    ];
    for (stdout, (state, running, pid)) in cases {
        let actual = read_printed(stdout);
        assert_eq!(
            (actual.state.as_str(), actual.running, actual.pid),
            (state, running, pid),
            "{stdout:?}"
        );
    }
}

fn status_of(
    unit: &str,
    installed: bool,
    reading: Reading,
    notes: &[MessageText],
) -> ServiceStatus {
    ServiceStatus::of(
        Subject {
            label: "com.acme.notes",
            unit: std::path::Path::new(unit),
            account: None,
            installed,
        },
        &reading,
        &SessionReading {
            session: None,
            notes: notes.to_vec(),
        },
        None,
        None,
    )
}

/// The result of a status with one author member.
fn with_member(status: ServiceStatus, name: &str, value: &str) -> ServiceStatusResult {
    ServiceStatusResult::merged(
        status,
        Map::from_iter([(name.to_owned(), Value::from(value))]),
    )
}

fn reading(state: &str, running: bool, pid: Option<u64>) -> Reading {
    Reading {
        running,
        pid,
        ..Reading::stopped(state)
    }
}

/// The result of a status with no author members.
fn alone(status: ServiceStatus) -> ServiceStatusResult {
    ServiceStatusResult::merged(status, Map::new())
}

fn text_of(result: &ServiceStatusResult) -> String {
    status_text(result, &view_context(ViewValues::new()))
}

#[test]
fn the_text_view_keeps_the_unit_path_whole_for_line_breaking() {
    let unit = "/Users/me/Library/Application Support/com.acme.notes.plist";
    let state = status_of(unit, true, reading("not running", false, None), &[]);
    assert_eq!(
        text_of(&alone(state)),
        format!("com.acme.notes: not running\n  unit  {}\n", nowrap(unit))
    );
}

#[test]
fn the_text_view_pads_the_names_to_the_longest_plus_two_prints_author_rows_as_given_and_escapes_manager_words_and_paths()
 {
    let state = status_of(
        "/units/a\nb.service",
        true,
        reading("active", true, Some(9)),
        &["A note.".into()],
    );
    let status = with_member(state, "connections", "3");
    assert_eq!(
        text_of(&status),
        format!(
            "com.acme.notes: running (pid 9)\n  unit         {}\n  note         A note.\n  connections  3\n",
            nowrap("/units/a\\u000ab.service")
        )
    );
    let unknown = alone(status_of(
        "/u",
        false,
        reading("odd\u{1b}word", false, None),
        &[],
    ));
    assert_eq!(
        text_of(&unknown),
        format!("com.acme.notes: odd\\u001bword\n  unit  {}\n", nowrap("/u"))
    );
    let running = alone(status_of("/u", true, reading("running", true, None), &[]));
    assert_eq!(
        text_of(&running),
        format!("com.acme.notes: running\n  unit  {}\n", nowrap("/u"))
    );
}

#[test]
fn the_status_members_keep_the_order_the_type_lists_them_with_no_pid_when_none_is_reported() {
    let with_pid = ServiceStatus {
        output: Some(ServiceFile {
            path: "/logs/console.log".to_owned(),
            exists: false,
        }),
        logs: Some(ServiceLogs::Files { files: Vec::new() }),
        ..status_of("/u", true, reading("active", true, Some(1)), &[])
    };
    let keys: Vec<String> = serde_json::to_value(&with_pid)
        .unwrap()
        .as_object()
        .unwrap()
        .keys()
        .cloned()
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
            "notes",
            "output",
            "logs",
        ]
    );
    let without_pid = alone(status_of("/u", true, reading("failed", false, None), &[]));
    assert!(
        !serde_json::to_value(&without_pid)
            .unwrap()
            .as_object()
            .unwrap()
            .contains_key("pid")
    );
}

#[test]
fn the_output_row_keeps_the_path_and_absence_together() {
    let state = status_of("/u", false, reading("not installed", false, None), &[]);
    let status = ServiceStatus {
        output: Some(ServiceFile {
            path: "/logs/notes.log".to_owned(),
            exists: false,
        }),
        ..state
    };
    assert_eq!(
        text_of(&alone(status)),
        format!(
            "com.acme.notes: not installed\n  unit    {}\n  output  {}\n",
            nowrap("/u"),
            nowrap("/logs/notes.log (file missing)"),
        )
    );
}

#[test]
fn the_text_view_keeps_each_log_row_whole_for_line_breaking() {
    let status = ServiceStatus {
        label: "l.m".to_owned(),
        unit: "/u".to_owned(),
        account: None,
        installed: true,
        running: false,
        state: "inactive".to_owned(),
        pid: None,
        restarts: None,
        last_exit_code: None,
        session: None,
        notes: Vec::new(),
        phrases: Default::default(),
        output: None,
        logs: Some(ServiceLogs::Files {
            files: vec![
                ServiceFile {
                    path: "/logs/my notes.jsonl".to_owned(),
                    exists: true,
                },
                ServiceFile {
                    path: "/logs/debug.jsonl".to_owned(),
                    exists: false,
                },
            ],
        }),
    };
    assert_eq!(
        text_of(&alone(status)),
        format!(
            "l.m: inactive\n  unit  {}\n  log   {}\n  log   {}\n",
            nowrap("/u"),
            nowrap("/logs/my notes.jsonl"),
            nowrap("/logs/debug.jsonl (no records yet)")
        )
    );
}

#[test]
fn status_aligns_translated_labels_and_renders_the_note_separately() {
    let notes = [super::messages::no_session("com.acme.notes").into()];
    let state = status_of(
        "/units/a.service",
        true,
        reading("active", true, Some(9)),
        &notes,
    );
    let status = with_member(state, "connections", "3");
    let context = view_context(ViewValues::new().localize(|phrase| match phrase.text() {
        "unit" => "Einheit".to_owned(),
        "note" => "Hinweis".to_owned(),
        text if text.contains("com.acme.notes") => "Keine Sitzung.".to_owned(),
        text => text.to_owned(),
    }));
    assert_eq!(
        status_text(&status, &context),
        format!(
            "com.acme.notes: running (pid 9)\n  Einheit      {}\n  Hinweis      Keine Sitzung.\n  connections  3\n",
            nowrap("/units/a.service"),
        ),
    );
    // The JSON keeps the English sentence the translated row came from.
    assert_eq!(
        serde_json::to_value(&status).unwrap()["notes"][0],
        "There is no login session, so com.acme.notes starts when you log in."
    );
}

#[test]
fn status_aligns_a_translated_label_by_display_width() {
    let state = status_of("/u", true, reading("active", true, None), &[]);
    let status = with_member(state, "health", "ok");
    let context = view_context(ViewValues::new().localize(|phrase| match phrase.text() {
        "unit" => "設備".to_owned(),
        text => text.to_owned(),
    }));
    assert_eq!(
        status_text(&status, &context),
        format!(
            "com.acme.notes: running\n  設備    {}\n  health  ok\n",
            nowrap("/u")
        ),
    );
}

#[test]
fn status_localizes_the_output_label_and_the_missing_file_text() {
    let state = status_of("/u", false, reading("not installed", false, None), &[]);
    let status = ServiceStatus {
        output: Some(ServiceFile {
            path: "/logs/notes.log".to_owned(),
            exists: false,
        }),
        ..state
    };
    let context = view_context(ViewValues::new().localize(|phrase| match phrase.text() {
        "output" => "Ausgabe".to_owned(),
        "/logs/notes.log (file missing)" => "/logs/notes.log (Datei fehlt)".to_owned(),
        text => text.to_owned(),
    }));
    assert_eq!(
        status_text(&alone(status), &context),
        format!(
            "com.acme.notes: not installed\n  unit     {}\n  Ausgabe  {}\n",
            nowrap("/u"),
            nowrap("/logs/notes.log (Datei fehlt)")
        ),
    );
}

#[test]
fn the_reserved_member_names_are_every_member_of_the_install_result_in_its_order() {
    use super::install::{RESERVED_MEMBERS, ServiceInstall, ServiceManager, ServiceStart};
    use super::status::ServiceSession;
    let install = ServiceInstall {
        label: "com.acme.notes".to_owned(),
        unit: "/u".to_owned(),
        account: Some("svc".to_owned()),
        manager: ServiceManager::Launchd,
        written: true,
        start: ServiceStart::Now,
        running: true,
        pid: Some(4120),
        session: Some(ServiceSession::new(true, Some(false))),
        notes: Vec::new(),
        phrases: Default::default(),
        output: Some(ServiceFile {
            path: "/o".to_owned(),
            exists: true,
        }),
        logs: Some(ServiceLogs::Files { files: Vec::new() }),
        status_command: "notes service status".to_owned(),
    };
    let document = serde_json::to_value(&install).unwrap();
    let keys: Vec<&str> = document
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys, RESERVED_MEMBERS);
}

#[test]
fn the_reserved_member_names_are_every_member_of_the_status_result_in_its_order() {
    use super::status::{RESERVED_MEMBERS, ServiceSession};
    let reading = Reading {
        restarts: Some(3),
        last_exit_code: Some(78),
        ..reading("active", true, Some(4120))
    };
    let status = ServiceStatus {
        account: Some("svc".to_owned()),
        session: Some(ServiceSession::new(true, Some(false))),
        output: Some(ServiceFile {
            path: "/o".to_owned(),
            exists: true,
        }),
        logs: Some(ServiceLogs::Files { files: Vec::new() }),
        ..status_of("/u", true, reading, &[])
    };
    let document = serde_json::to_value(&status).unwrap();
    let keys: Vec<&str> = document
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(keys, RESERVED_MEMBERS);
}

#[test]
fn a_units_variables_are_read_in_each_form_systemd_takes() {
    let read = |lines: &str| {
        let unit = format!("[Service]\n{lines}\n[Install]\nEnvironment=OUT=1\n");
        named_in_unit(&unit).environment
    };
    let expected = |pairs: &[(&str, &str)]| -> Env {
        pairs
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect()
    };
    assert_eq!(
        read(r#"Environment=A=1 "B=two words"	'C=a "b" 100%%' "D=\\n\n\"" E "=x" F="#),
        expected(&[
            ("A", "1"),
            ("B", "two words"),
            ("C", "a \"b\" 100%"),
            ("D", "\\n\n\""),
            ("F", ""),
        ])
    );
    assert_eq!(
        read("Environment=A=1\nEnvironment=\nEnvironment=B=1\nEnvironment=\"B=2\" \"open"),
        expected(&[("B", "2")])
    );
}
