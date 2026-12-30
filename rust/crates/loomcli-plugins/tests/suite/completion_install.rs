//! Ports `completion-install.test.ts`: installing Bash, Zsh, Fish, and Nushell, the record against
//! the disk, the startup line, the checks that run before a write, and the files the record does
//! not list. This file also covers Nushell's vendor autoload lifecycle.

use crate::completion_support;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};

use crate::completion_support::install::{
    Sandbox, Scenario, assert_subset, bash_line, completion_run, digest, inode_of, lines, mode_of,
    names_in, printed, run, tree, zsh_line,
};
use loomcli_plugins::completion::test_support::{Shell, startup_line, zsh_installed_script};
use serde_json::json;

fn in_the_way(verb: &str, shell: &str) -> String {
    format!(
        "jsonkit completion {verb} changed nothing, because files it did not install are in the way. Remove them, then run jsonkit completion install {shell} again."
    )
}

// installing Bash and Zsh

/// A blocked script folder reaches the application's fatal view. Both sentences must print the
/// script path with controls escaped and no frame delimiters.
#[cfg(feature = "localization")]
#[tokio::test]
async fn a_fatal_view_gets_the_localized_installation_failure_and_the_english_original() {
    use crate::completion_support::install::fields;
    use loomcli_core::{
        Application, FailureFacts, FailureView, FatalError, Phrasebook, escape,
        escape_control_characters, failure, nowrap, override_view,
    };
    use loomcli_plugins::{completion::completion, localization::localization, phrasebooks};

    struct German;
    impl phrasebooks::Installation for German {
        fn path_blocked(&self, path: &std::path::Path) -> Option<String> {
            let path = escape_control_characters(&path.to_string_lossy());
            Some(format!("Pfad gesperrt: {}.", nowrap(&escape(&path))))
        }
    }

    let b = Sandbox::new();
    let data = b.root.join("my data\u{7}");
    fs::write(&data, "").unwrap();
    let german = Phrasebook::new().module(phrasebooks::installation(German));
    let app = Application::new("notes")
        .plugins((completion(), localization().language("de", german)))
        .overrides([override_view(
            failure::<FatalError>(),
            FailureView::new(|failure: &FatalError, context| {
                format!("{}\n{}\n", context.message, failure.message())
            }),
        )]);
    let scenario = Scenario::new()
        .env("LANG", "de")
        .env("XDG_DATA_HOME", &data.to_string_lossy());
    let argv = ["completion", "install", "bash"];
    let result = completion_support::run_on(&app, &argv, fields(&b, &[], &scenario)).await;
    let script = b.root.join(r"my data\u0007/notes/completion/notes.bash");
    let script = script.display();
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Pfad gesperrt: {script}.\nCannot reach {script} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.\n"
        )
    );
}

#[tokio::test]
async fn keeps_a_startup_file_whose_path_holds_spaces_on_one_line_at_a_narrow_width() {
    let b = Sandbox::new();
    let home = b.root.join("Application Support/home");
    fs::create_dir_all(&home).unwrap();
    let startup = home.join(".bashrc");
    let home_text = home.to_string_lossy().into_owned();
    let narrow = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().columns(40).env("HOME", &home_text),
    )
    .await;
    assert_eq!(narrow.status, 0, "{}", narrow.stderr);
    assert!(
        narrow
            .stderr
            .split('\n')
            .any(|line| line == format!("  {}", startup.display())),
        "{}",
        narrow.stderr
    );
    assert!(
        lines(&narrow.stderr).contains(&"Added a line to".to_owned()),
        "{}",
        narrow.stderr
    );
    fs::remove_dir_all(b.data.join("jsonkit")).unwrap();
    fs::remove_dir_all(b.state.join("jsonkit")).unwrap();
    fs::remove_file(&startup).unwrap();
    let piped = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().env("HOME", &home_text),
    )
    .await;
    assert!(
        lines(&piped.stderr).contains(&format!(
            "Added a line to {} that loads it.",
            startup.display()
        )),
        "{}",
        piped.stderr
    );
}

#[tokio::test]
async fn writes_fishs_script_under_the_configuration_folder_touches_no_startup_file_and_reports_it_unchanged_next_time()
 {
    let b = Sandbox::new();
    let script = b.script("fish");
    let result = completion_run(&b, &["install", "fish"]).await;
    assert_eq!(result.status, 0);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "Installed the fish completion script in {}.",
                script.display()
            ),
            "Open a new shell to use it.".to_owned()
        ]
    );
    assert_eq!(
        fs::read_to_string(&script).unwrap(),
        printed(&b, "fish").await
    );
    assert_subset(
        &b.recorded("fish"),
        &json!({ "files": [{ "path": script }], "lines": [] }),
    );
    assert!(names_in(&b.home).is_empty());
    let again = completion_run(&b, &["install", "fish"]).await;
    assert_eq!(
        lines(&again.stderr),
        [format!("{} is unchanged.", script.display())]
    );
}

#[tokio::test]
async fn follows_shell_when_the_shell_is_left_out() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install"],
        Scenario::new().env("SHELL", "/usr/bin/zsh"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(b.script("zsh").exists());
    assert!(b.record_path("zsh").exists());
}

#[tokio::test]
async fn exits_2_for_an_unknown_or_unset_shell_with_the_pinned_sentence_and_writes_nothing() {
    for (shell, shown) in [
        (Some("/bin/sh"), "/bin/sh"),
        (None, "(unset)"),
        (Some(""), "(unset)"),
    ] {
        let b = Sandbox::new();
        let scenario = match shell {
            Some(value) => Scenario::new().env("SHELL", value),
            None => Scenario::new().unset("SHELL"),
        };
        let result = run(&b, &["completion", "install"], scenario).await;
        assert_eq!(result.status, 2, "{shell:?}");
        assert_eq!(
            lines(&result.stderr)[0],
            format!(
                "jsonkit: jsonkit cannot tell your shell from SHELL ({shown}). Name it: jsonkit completion install bash, zsh, fish, pwsh, or nu."
            ),
            "{shell:?}"
        );
        assert!(names_in(&b.data).is_empty());
        assert!(names_in(&b.state).is_empty());
    }
}

#[tokio::test]
async fn exits_2_for_an_unsupported_shell_argument_with_the_one_of_sentence() {
    let b = Sandbox::new();
    for shell in ["tcsh", "powershell"] {
        for verb in ["install", "uninstall"] {
            let result = completion_run(&b, &[verb, shell]).await;
            assert_eq!(result.status, 2, "{verb} {shell}");
            assert_eq!(result.stdout, "", "{verb} {shell}");
            assert_eq!(
                lines(&result.stderr)[0],
                "jsonkit: Argument \"shell\": Expected one of: bash, zsh, fish, pwsh, nu.",
                "{verb} {shell}"
            );
        }
    }
    assert!(names_in(&b.data).is_empty());
}

#[tokio::test]
async fn puts_bashs_line_in_an_existing_profile_on_darwin_when_neither_bash_profile_nor_bash_login_exists()
 {
    let b = Sandbox::new();
    let profile = b.home.join(".profile");
    fs::write(&profile, "export PATH\n").unwrap();
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().platform("darwin"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        fs::read_to_string(&profile).unwrap(),
        format!("export PATH\n{}\n", bash_line(&b.script("bash")))
    );
    assert!(!b.home.join(".bash_profile").exists());
    assert!(!b.home.join(".bashrc").exists());
}

#[tokio::test]
async fn puts_bashs_line_in_bash_login_on_darwin_before_profile_when_bash_profile_does_not_exist() {
    let b = Sandbox::new();
    let login = b.home.join(".bash_login");
    fs::write(&login, "").unwrap();
    fs::write(b.home.join(".profile"), "export PATH\n").unwrap();
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().platform("darwin"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        fs::read_to_string(&login).unwrap(),
        format!("{}\n", bash_line(&b.script("bash")))
    );
    assert_eq!(
        fs::read_to_string(b.home.join(".profile")).unwrap(),
        "export PATH\n"
    );
}

#[tokio::test]
async fn creates_bash_profile_on_darwin_when_no_login_file_exists() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().platform("darwin"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        fs::read_to_string(b.home.join(".bash_profile")).unwrap(),
        format!("{}\n", bash_line(&b.script("bash")))
    );
}

#[tokio::test]
async fn moves_the_zsh_line_under_an_absolute_zdotdir_creating_the_folder() {
    let b = Sandbox::new();
    let zdotdir = b.root.join("zdot/inner");
    let zdotdir_text = zdotdir.to_string_lossy().into_owned();
    let result = run(
        &b,
        &["completion", "install", "zsh"],
        Scenario::new().env("ZDOTDIR", &zdotdir_text),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        fs::read_to_string(zdotdir.join(".zshrc")).unwrap(),
        format!("{}\n", zsh_line(&b.script("zsh")))
    );
    assert_eq!(mode_of(&zdotdir), 0o755);
    assert!(!b.home.join(".zshrc").exists());
    run(
        &b,
        &["completion", "uninstall", "zsh"],
        Scenario::new().env("ZDOTDIR", &zdotdir_text),
    )
    .await;
    assert!(zdotdir.join(".zshrc").exists());
}

#[tokio::test]
async fn leaves_an_unchanged_script_in_place_when_only_the_line_moves() {
    let b = Sandbox::new();
    let script = b.script("zsh");
    completion_run(&b, &["install", "zsh"]).await;
    let before = inode_of(&script);
    let zdotdir = b.root.join("zdot");
    let result = run(
        &b,
        &["completion", "install", "zsh"],
        Scenario::new().env("ZDOTDIR", &zdotdir.to_string_lossy()),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!("{} is unchanged.", script.display()),
            format!("Removed the line from {}.", b.home.join(".zshrc").display()),
            format!(
                "Added a line to {} that loads it.",
                zdotdir.join(".zshrc").display()
            ),
            "Open a new shell to use it.".to_owned(),
        ]
    );
    assert_eq!(inode_of(&script), before);
}

#[tokio::test]
async fn moves_the_script_and_its_line_after_xdg_data_home_changes() {
    let b = Sandbox::new();
    let old = b.script("zsh");
    let startup = b.home.join(".zshrc");
    completion_run(&b, &["install", "zsh"]).await;
    let moved = b.root.join("data2");
    let script = moved.join("jsonkit/completion/zsh/_loom_jsonkit");
    let result = run(
        &b,
        &["completion", "install", "zsh"],
        Scenario::new().env("XDG_DATA_HOME", &moved.to_string_lossy()),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "Installed the zsh completion script in {}.",
                script.display()
            ),
            format!("Removed {}.", old.display()),
            format!("Updated the line in {}.", startup.display()),
            "Open a new shell to use it.".to_owned(),
        ]
    );
    assert!(!old.exists());
    assert_eq!(
        fs::read_to_string(&script).unwrap(),
        zsh_installed_script("jsonkit")
    );
    assert_eq!(
        fs::read_to_string(&startup).unwrap(),
        format!("{}\n", zsh_line(&script))
    );
    assert_eq!(
        b.recorded("zsh")["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|file| file["path"].clone())
            .collect::<Vec<_>>(),
        [json!(script)]
    );
}

// the record against the disk

#[tokio::test]
async fn rewrites_a_recorded_script_someone_deleted() {
    let b = Sandbox::new();
    let script = b.script("bash");
    completion_run(&b, &["install", "bash"]).await;
    fs::remove_file(&script).unwrap();
    let result = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "Installed the bash completion script in {}.",
                script.display()
            ),
            format!("{} already loads it.", b.home.join(".bashrc").display()),
            "Open a new shell to use it.".to_owned(),
        ]
    );
    assert_eq!(
        fs::read_to_string(&script).unwrap(),
        printed(&b, "bash").await
    );
}

#[tokio::test]
async fn resolves_a_pending_plugins_file_whose_script_and_line_are_in_place_through_the_module() {
    let b = Sandbox::new();
    let script = b.script("bash");
    let startup = b.home.join(".bashrc");
    completion_run(&b, &["install", "bash"]).await;
    let printed_script = printed(&b, "bash").await;
    b.edit_record("bash", |file| {
        file["state"] = json!("pending");
        file["files"] =
            json!([{ "intended": digest(&printed_script), "path": script, "prior": null }]);
        file["lines"] = json!([{ "intended": bash_line(&script), "path": startup, "prior": null }]);
    });
    let result = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!("{} is unchanged.", script.display()),
            format!("{} already loads it.", startup.display()),
        ]
    );
    assert_subset(
        &b.recorded("bash"),
        &json!({
            "files": [{ "path": script }],
            "lines": [{ "line": bash_line(&script), "path": startup }],
            "state": "committed",
        }),
    );
}

#[tokio::test]
async fn warns_that_a_moved_script_someone_changed_was_left_in_place() {
    let b = Sandbox::new();
    let old = b.script("bash");
    completion_run(&b, &["install", "bash"]).await;
    fs::write(&old, "edited\n").unwrap();
    let moved = b.root.join("data2");
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().env("XDG_DATA_HOME", &moved.to_string_lossy()),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    let left = format!(
        "{} changed since jsonkit completion install wrote it, so it was left in place.",
        old.display()
    );
    assert!(lines(&result.stderr).contains(&left), "{}", result.stderr);
    let marked = result
        .stderr
        .split('\n')
        .find(|line| line.ends_with(&left))
        .unwrap();
    let first = marked.chars().next().unwrap();
    assert!(first == '\u{26a0}' || first == '\u{203c}', "{marked}");
    assert_eq!(marked.chars().nth(1), Some(' '));
    assert_eq!(fs::read_to_string(&old).unwrap(), "edited\n");
}

// the startup line

#[test]
fn quotes_a_script_path_holding_single_quotes_in_each_shells_single_quotes() {
    let curly = ['\u{2018}', '\u{2019}', '\u{201a}', '\u{201b}'];
    let doubled: String = curly
        .iter()
        .map(|quote| format!("{quote}{quote}"))
        .collect();
    let plain: String = curly.iter().collect();
    let script = format!("/home/o'neil/{plain}/jsonkit.ps1");
    let quoted = format!("'/home/o''neil/{doubled}/jsonkit.ps1'");
    let marker = completion_support::install::MARKER;
    assert_eq!(
        startup_line(Shell::Pwsh, "jsonkit", std::path::Path::new(&script)),
        format!("if (Test-Path -LiteralPath {quoted}) {{ . {quoted} }} {marker}")
    );
    assert_eq!(
        startup_line(Shell::Bash, "jsonkit", std::path::Path::new("/o'n/x.bash")),
        format!(
            "if [ -n \"${{BASH_VERSION-}}\" ] && [ -f '/o'\\''n/x.bash' ]; then . '/o'\\''n/x.bash'; fi {marker}"
        )
    );
    assert_eq!(
        startup_line(Shell::Zsh, "jsonkit", std::path::Path::new("/o'n/z/_x")),
        format!(
            "fpath=('/o'\\''n/z' $fpath); if [ -f '/o'\\''n/z/_x' ]; then . '/o'\\''n/z/_x'; fi {marker}"
        )
    );
}

// checks

const HOME_SENTENCE: &str = "jsonkit cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.";

#[tokio::test]
async fn names_home_when_the_paths_need_it_and_it_is_not_absolute() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().env("HOME", "relative"),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(lines(&result.stderr), [HOME_SENTENCE]);
}

#[tokio::test]
async fn names_home_before_the_installation_record_when_both_need_it() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new()
            .env("HOME", "relative")
            .unset("XDG_STATE_HOME"),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(lines(&result.stderr), [HOME_SENTENCE]);
}

#[tokio::test]
async fn refuses_a_file_in_the_way_before_it_asks_powershell_for_its_profile() {
    let b = Sandbox::new();
    let script = b.script("pwsh");
    fs::create_dir_all(script.parent().unwrap()).unwrap();
    fs::write(&script, "mine\n").unwrap();
    let empty = b.root.join("empty");
    fs::create_dir(&empty).unwrap();
    let result = run(
        &b,
        &["completion", "install", "pwsh"],
        Scenario::new().env("PATH", &empty.to_string_lossy()),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "{} was not installed by jsonkit completion install.",
                script.display()
            ),
            in_the_way("install", "pwsh"),
        ]
    );
}

#[tokio::test]
async fn refuses_a_file_in_the_way_before_it_judges_the_startup_file() {
    let b = Sandbox::new();
    let script = b.script("bash");
    fs::create_dir_all(script.parent().unwrap()).unwrap();
    fs::write(&script, "mine\n").unwrap();
    fs::create_dir(b.home.join(".bashrc")).unwrap();
    let result = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "{} was not installed by jsonkit completion install.",
                script.display()
            ),
            in_the_way("install", "bash"),
        ]
    );
}

#[tokio::test]
async fn needs_no_home_when_absolute_variables_name_every_path() {
    let b = Sandbox::new();
    let zdotdir = b.root.join("zdot");
    let result = run(
        &b,
        &["completion", "install", "zsh"],
        Scenario::new()
            .env("HOME", "relative")
            .env("ZDOTDIR", &zdotdir.to_string_lossy()),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(zdotdir.join(".zshrc").exists());
}

#[tokio::test]
async fn refuses_completion_on_win32_with_exit_1_naming_the_print_command() {
    let cases: [(&[&str], &str); 7] = [
        (&["install", "zsh"], "zsh"),
        (&["install", "pwsh"], "powershell"),
        (&["install", "nu"], "nu"),
        (&["install"], "powershell"),
        (&["update"], "powershell"),
        (&["uninstall", "bash"], "bash"),
        (&["uninstall"], "powershell"),
    ];
    for (words, printer) in cases {
        let b = Sandbox::new();
        let mut argv = vec!["completion"];
        argv.extend_from_slice(words);
        let result = run(&b, &argv, Scenario::new().unset("SHELL").platform("win32")).await;
        assert_eq!(result.status, 1, "{words:?}");
        assert_eq!(result.stdout, "", "{words:?}");
        assert_eq!(
            lines(&result.stderr),
            [format!(
                "jsonkit completion installs bash, zsh, fish, pwsh, and nu completion on Linux and macOS. Print the script with jsonkit completion {printer} and load it yourself."
            )],
            "{words:?}"
        );
        assert!(names_in(&b.data).is_empty() && names_in(&b.state).is_empty());
        assert!(names_in(&b.home).is_empty());
    }
}

#[tokio::test]
async fn prints_the_powershell_script_on_win32() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "powershell"],
        Scenario::new().platform("win32"),
    )
    .await;
    assert_eq!((result.status, result.stderr.as_str()), (0, ""));
    assert_eq!(result.stdout, printed(&b, "powershell").await);
}

#[tokio::test]
async fn refuses_a_damaged_plugins_file_on_install_naming_install() {
    let b = Sandbox::new();
    let record = b.record_path("bash");
    fs::create_dir_all(record.parent().unwrap()).unwrap();
    fs::write(&record, "not json").unwrap();
    let result = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "{} cannot be read, so jsonkit will not change the files and line it lists. Remove it, the files it lists, and the line it added, then run jsonkit completion install again.",
            record.display()
        )]
    );
    assert!(names_in(&b.data).is_empty());
}

// files the record does not list

#[tokio::test]
async fn refuses_an_unrecorded_file_at_the_scripts_path_for_install_and_changes_nothing() {
    let b = Sandbox::new();
    let script = b.script("bash");
    fs::create_dir_all(script.parent().unwrap()).unwrap();
    fs::write(&script, "mine\n").unwrap();
    fs::write(b.home.join(".bashrc"), "set -o vi\n").unwrap();
    let before = (tree(&b.home), tree(&b.data));
    let result = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "{} was not installed by jsonkit completion install.",
                script.display()
            ),
            in_the_way("install", "bash"),
        ]
    );
    assert_eq!((tree(&b.home), tree(&b.data)), before);
}

#[tokio::test]
async fn refuses_a_recorded_script_changed_since_for_install_and_update_and_changes_nothing() {
    let b = Sandbox::new();
    let script = b.script("bash");
    completion_run(&b, &["install", "bash"]).await;
    fs::write(&script, "edited\n").unwrap();
    let before = b.trees();
    let installing = completion_run(&b, &["install", "bash"]).await;
    assert_eq!(installing.status, 1);
    assert_eq!(
        lines(&installing.stderr),
        [
            format!(
                "{} changed since jsonkit completion install wrote it.",
                script.display()
            ),
            in_the_way("install", "bash"),
        ]
    );
    let updating = completion_run(&b, &["update"]).await;
    assert_eq!(updating.status, 1);
    assert_eq!(
        lines(&updating.stderr),
        [
            format!(
                "{} changed since jsonkit completion install wrote it.",
                script.display()
            ),
            in_the_way("update", "bash"),
        ]
    );
    assert_eq!(b.trees(), before);
}

#[tokio::test]
async fn fails_update_for_every_shell_when_one_shells_script_was_edited() {
    let b = Sandbox::new();
    completion_run(&b, &["install", "bash"]).await;
    completion_run(&b, &["install", "zsh"]).await;
    fs::write(b.script("zsh"), "edited\n").unwrap();
    // An older script in Bash's file, so an update would otherwise rewrite it.
    fs::write(b.script("bash"), "old bash\n").unwrap();
    let bash = b.script("bash");
    b.edit_record("bash", |file| {
        file["files"] = json!([{ "digest": digest("old bash\n"), "path": bash }]);
    });
    let before = b.trees();
    let result = completion_run(&b, &["update"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "{} changed since jsonkit completion install wrote it.",
                b.script("zsh").display()
            ),
            in_the_way("update", "zsh"),
        ]
    );
    assert_eq!(b.trees(), before);
}

#[tokio::test]
async fn update_of_every_shell_names_the_script_a_folder_cannot_take_and_writes_none() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    completion_run(&b, &["install", "bash"]).await;
    completion_run(&b, &["install", "fish"]).await;
    fs::remove_file(b.script("bash")).unwrap();
    fs::remove_file(b.script("fish")).unwrap();
    let before = (tree(&b.config), b.trees());
    let folder = b.script("fish").parent().unwrap().to_owned();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = completion_run(&b, &["update"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot write {} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n",
            b.script("fish").display()
        )
    );
    assert_eq!((tree(&b.config), b.trees()), before);
}

#[tokio::test]
async fn update_of_a_steady_shell_checks_and_writes_nothing_though_its_record_folder_cannot_take_a_write()
 {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    completion_run(&b, &["install", "bash"]).await;
    let folder = b.record_path("bash").parent().unwrap().to_owned();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = completion_run(&b, &["update"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [format!("{} is unchanged.", b.script("bash").display())]
    );
}

#[tokio::test]
async fn nushell_installs_one_vendor_autoload_file_and_leaves_its_config_alone() {
    let b = Sandbox::new();
    let script = b.script("nu");
    let config = b.config.join("nushell/config.nu");
    let config_text = "$env.config.show_banner = false\n";
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    fs::write(&config, config_text).unwrap();

    let result = completion_run(&b, &["install", "nu"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "✔ Installed the nu completion script in {}.\nℹ Open a new shell to use it.\n",
            script.display()
        )
    );
    let printed = completion_run(&b, &["nu"]).await;
    assert_eq!(printed.status, 0, "{}", printed.stderr);
    assert_eq!(printed.stderr, "");
    assert!(printed.stdout.contains("export extern \"jsonkit\""));
    assert_eq!(fs::read_to_string(&script).unwrap(), printed.stdout);
    assert_subset(
        &b.recorded("nu"),
        &json!({ "files": [{ "path": script, "digest": digest(&printed.stdout) }], "lines": [] }),
    );
    assert!(names_in(&b.home).is_empty());
    assert_eq!(fs::read_to_string(&config).unwrap(), config_text);

    let again = completion_run(&b, &["install", "nu"]).await;
    assert_eq!(again.status, 0);
    assert_eq!(again.stdout, "");
    assert_eq!(
        again.stderr,
        format!("ℹ {} is unchanged.\n", script.display())
    );
}

#[tokio::test]
async fn nushell_install_failure_prints_a_literal_style_delimiter_in_the_path() {
    let b = Sandbox::new();
    let data = b.root.join("icon\u{e002}-data");
    fs::write(&data, "A file where the data folder is needed.").unwrap();
    let script = data.join("nushell/vendor/autoload/jsonkit.nu");

    let result = run(
        &b,
        &["completion", "install", "nu"],
        Scenario::new().env("XDG_DATA_HOME", &data.to_string_lossy()),
    )
    .await;

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot reach {} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.\n",
            script.display()
        )
    );
}

// Unescaped, U+E003 and the code after it read as the escape of U+E002, so the path loses characters.
#[tokio::test]
async fn the_line_to_add_prints_as_it_is_when_the_script_path_holds_a_style_delimiter() {
    let b = Sandbox::new();
    let data = b.root.join("my\u{e002}\u{e003}E002data");
    // A UTF-16 file is one the plugin may not change, whoever runs the test.
    fs::write(b.home.join(".bashrc"), [0xfe, 0xff, 0x00, 0x73]).unwrap();

    let result = run(
        &b,
        &["completion", "install", "bash"],
        Scenario::new().env("XDG_DATA_HOME", &data.to_string_lossy()),
    )
    .await;

    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        result.stdout,
        format!(
            "{}\n",
            bash_line(&data.join("jsonkit/completion/jsonkit.bash"))
        )
    );
}

#[tokio::test]
async fn nushell_uses_the_platform_data_folder_unless_xdg_data_home_is_absolute() {
    for (platform, variable, folder) in [
        ("darwin", None, "Library/Application Support"),
        ("darwin", Some(""), "Library/Application Support"),
        (
            "darwin",
            Some("relative/data"),
            "Library/Application Support",
        ),
        ("linux", None, ".local/share"),
    ] {
        let b = Sandbox::new();
        let scenario = Scenario::new().platform(platform);
        let scenario = match variable {
            Some(value) => scenario.env("XDG_DATA_HOME", value),
            None => scenario.unset("XDG_DATA_HOME"),
        };
        let result = run(&b, &["completion", "install", "nu"], scenario).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
        let path = b
            .home
            .join(folder)
            .join("nushell/vendor/autoload/jsonkit.nu");
        assert_eq!(fs::read_to_string(path).unwrap(), printed(&b, "nu").await);
    }
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install", "nu"],
        Scenario::new().platform("darwin"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(b.script("nu").is_file());
}

#[tokio::test]
async fn nushell_install_follows_shell_when_the_argument_is_omitted() {
    let b = Sandbox::new();
    let result = run(
        &b,
        &["completion", "install"],
        Scenario::new().env("SHELL", "/usr/bin/nu"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(b.script("nu").is_file());
    assert!(b.record_path("nu").is_file());
}

#[tokio::test]
async fn nushell_update_rewrites_the_script_at_the_recorded_path() {
    let b = Sandbox::new();
    let script = b.script("nu");
    let config = b.config.join("nushell/config.nu");
    let config_text = "$env.config.show_banner = false\n";
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    fs::write(&config, config_text).unwrap();
    let install = completion_run(&b, &["install", "nu"]).await;
    assert_eq!(install.status, 0, "{}", install.stderr);
    fs::write(&script, "old nu\n").unwrap();
    b.edit_record("nu", |record| {
        record["files"] = json!([{ "path": script, "digest": digest("old nu\n") }]);
    });

    let result = run(
        &b,
        &["completion", "update"],
        Scenario::new().unset("XDG_DATA_HOME"),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "✔ Updated the nu completion script in {}.\n",
            script.display()
        )
    );
    assert_eq!(
        fs::read_to_string(&script).unwrap(),
        printed(&b, "nu").await
    );
    assert!(names_in(&b.home).is_empty());
    assert_eq!(fs::read_to_string(config).unwrap(), config_text);
}

#[tokio::test]
async fn nushell_uninstall_removes_the_script_and_record_and_preserves_config() {
    for words in [&["uninstall", "nu"][..], &["uninstall"][..]] {
        let b = Sandbox::new();
        let config = b.config.join("nushell/config.nu");
        let config_text = "$env.config.show_banner = false\n";
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        fs::write(&config, config_text).unwrap();
        let install = completion_run(&b, &["install", "nu"]).await;
        assert_eq!(install.status, 0, "{}", install.stderr);
        let result = completion_run(&b, words).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
        assert_eq!(result.stdout, "");
        assert_eq!(
            result.stderr,
            format!("ℹ Removed {}.\n", b.script("nu").display())
        );
        assert!(!b.script("nu").exists());
        assert!(!b.record_path("nu").exists());
        assert_eq!(fs::read_to_string(config).unwrap(), config_text);
    }
}

#[tokio::test]
async fn keeps_the_recorded_startup_line_until_a_broken_directory_link_is_repaired() {
    for pending in [false, true] {
        let b = Sandbox::new();
        let startup = b.home.join(".zshrc");
        let release = b.home.join("dotfiles/release");
        let moved = b.home.join("unavailable");
        fs::create_dir_all(&release).unwrap();
        fs::write(release.join("zshrc"), "setopt autocd\n").unwrap();
        symlink("release", b.home.join("dotfiles/current")).unwrap();
        if pending {
            // The parent of the linked folder is dotfiles, even though the link sits in home.
            fs::create_dir(b.home.join("dotfiles/sub")).unwrap();
            symlink("dotfiles/sub", b.home.join("alias")).unwrap();
            symlink(b.home.join("profile"), &startup).unwrap();
            symlink("alias/../current/zshrc", b.home.join("profile")).unwrap();
        } else {
            symlink("dotfiles/current/zshrc", &startup).unwrap();
        }
        let install = completion_run(&b, &["install", "zsh"]).await;
        assert_eq!(install.status, 0, "{}", install.stderr);
        let held = b.recorded("zsh");
        let line = zsh_line(&b.script("zsh"));
        assert_eq!(held["lines"], json!([{"line": line, "path": startup}]));
        if pending {
            // The first install stopped just before it committed the record.
            b.edit_record("zsh", |file| {
                file["state"] = json!("pending");
                file["files"] = json!([{"intended": held["files"][0]["digest"], "path": b.script("zsh"), "prior": null}]);
                file["lines"] = json!([{"intended": line, "path": startup, "prior": null}]);
            });
        }
        fs::rename(&release, &moved).unwrap();
        let before = tree(&b.root);
        for args in [&["uninstall", "zsh"][..], &["update"], &["install", "zsh"]] {
            let result = completion_run(&b, args).await;
            assert_eq!(result.status, 1, "{args:?}: {}", result.stderr);
            assert_eq!(result.stdout, "");
            assert_eq!(
                result.stderr,
                format!(
                    "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
                    startup.display()
                )
            );
            assert!(tree(&b.root) == before, "{args:?} changed the installation");
        }
        fs::rename(moved, release).unwrap();
        let result = completion_run(&b, &["uninstall", "zsh"]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
        assert_eq!(fs::read_to_string(startup).unwrap(), "setopt autocd\n");
        assert!(!b.record_path("zsh").exists());
    }
}

#[tokio::test]
async fn removes_the_script_when_a_linked_startup_file_has_a_missing_final_target() {
    let b = Sandbox::new();
    let startup = b.home.join(".zshrc");
    let target = b.home.join("profile");
    fs::write(&target, "").unwrap();
    symlink("profile", &startup).unwrap();
    let install = completion_run(&b, &["install", "zsh"]).await;
    assert_eq!(install.status, 0, "{}", install.stderr);
    fs::remove_file(target).unwrap();
    let result = completion_run(&b, &["uninstall", "zsh"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "ℹ Removed {}.\nℹ {} no longer holds the line jsonkit completion install added, so it was left as it is.\n",
            b.script("zsh").display(),
            startup.display()
        )
    );
    assert_eq!(
        fs::read_link(startup).unwrap(),
        std::path::Path::new("profile")
    );
    assert!(!b.record_path("zsh").exists());
}

const UNWRITABLE_TAIL: &str = "because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n";

#[tokio::test]
async fn uninstall_with_no_shell_removes_none_when_a_pending_shells_leftover_staging_file_cannot_be_removed()
 {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let zdotdir = b.home.join("zdot");
    fs::create_dir(&zdotdir).unwrap();
    let zsh = || Scenario::new().env("ZDOTDIR", zdotdir.to_str().unwrap());
    // Zsh comes first and records the folders both scripts share, so Bash hands none over.
    let installed = run(&b, &["completion", "install", "zsh"], zsh()).await;
    assert_eq!(installed.status, 0, "{}", installed.stderr);
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
    // A Zsh reinstall stopped before it renamed its staging file over .zshrc.
    let held = b.recorded("zsh");
    b.edit_record("zsh", |file| {
        file["state"] = json!("pending");
        file["files"] = json!(
            held["files"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| json!({
                    "intended": entry["digest"],
                    "path": entry["path"],
                    "prior": entry["digest"],
                }))
                .collect::<Vec<_>>()
        );
        file["lines"] = json!(
            held["lines"]
                .as_array()
                .unwrap()
                .iter()
                .map(|entry| json!({
                    "intended": format!("{} # moved", entry["line"].as_str().unwrap()),
                    "path": entry["path"],
                    "prior": entry["line"],
                }))
                .collect::<Vec<_>>()
        );
    });
    fs::write(zdotdir.join("..zshrc.0123456789abcdef.loom-staging"), "").unwrap();
    let startup = fs::canonicalize(zdotdir.join(".zshrc")).unwrap();
    fs::set_permissions(&zdotdir, fs::Permissions::from_mode(0o555)).unwrap();
    let before = b.trees();
    let result = run(&b, &["completion", "uninstall"], zsh()).await;
    let after = b.trees();
    fs::set_permissions(&zdotdir, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!("Cannot write {} {UNWRITABLE_TAIL}", startup.display())
    );
    assert!(
        after == before,
        "a shell or its installation record changed"
    );
}

#[tokio::test]
async fn uninstall_of_one_shell_checks_every_shell_that_receives_a_folder_before_it_writes_any_plugins_file()
 {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let outer = b.data.join("jsonkit");
    let inner = outer.join("completion");
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
    // Zsh's script sits under Bash's outer folder alone, and Fish's under its inner one.
    for (shell, variable, location) in [
        ("zsh", "XDG_DATA_HOME", &outer),
        ("fish", "XDG_CONFIG_HOME", &inner),
    ] {
        let installed = run(
            &b,
            &["completion", "install", shell],
            Scenario::new().env(variable, location.to_str().unwrap()),
        )
        .await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
    }
    // A Fish reinstall stopped before it renamed its staging file into the configuration folder.
    let moved = b.script("fish");
    let folder = moved.parent().unwrap().to_owned();
    let held = b.recorded("fish");
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        folder.join(".jsonkit.fish.0123456789abcdef.loom-staging"),
        "",
    )
    .unwrap();
    b.edit_record("fish", |file| {
        file["state"] = json!("pending");
        let files = held["files"].as_array().unwrap();
        let mut entries: Vec<_> = files
            .iter()
            .map(|entry| json!({ "intended": null, "path": entry["path"], "prior": entry["digest"] }))
            .collect();
        entries.extend(files.iter().map(
            |entry| json!({ "intended": entry["digest"], "path": moved, "prior": null }),
        ));
        file["files"] = json!(entries);
    });
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let before = (tree(&b.config), b.trees());
    let result = completion_run(&b, &["uninstall", "bash"]).await;
    let after = (tree(&b.config), b.trees());
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!("Cannot write {} {UNWRITABLE_TAIL}", moved.display())
    );
    assert!(
        after == before,
        "a shell or its installation record changed"
    );
}

#[tokio::test]
async fn uninstall_with_no_shell_resolves_every_folder_a_later_shell_hands_over_before_it_removes_any_shell()
 {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let older = b.root.join("older-data");
    let newer = b.root.join("newer-data");
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
    for data in [&older, &newer] {
        fs::create_dir(data).unwrap();
        let installed = run(
            &b,
            &["completion", "install", "zsh"],
            Scenario::new().env("XDG_DATA_HOME", data.to_str().unwrap()),
        )
        .await;
        assert_eq!(installed.status, 0, "{}", installed.stderr);
    }
    assert_eq!(completion_run(&b, &["install", "fish"]).await.status, 0);
    // The folder Zsh's first install created is now a link through a folder nobody may search.
    let folder = older.join("jsonkit/completion/zsh");
    assert!(
        b.recorded("zsh")["directories"]
            .as_array()
            .unwrap()
            .iter()
            .any(|entry| entry.as_str() == folder.to_str()),
        "the record lists {}",
        folder.display()
    );
    let blocked = b.root.join("blocked");
    fs::create_dir_all(blocked.join("completions")).unwrap();
    fs::remove_dir_all(&folder).unwrap();
    symlink(blocked.join("completions"), &folder).unwrap();
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o600)).unwrap();
    let before = tree(&b.root);
    let result = completion_run(&b, &["uninstall"]).await;
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.\n",
            folder.display()
        )
    );
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o600)).unwrap();
    let after = tree(&b.root);
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(after == before, "the installation changed");
}

// The folders a variable names are written and read by their bytes. The record holds UTF-8 paths,
// so a script or startup line under such a folder is refused, and the folder its text spells is
// left alone.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn an_install_refuses_the_folder_a_variable_names_and_leaves_the_one_its_text_spells() {
    use crate::native_pair::{PATH_NOT_UTF8, pair};

    for (shell, variable) in [
        ("bash", "XDG_DATA_HOME"),
        ("nu", "XDG_DATA_HOME"),
        ("fish", "XDG_CONFIG_HOME"),
        ("zsh", "ZDOTDIR"),
        ("bash", "HOME"),
    ] {
        let b = Sandbox::new();
        let (selected, spelled) = pair(&b.root, "folder");
        let mut scenario = Scenario::new().native_env(variable, selected.as_os_str());
        // The data folder falls under the home only with no variable of its own.
        if variable == "HOME" {
            scenario = scenario.unset("XDG_DATA_HOME");
        }
        let ran = run(&b, &["completion", "install", shell], scenario).await;
        assert_eq!(
            (ran.status, ran.stderr.as_str()),
            (1, PATH_NOT_UTF8),
            "{shell} {variable}"
        );
        for folder in [&selected, &spelled] {
            assert_eq!(names_in(folder).len(), 0, "{shell} {variable}");
        }
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_startup_file_is_judged_in_the_folder_zdotdir_names() {
    use crate::native_pair::pair;

    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let (selected, spelled) = pair(&b.root, "zdot");
    fs::set_permissions(&selected, fs::Permissions::from_mode(0o500)).unwrap();
    let scenario = Scenario::new().native_env("ZDOTDIR", selected.as_os_str());
    let ran = run(&b, &["completion", "install", "zsh"], scenario).await;
    fs::set_permissions(&selected, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert!(b.script("zsh").is_file());
    assert_eq!(b.recorded("zsh")["lines"], json!([]));
    assert!(
        ran.stderr.contains(&format!(
            "jsonkit cannot change {}/zdot\\xFF/.zshrc, so add this line to it yourself:",
            b.root.display()
        )),
        "{}",
        ran.stderr
    );
    for folder in [&selected, &spelled] {
        assert_eq!(names_in(folder).len(), 0);
    }
}

/// What a run says of a path it cannot pass on as text.
#[cfg(target_os = "linux")]
fn path_not_utf8(path: &str) -> String {
    format!(
        "jsonkit cannot use {path}, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again.\n"
    )
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn pwsh_is_not_asked_for_a_profile_whose_folder_it_would_report_as_other_text() {
    use crate::completion_support::install::{answer_of, fake_pwsh};
    use crate::native_pair::pair;

    for (variable, folder) in [("HOME", "/.config"), ("XDG_CONFIG_HOME", "")] {
        let b = Sandbox::new();
        let (selected, spelled) = pair(&b.root, "folder");
        let bin = b.root.join("bin");
        // PowerShell reports the folder its variable's text spells.
        let profile = spelled.join("powershell/profile.ps1");
        let (_, fake) = fake_pwsh(&bin, &answer_of(profile.to_str().unwrap()), 0, false);
        let scenario = Scenario::new()
            .unset("XDG_CONFIG_HOME")
            .native_env(variable, selected.as_os_str())
            .pwsh_env(&b, &bin)
            .program(fake.clone());
        let before = b.trees();
        let ran = run(&b, &["completion", "install", "pwsh"], scenario).await;
        let shown = format!("{}/folder\\xFF{folder}", b.root.display());
        assert_eq!(
            (ran.status, ran.stderr),
            (1, path_not_utf8(&shown)),
            "{variable}"
        );
        assert!(!b.root.join("pwsh.log").exists(), "{variable}");
        assert_eq!(names_in(&spelled).len(), 0, "{variable}");
        assert_eq!(b.trees(), before, "{variable}");

        // A literal U+FFFD is the folder's own name.
        let scenario = Scenario::new()
            .unset("XDG_CONFIG_HOME")
            .env(variable, spelled.to_str().unwrap())
            .pwsh_env(&b, &bin)
            .program(fake);
        let ran = run(&b, &["completion", "install", "pwsh"], scenario).await;
        assert_eq!(ran.status, 0, "{variable}: {}", ran.stderr);
        assert!(profile.is_file(), "{variable}");
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn pwsh_is_found_on_path_by_the_bytes_of_its_folder() {
    use crate::completion_support::install::{answer_of, fake_pwsh};
    use crate::native_pair::pair;

    let b = Sandbox::new();
    let (selected, spelled) = pair(&b.root, "bin");
    let profile = b.root.join("profile.ps1");
    let answer = answer_of(profile.to_str().unwrap());
    let (_, wrong) = fake_pwsh(&spelled, &answer, 0, false);
    fake_pwsh(&selected, &answer, 0, false);
    let scenario = Scenario::new()
        .pwsh_env(&b, &selected)
        .native_env("PATH", selected.as_os_str())
        .program(wrong);
    let before = b.trees();
    let ran = run(&b, &["completion", "install", "pwsh"], scenario).await;
    assert_eq!(
        (ran.status, ran.stderr),
        (
            1,
            path_not_utf8(&format!("{}/bin\\xFF/pwsh", b.root.display()))
        )
    );
    assert!(!b.root.join("pwsh.log").exists());
    // The command took its turn, which leaves only the record's empty folder.
    fs::remove_dir(b.state.join("jsonkit/installation")).unwrap();
    fs::remove_dir(b.state.join("jsonkit")).unwrap();
    assert_eq!(b.trees(), before);
}

#[tokio::test]
async fn a_recorded_script_below_a_link_whose_folder_is_gone_fails_every_child_naming_the_script() {
    for args in [&["install", "zsh"][..], &["update"], &["uninstall", "zsh"]] {
        let b = Sandbox::new();
        let script = b.script("zsh");
        let folder = script.parent().unwrap().to_path_buf();
        let gone = b.root.join("gone");
        fs::create_dir(&gone).unwrap();
        fs::create_dir_all(folder.parent().unwrap()).unwrap();
        symlink(&gone, &folder).unwrap();
        let install = completion_run(&b, &["install", "zsh"]).await;
        assert_eq!(install.status, 0, "{}", install.stderr);
        fs::remove_dir_all(&gone).unwrap();
        let before = b.recorded("zsh");
        let result = completion_run(&b, args).await;
        assert_eq!(result.status, 1, "{args:?}: {}", result.stderr);
        assert_eq!(result.stdout, "");
        assert_eq!(
            result.stderr,
            format!(
                "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
                script.display()
            ),
            "{args:?}"
        );
        assert_eq!(b.recorded("zsh"), before);
    }
}
