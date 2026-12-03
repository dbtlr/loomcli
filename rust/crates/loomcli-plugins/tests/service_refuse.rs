//! Ports the `refusing` cases of `service.test.ts`: a build that is not distributed, a file the
//! record does not list or that changed, a link or a directory at the unit's path, an unsupported
//! platform, a relative home, a control character, and a record the module cannot read.

#![cfg(feature = "service")]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod service_support;

use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::Path;

use loomcli_core::Build;
use service_support::{Ran, Scenario, not_loaded, ran, run, sandbox};

const UNIT_HOLDS_CONTROL: &str = "notes cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run notes service install again.\n";

fn unwritable(path: &Path) -> Ran {
    ran(
        1,
        "",
        &format!(
            "Cannot write {} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n",
            path.display()
        ),
    )
}

#[tokio::test]
async fn environment_controls_are_refused_before_any_write_or_manager_call() {
    for platform in ["linux", "darwin"] {
        for (name, value) in [("LESS\u{1b}", "plain"), ("LESS_TERMCAP_md", "\u{1b}[1m")] {
            let box_ = sandbox();
            let scenario = Scenario::default()
                .platform(platform)
                .answers(not_loaded())
                .environment([(name, value)])
                .output("logs/notes.log");
            assert_eq!(
                run(&box_, &["service", "install"], &scenario).await,
                ran(1, "", UNIT_HOLDS_CONTROL)
            );
            assert!(!box_.unit_path(platform).exists());
            assert!(!box_.record_path(platform).exists());
            assert!(!box_.home.join("logs").exists());
            assert!(box_.calls().is_empty());
        }
    }
}

#[tokio::test]
async fn a_newline_in_the_output_path_refuses_install_before_writing_the_unit() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let scenario = Scenario::default()
            .platform(platform)
            .answers(not_loaded())
            .output("logs/a.log\nExecStart=/bin/evil");
        assert_eq!(
            run(&box_, &["service", "install"], &scenario).await,
            ran(1, "", UNIT_HOLDS_CONTROL),
            "{platform}"
        );
        assert!(!box_.unit_path(platform).exists());
        assert!(!box_.record_path(platform).exists());
        assert!(!box_.home.join("logs").exists());
        assert!(box_.calls().is_empty());
    }
}

#[tokio::test]
async fn a_file_at_the_output_folder_refuses_install_before_writing_the_unit() {
    let box_ = sandbox();
    let folder = box_.home.join("logs");
    fs::write(&folder, "").unwrap();
    let scenario = Scenario::default().output("logs/console.log");
    assert_eq!(
        run(&box_, &["service", "install"], &scenario).await,
        ran(
            1,
            "",
            &format!(
                "Cannot create the service output folder {} because a file sits where a folder is needed. Remove or rename the file, then run notes service install again.\n",
                folder.display()
            )
        )
    );
    assert!(!box_.unit_path("linux").exists());
    assert!(!box_.linux_record().exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn a_file_above_the_output_folder_refuses_install_before_writing_the_unit() {
    let box_ = sandbox();
    let blocked = box_.home.join("logs");
    fs::write(&blocked, "").unwrap();
    let scenario = Scenario::default().output("logs/nested/x.log");
    assert_eq!(
        run(&box_, &["service", "install"], &scenario).await,
        ran(
            1,
            "",
            &format!(
                "Cannot create the service output folder {} because a file sits where a folder is needed. Remove or rename the file, then run notes service install again.\n",
                blocked.join("nested").display()
            )
        )
    );
    assert!(!box_.unit_path("linux").exists());
    assert!(!box_.linux_record().exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn an_unwritable_output_parent_refuses_install_with_the_permission_sentence() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let parent = box_.home.join("logs");
    fs::create_dir(&parent).unwrap();
    let permissions = fs::metadata(&parent).unwrap().permissions();
    fs::set_permissions(&parent, fs::Permissions::from_mode(0o555)).unwrap();
    let scenario = Scenario::default().output("logs/nested/x.log");
    let installed = run(&box_, &["service", "install"], &scenario).await;
    fs::set_permissions(&parent, permissions).unwrap();

    assert_eq!(
        installed,
        ran(
            1,
            "",
            &format!(
                "Cannot create the service output folder {} because you do not have permission to create it. Make the location writable, then run notes service install again.\n",
                parent.join("nested").display()
            )
        )
    );
    assert!(!box_.unit_path("linux").exists());
    assert!(!box_.linux_record().exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn an_unwritable_unit_folder_refuses_install_before_the_output_folder_is_created() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let unit = box_.unit_path("linux");
    let parent = unit.parent().unwrap();
    fs::create_dir_all(parent).unwrap();
    let permissions = fs::metadata(parent).unwrap().permissions();
    fs::set_permissions(parent, fs::Permissions::from_mode(0o555)).unwrap();
    let scenario = Scenario::default().output("logs/console.log");

    let result = run(&box_, &["service", "install"], &scenario).await;

    fs::set_permissions(parent, permissions).unwrap();
    assert!(!box_.home.join("logs").exists());
    assert_eq!(result, unwritable(&unit));
    assert!(!unit.exists());
    assert!(!box_.linux_record().exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn an_unwritable_earlier_unit_folder_refuses_install_before_any_change() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let first = run(&box_, &["service", "install"], &Scenario::default()).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let earlier = box_.unit_path("linux");
    let folder = earlier.parent().unwrap();
    let record = fs::read(box_.linux_record()).unwrap();
    let config = box_.root.join("config-next");
    fs::create_dir(&config).unwrap();
    let scenario = Scenario::default()
        .with_env("XDG_CONFIG_HOME", config.to_str().unwrap())
        .output("logs/console.log");
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "install"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&earlier));
    assert_eq!(fs::read_to_string(earlier).unwrap(), box_.pinned_unit());
    assert_eq!(fs::read(box_.linux_record()).unwrap(), record);
    assert!(!config.join("systemd").exists());
    assert!(!box_.home.join("logs").exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn a_dangling_link_above_the_record_names_the_record_folder() {
    let box_ = sandbox();
    let missing = box_.root.join("missing");
    fs::remove_dir(&box_.state).unwrap();
    symlink(&missing, &box_.state).unwrap();
    let record = box_.linux_record();
    let scenario = Scenario::default().output("logs/c.log");

    assert_eq!(
        run(&box_, &["service", "install"], &scenario).await,
        ran(
            1,
            "",
            &format!(
                "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
                record.parent().unwrap().display()
            )
        )
    );
    assert!(!box_.home.join("logs").exists());
    assert!(!box_.config.join("systemd").exists());
    assert_eq!(fs::read_link(&box_.state).unwrap(), missing);
    assert!(!missing.exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn install_names_the_first_missing_folder_above_the_unwritable_record() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let permissions = fs::metadata(&box_.state).unwrap().permissions();
    fs::set_permissions(&box_.state, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "install"], &Scenario::default()).await;

    fs::set_permissions(&box_.state, permissions).unwrap();
    let missing = box_.state.join("notes");
    assert_eq!(result, unwritable(&missing));
    assert!(!missing.exists());
    assert!(!box_.config.join("systemd").exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn install_names_the_record_when_its_folder_cannot_give_up_a_staging_file() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let record = box_.linux_record();
    let folder = record.parent().unwrap();
    fs::create_dir_all(folder).unwrap();
    let staging = folder.join(".service.json.0123456789abcdef.loom-staging");
    let partial = "{\"format\":1";
    fs::write(&staging, partial).unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "install"], &Scenario::default()).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&record));
    assert_eq!(fs::read_to_string(staging).unwrap(), partial);
    assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
    assert!(!box_.config.join("systemd").exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn install_after_a_refused_commit_names_the_record_and_calls_no_manager() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let unit = box_.unit_path("linux");
    let unit_bytes = fs::read(&unit).unwrap();
    let record = box_.linux_record();
    let pending = fs::read_to_string(&record)
        .unwrap()
        .replace("\"state\":\"committed\"", "\"state\":\"pending\"")
        .replace("\"digest\":", "\"prior\":null,\"intended\":");
    fs::write(&record, &pending).unwrap();
    let folder = record.parent().unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "install"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&record));
    assert_eq!(fs::read_to_string(&record).unwrap(), pending);
    assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
    assert_eq!(fs::read(&unit).unwrap(), unit_bytes);
    assert_eq!(fs::read_dir(unit.parent().unwrap()).unwrap().count(), 1);
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn a_source_or_development_build_exits_1_with_the_pinned_sentence_and_calls_nothing() {
    for (build, phrase) in [
        (Build::Source, "a source build"),
        (Build::Development, "a development build"),
    ] {
        let box_ = sandbox();
        let result = run(
            &box_,
            &["service", "install"],
            &Scenario::default().build(build),
        )
        .await;
        assert_eq!(
            result,
            ran(
                1,
                "",
                &format!(
                    "notes is {phrase}, so it cannot install a service that would outlive it. Build it with cargo loom build, then run the built notes service install.\n"
                )
            )
        );
        assert!(box_.calls().is_empty());
        assert!(!box_.systemd_path("com.acme.notes").exists());
    }
}

/// Puts something at the unit's path that the plugin's file does not list as it is.
fn occupy(kind: &str, box_: &service_support::Sandbox, path: &std::path::Path) -> String {
    match kind {
        "an unrecorded file" => {
            fs::write(path, "hand written\n").unwrap();
            format!(
                "{} was not written by notes service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run notes service install again.",
                path.display()
            )
        }
        "a symbolic link" => {
            symlink(box_.root.join("elsewhere"), path).unwrap();
            not_regular(path)
        }
        _ => {
            fs::create_dir(path).unwrap();
            not_regular(path)
        }
    }
}

fn not_regular(path: &std::path::Path) -> String {
    format!(
        "{} is not a regular file, so install leaves it alone. Remove it, then run notes service install again.",
        path.display()
    )
}

#[tokio::test]
async fn an_occupant_at_the_unit_path_exits_1_writes_nothing_and_calls_nothing() {
    for platform in ["linux", "darwin"] {
        for kind in ["an unrecorded file", "a symbolic link", "a directory"] {
            let box_ = sandbox();
            let path = box_.unit_path(platform);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let sentence = occupy(kind, &box_, &path);
            let scenario = Scenario::default().platform(platform).answers(not_loaded());
            let result = run(&box_, &["service", "install"], &scenario).await;
            assert_eq!(
                result,
                ran(1, "", &format!("{sentence}\n")),
                "{platform} {kind}"
            );
            assert!(box_.calls().is_empty(), "{platform} {kind}");
            assert!(!box_.record_path(platform).exists(), "{platform} {kind}");
        }
    }
}

#[tokio::test]
async fn a_recorded_file_changed_since_exits_1_keeps_the_change_and_calls_nothing() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let scenario = Scenario::default().platform(platform).answers(not_loaded());
        let first = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(first.status, 0, "{}", first.stderr);
        let path = box_.unit_path(platform);
        fs::write(&path, "changed by hand\n").unwrap();
        box_.clear_calls();
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(
            result,
            ran(
                1,
                "",
                &format!(
                    "{} changed since notes service install wrote it, so install leaves it alone. Remove it, then run notes service install again.\n",
                    path.display()
                )
            ),
            "{platform}"
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "changed by hand\n");
        assert!(box_.calls().is_empty(), "{platform}");
    }
}

#[tokio::test]
async fn a_file_with_the_rendered_text_that_service_json_does_not_list_refuses_as_unrecorded() {
    for platform in ["linux", "darwin"] {
        let box_ = sandbox();
        let path = box_.unit_path(platform);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, box_.pinned(platform)).unwrap();
        let scenario = Scenario::default().platform(platform).answers(not_loaded());
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(result.status, 1);
        assert!(
            result.stderr.contains(&format!(
                "{} was not written by notes service install",
                path.display()
            )),
            "{}",
            result.stderr
        );
        assert!(box_.calls().is_empty());
    }
}

#[tokio::test]
async fn win32_and_a_relative_home_exit_1_from_every_child() {
    let box_ = sandbox();
    for child in ["install", "uninstall", "start", "stop", "restart", "status"] {
        assert_eq!(
            run(
                &box_,
                &["service", child],
                &Scenario::default().platform("win32")
            )
            .await,
            ran(
                1,
                "",
                "notes cannot run a service on win32. Run it on Linux with systemd or macOS with launchd.\n"
            ),
            "{child}"
        );
        for platform in ["linux", "darwin"] {
            assert_eq!(
                run(
                    &box_,
                    &["service", child],
                    &Scenario::default().platform(platform).home("home")
                )
                .await,
                ran(
                    1,
                    "",
                    "notes cannot find its service unit because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.\n"
                ),
                "{child} {platform}"
            );
        }
    }
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn a_program_word_holding_a_newline_exits_1_with_nothing_written() {
    let box_ = sandbox();
    let result = run(
        &box_,
        &["service", "install"],
        &Scenario::default().program(&["/opt/notes\n/bin/notes"]),
    )
    .await;
    assert_eq!(result, ran(1, "", UNIT_HOLDS_CONTROL));
    assert!(!box_.systemd_path("com.acme.notes").exists());
    assert!(!box_.linux_record().exists());
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn a_damaged_or_unknown_format_service_json_fails_install_and_uninstall_and_calls_nothing() {
    for text in [
        "not json",
        "{\"format\":3,\"state\":\"committed\",\"directories\":[],\"files\":[]}\n",
    ] {
        let box_ = sandbox();
        let record = box_.linux_record();
        fs::create_dir_all(record.parent().unwrap()).unwrap();
        fs::write(&record, text).unwrap();
        for child in ["install", "uninstall"] {
            assert_eq!(
                run(&box_, &["service", child], &Scenario::default()).await,
                ran(
                    1,
                    "",
                    &format!(
                        "{} cannot be read, so notes will not change the files it lists. Remove it and the files it lists, then run notes service {child} again.\n",
                        record.display()
                    )
                ),
                "{child} {text}"
            );
        }
        assert!(box_.calls().is_empty());
        assert_eq!(fs::read_to_string(&record).unwrap(), text);
    }
}

#[tokio::test]
async fn a_control_character_in_the_description_or_the_home_refuses_and_other_characters_do_not() {
    for control in ['\u{0}', '\u{1f}', '\u{7f}', '\u{9f}'] {
        let box_ = sandbox();
        let scenario = Scenario::default().description(Some(&format!("Keep a{control}b")));
        assert_eq!(
            run(&box_, &["service", "install"], &scenario).await,
            ran(1, "", UNIT_HOLDS_CONTROL),
            "{control:?}"
        );
        assert!(box_.calls().is_empty());
    }
    // A line break reads as a space before the control character test, and these are no controls.
    for plain in ['\u{a0}', '\u{2028}', '\u{85}', ' '] {
        let box_ = sandbox();
        let scenario = Scenario::default().description(Some(&format!("Keep a{plain}b")));
        let result = run(&box_, &["service", "install"], &scenario).await;
        assert_eq!(result.status, 0, "{plain:?}: {}", result.stderr);
    }
}

/// An uninstall whose unit folder cannot give up the unit fails before the manager is asked to
/// stop anything, and the unit and the record stay as they were.
#[tokio::test]
async fn an_unwritable_unit_folder_refuses_uninstall_before_any_manager_call_or_change() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let unit = box_.unit_path("linux");
    let unit_bytes = fs::read(&unit).unwrap();
    let record = box_.linux_record();
    let record_bytes = fs::read(&record).unwrap();
    let folder = unit.parent().unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "uninstall"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&unit));
    assert_eq!(fs::read(&unit).unwrap(), unit_bytes);
    assert_eq!(fs::read(&record).unwrap(), record_bytes);
    assert!(box_.calls().is_empty());
}

/// The same for a record folder that cannot give up the record.
#[tokio::test]
async fn an_unwritable_record_folder_refuses_uninstall_before_any_manager_call_or_change() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let unit = box_.unit_path("linux");
    let unit_bytes = fs::read(&unit).unwrap();
    let record = box_.linux_record();
    let record_bytes = fs::read(&record).unwrap();
    let folder = record.parent().unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "uninstall"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&record));
    assert_eq!(fs::read(&unit).unwrap(), unit_bytes);
    assert_eq!(fs::read(&record).unwrap(), record_bytes);
    assert!(box_.calls().is_empty());
}

#[tokio::test]
async fn an_unlistable_record_folder_refuses_uninstall_before_any_manager_call_or_change() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let unit = box_.unit_path("linux");
    let unit_bytes = fs::read(&unit).unwrap();
    let record = box_.linux_record();
    let record_bytes = fs::read(&record).unwrap();
    let folder = record.parent().unwrap();
    let staging = folder.join(".service.json.0123456789abcdef.loom-staging");
    fs::write(&staging, "unfinished record\n").unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o300)).unwrap();
    assert!(fs::read(&record).is_ok());
    assert!(fs::read_dir(folder).is_err());

    let result = run(&box_, &["service", "uninstall"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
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
    assert!(box_.calls().is_empty());
    assert_eq!(fs::read(&unit).unwrap(), unit_bytes);
    assert_eq!(fs::read(&record).unwrap(), record_bytes);
    assert_eq!(fs::read_to_string(&staging).unwrap(), "unfinished record\n");
}

/// An uninstall of a pending record whose unit folder cannot give up the unit leaves the record
/// pending: the check recovers nothing, and the manager is not asked.
#[tokio::test]
async fn an_unwritable_unit_folder_refuses_uninstall_of_a_pending_record_and_leaves_it_pending() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let box_ = sandbox();
    let scenario = Scenario::default();
    let first = run(&box_, &["service", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    box_.clear_calls();
    let unit = box_.unit_path("linux");
    let unit_bytes = fs::read(&unit).unwrap();
    let record = box_.linux_record();
    let pending = fs::read_to_string(&record)
        .unwrap()
        .replace("\"state\":\"committed\"", "\"state\":\"pending\"")
        .replace("\"digest\":", "\"prior\":null,\"intended\":");
    fs::write(&record, &pending).unwrap();
    let folder = unit.parent().unwrap();
    let permissions = fs::metadata(folder).unwrap().permissions();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o555)).unwrap();

    let result = run(&box_, &["service", "uninstall"], &scenario).await;

    fs::set_permissions(folder, permissions).unwrap();
    assert_eq!(result, unwritable(&unit));
    assert_eq!(fs::read_to_string(&record).unwrap(), pending);
    assert_eq!(fs::read(&unit).unwrap(), unit_bytes);
    assert!(box_.calls().is_empty());
}
