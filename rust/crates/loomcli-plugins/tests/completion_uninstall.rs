//! Ports `completion-install.test.ts`, part three: `uninstall`.

#![cfg(feature = "completion")]
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod completion_support;

use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::PathBuf;
use std::sync::{Mutex, Once};

use completion_support::install::{
    Sandbox, Scenario, answer_of, bash_line, completion_run, digest, fake_pwsh, lines, names_in,
    printed, run, tree, zsh_line,
};
use loomcli_plugins::installation_test_support::{Step, set_probe};
use serde_json::json;

fn text(path: &std::path::Path) -> String {
    fs::read_to_string(path).unwrap()
}

#[tokio::test]
async fn removes_the_script_the_line_and_each_created_folder_leaving_the_startup_file_as_it_was() {
    let b = Sandbox::new();
    let startup = b.home.join(".zshrc");
    fs::write(&startup, "setopt autocd\n").unwrap();
    completion_run(&b, &["install", "zsh"]).await;
    let result = completion_run(&b, &["uninstall", "zsh"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!("Removed {}.", b.script("zsh").display()),
            format!("Removed the line from {}.", startup.display()),
        ]
    );
    assert_eq!(text(&startup), "setopt autocd\n");
    assert!(names_in(&b.data).is_empty());
    assert!(!b.record_path("zsh").exists());
}

#[tokio::test]
async fn never_records_or_removes_a_line_the_operator_added_by_hand_to_a_file_it_may_change() {
    let b = Sandbox::new();
    let script = b.script("zsh");
    let startup = b.home.join(".zshrc");
    let content = format!("setopt autocd\n{}\n", zsh_line(&script));
    fs::write(&startup, &content).unwrap();
    let installing = completion_run(&b, &["install", "zsh"]).await;
    assert_eq!(installing.status, 0, "{}", installing.stderr);
    assert_eq!(
        lines(&installing.stderr),
        [
            format!(
                "Installed the zsh completion script in {}.",
                script.display()
            ),
            format!("{} already loads it.", startup.display()),
            "Open a new shell to use it.".to_owned(),
        ]
    );
    assert_eq!(b.recorded("zsh")["lines"], json!([]));
    let removing = completion_run(&b, &["uninstall", "zsh"]).await;
    assert_eq!(removing.status, 0, "{}", removing.stderr);
    assert_eq!(
        lines(&removing.stderr),
        [format!("Removed {}.", script.display())]
    );
    assert_eq!(text(&startup), content);
}

#[tokio::test]
async fn leaves_an_edited_line_and_an_edited_script_stating_each() {
    let b = Sandbox::new();
    let script = b.script("bash");
    let startup = b.home.join(".bashrc");
    completion_run(&b, &["install", "bash"]).await;
    fs::write(&startup, format!("{} # mine\n", bash_line(&script))).unwrap();
    fs::write(&script, "edited\n").unwrap();
    let result = completion_run(&b, &["uninstall", "bash"]).await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "{} changed since jsonkit completion install wrote it, so it was left in place.",
                script.display()
            ),
            format!(
                "{} no longer holds the line jsonkit completion install added, so it was left as it is.",
                startup.display()
            ),
        ]
    );
    assert_eq!(text(&script), "edited\n");
    assert_eq!(text(&startup), format!("{} # mine\n", bash_line(&script)));
}

#[tokio::test]
async fn states_a_script_already_gone() {
    let b = Sandbox::new();
    completion_run(&b, &["install", "fish"]).await;
    fs::remove_file(b.script("fish")).unwrap();
    let result = completion_run(&b, &["uninstall"]).await;
    assert_eq!(
        lines(&result.stderr),
        [format!("{} was already gone.", b.script("fish").display())]
    );
}

#[tokio::test]
async fn removes_every_installed_shell_with_no_shell_and_only_the_named_one_otherwise() {
    let b = Sandbox::new();
    completion_run(&b, &["install", "bash"]).await;
    completion_run(&b, &["install", "zsh"]).await;
    let one = completion_run(&b, &["uninstall", "zsh"]).await;
    assert_eq!(one.status, 0, "{}", one.stderr);
    assert!(!b.script("zsh").exists());
    assert!(b.script("bash").exists());
    assert_eq!(
        text(&b.home.join(".bashrc")),
        format!("{}\n", bash_line(&b.script("bash")))
    );
    completion_run(&b, &["install", "zsh"]).await;
    let every = completion_run(&b, &["uninstall"]).await;
    assert_eq!(every.status, 0, "{}", every.stderr);
    assert_eq!(
        lines(&every.stderr),
        [
            format!("Removed {}.", b.script("bash").display()),
            format!(
                "Removed the line from {}.",
                b.home.join(".bashrc").display()
            ),
            format!("Removed {}.", b.script("zsh").display()),
            format!("Removed the line from {}.", b.home.join(".zshrc").display()),
        ]
    );
    assert!(names_in(&b.data).is_empty());
}

#[tokio::test]
async fn after_installing_two_shells_uninstalling_them_in_either_order_leaves_no_folder_either_created()
 {
    let orders: [[&str; 4]; 6] = [
        ["zsh", "bash", "zsh", "bash"],
        ["zsh", "bash", "bash", "zsh"],
        ["bash", "zsh", "bash", "zsh"],
        ["bash", "zsh", "zsh", "bash"],
        ["bash", "pwsh", "pwsh", "bash"],
        ["pwsh", "bash", "pwsh", "bash"],
    ];
    for order in orders {
        let b = Sandbox::new();
        let bin = b.root.join("bin");
        let profile = b.home.join("profile.ps1");
        let (_, fake) = fake_pwsh(&bin, &answer_of(&profile.to_string_lossy()), 0, false);
        for (index, shell) in order.iter().enumerate() {
            let verb = if index < 2 { "install" } else { "uninstall" };
            let scenario = Scenario::new().pwsh_env(&b, &bin).program(fake.clone());
            let result = run(&b, &["completion", verb, shell], scenario).await;
            assert_eq!(
                result.status, 0,
                "{order:?} {verb} {shell}: {}",
                result.stderr
            );
        }
        assert!(names_in(&b.data).is_empty(), "{order:?}");
    }
}

#[tokio::test]
async fn hands_a_folder_to_a_shell_whose_script_reaches_it_through_a_symbolic_link_so_uninstalling_both_leaves_no_folder()
 {
    let b = Sandbox::new();
    let alias = b.root.join("alias");
    symlink(&b.data, &alias).unwrap();
    let through_link = || Scenario::new().env("XDG_DATA_HOME", &alias.to_string_lossy());
    assert_eq!(completion_run(&b, &["install", "zsh"]).await.status, 0);
    assert_eq!(
        run(&b, &["completion", "install", "bash"], through_link())
            .await
            .status,
        0
    );
    assert_eq!(completion_run(&b, &["uninstall", "zsh"]).await.status, 0);
    assert_eq!(
        run(&b, &["completion", "uninstall", "bash"], through_link())
            .await
            .status,
        0
    );
    assert!(names_in(&b.data).is_empty());
}

#[tokio::test]
async fn deletes_a_pending_file_that_records_nothing_and_the_empty_folders_it_created() {
    for words in [&["uninstall"][..], &["uninstall", "bash"][..]] {
        let b = Sandbox::new();
        let script = b.script("bash");
        let record = b.record_path("bash");
        let created = [
            b.data.join("jsonkit"),
            script.parent().unwrap().to_path_buf(),
        ];
        for directory in &created {
            fs::create_dir(directory).unwrap();
        }
        fs::create_dir_all(record.parent().unwrap()).unwrap();
        fs::write(
            &record,
            format!(
                "{}\n",
                json!({
                    "directories": created,
                    "files": [{ "intended": digest(&printed(&b, "bash").await), "path": script, "prior": null }],
                    "format": 1,
                    "lines": [{ "intended": bash_line(&script), "path": b.home.join(".bashrc"), "prior": null }],
                    "state": "pending",
                })
            ),
        )
        .unwrap();
        let result = completion_run(&b, words).await;
        assert_eq!(result.status, 0, "{words:?}: {}", result.stderr);
        assert_eq!(
            lines(&result.stderr),
            ["jsonkit has no completion installed, so there is nothing to remove."],
            "{words:?}"
        );
        assert!(!record.exists(), "{words:?}");
        assert!(names_in(&b.data).is_empty(), "{words:?}");
    }
}

#[tokio::test]
async fn fails_with_no_shell_and_changes_nothing_when_one_shells_plugins_file_is_damaged() {
    let b = Sandbox::new();
    completion_run(&b, &["install", "bash"]).await;
    completion_run(&b, &["install", "zsh"]).await;
    fs::write(b.record_path("bash"), "{\"format\":1").unwrap();
    let before = (tree(&b.home), tree(&b.data), tree(&b.state));
    let result = completion_run(&b, &["uninstall"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "{} cannot be read, so jsonkit will not change the files and line it lists. Remove it, the files it lists, and the line it added, then run jsonkit completion uninstall again.",
            b.record_path("bash").display()
        )]
    );
    assert_eq!((tree(&b.home), tree(&b.data), tree(&b.state)), before);
}

#[tokio::test]
async fn uninstall_reads_every_other_shell_before_transferring_any_directories() {
    let b = Sandbox::new();
    for shell in ["bash", "zsh", "fish"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let fish_script = b.script("fish");
    let blocked = fish_script.parent().unwrap();
    fs::rename(blocked, b.root.join("saved-fish-completions")).unwrap();
    fs::write(blocked, "A file where the completion folder was.").unwrap();

    let before = (tree(&b.home), tree(&b.data), tree(&b.state));
    let result = completion_run(&b, &["uninstall", "bash"]).await;
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot reach {} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.\n",
            fish_script.display()
        )
    );
    assert_eq!((tree(&b.home), tree(&b.data), tree(&b.state)), before);
}

#[tokio::test]
async fn uninstall_names_the_unreachable_script_before_transferring_any_directories() {
    let b = Sandbox::new();
    for shell in ["bash", "zsh"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let zsh_script = b.script("zsh");
    let zsh_folder = zsh_script.parent().unwrap();
    fs::rename(zsh_folder, b.root.join("saved-zsh-completion")).unwrap();
    symlink(b.root.join("missing-zsh-completion"), zsh_folder).unwrap();
    let before = (tree(&b.config), b.trees());

    let result = completion_run(&b, &["uninstall", "bash"]).await;

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
            zsh_script.display()
        )
    );
    assert_eq!((tree(&b.config), b.trees()), before);
}

const UNWRITABLE_TAIL: &str = "because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n";

static INSTALL_PROBE: Once = Once::new();
static BLOCKED_RENAMES: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn block_rename(step: Step<'_>) {
    let Step::BeforeRename { to, .. } = step else {
        return;
    };
    let mut blocked = BLOCKED_RENAMES.lock().unwrap();
    if let Some(index) = blocked.iter().position(|path| path == to) {
        blocked.swap_remove(index);
        fs::set_permissions(to.parent().unwrap(), fs::Permissions::from_mode(0o555)).unwrap();
    }
}

fn block_next_rename(path: PathBuf) {
    INSTALL_PROBE.call_once(|| assert!(set_probe(block_rename)));
    BLOCKED_RENAMES.lock().unwrap().push(path);
}

#[tokio::test]
async fn uninstall_leaves_both_shells_when_pending_recovery_cannot_remove_startup_staging() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let zdotdir = b.home.join("zdot");
    fs::create_dir(&zdotdir).unwrap();
    let startup = zdotdir.join(".zshrc");
    let zsh = || Scenario::new().env("ZDOTDIR", zdotdir.to_str().unwrap());
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
    let first = run(&b, &["completion", "install", "zsh"], zsh()).await;
    assert_eq!(first.status, 0, "{}", first.stderr);

    let other_data = b.root.join("other-data");
    fs::create_dir(&other_data).unwrap();
    let permissions = fs::metadata(&zdotdir).unwrap().permissions();
    let real_startup = fs::canonicalize(&startup).unwrap();
    block_next_rename(real_startup.clone());
    let reinstall = run(
        &b,
        &["completion", "install", "zsh"],
        zsh().env("XDG_DATA_HOME", other_data.to_str().unwrap()),
    )
    .await;
    assert_eq!(reinstall.status, 1, "{}", reinstall.stderr);
    assert_eq!(b.recorded("zsh")["state"], "pending");
    let staged = names_in(&zdotdir)
        .into_iter()
        .find(|name| name.starts_with("..zshrc.") && name.ends_with(".loom-staging"))
        .expect("the interrupted rename left a staging file");
    let before = (b.trees(), tree(&other_data));
    let result = run(&b, &["completion", "uninstall"], zsh()).await;
    let after = (b.trees(), tree(&other_data));
    fs::set_permissions(&zdotdir, permissions.clone()).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!("Cannot write {} {UNWRITABLE_TAIL}", real_startup.display())
    );
    assert_eq!(after, before);

    let startup_content = text(&startup);
    fs::remove_file(zdotdir.join(staged)).unwrap();
    fs::set_permissions(&zdotdir, fs::Permissions::from_mode(0o555)).unwrap();
    let retry = run(&b, &["completion", "uninstall"], zsh()).await;
    fs::set_permissions(&zdotdir, permissions).unwrap();

    assert_eq!(retry.status, 0, "{}", retry.stderr);
    assert_eq!(retry.stdout, format!("{}\n", zsh_line(&b.script("zsh"))));
    assert_eq!(text(&startup), startup_content);
    assert!(!b.record_path("bash").exists());
    assert!(!b.record_path("zsh").exists());
}

#[tokio::test]
async fn named_uninstall_checks_every_recipient_before_transferring_any_directories() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let outer = b.data.join("jsonkit");
    let inner = outer.join("completion");
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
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

    let new_script = b.script("fish");
    block_next_rename(new_script.clone());
    let interrupted = completion_run(&b, &["install", "fish"]).await;
    assert_eq!(interrupted.status, 1, "{}", interrupted.stderr);
    assert_eq!(b.recorded("fish")["state"], "pending");
    let staging_folder = new_script.parent().unwrap();
    assert!(
        names_in(staging_folder)
            .iter()
            .any(|entry| entry.ends_with(".loom-staging"))
    );
    let before = (tree(&b.config), b.trees());

    let result = completion_run(&b, &["uninstall", "bash"]).await;
    let after = (tree(&b.config), b.trees());
    fs::set_permissions(staging_folder, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert!(
        after == before,
        "a shell or its installation record changed"
    );
    assert_eq!(
        result.stderr,
        format!("Cannot write {} {UNWRITABLE_TAIL}", new_script.display())
    );
}

/// Ports `uninstall of every shell checks each before it removes any` (`installation-write-errors`
/// :531): a file holds the place of the fish script's folder, and no shell is removed.
#[tokio::test]
async fn uninstall_of_every_shell_checks_each_before_it_removes_any() {
    let b = Sandbox::new();
    for shell in ["bash", "fish"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let fish_script = b.script("fish");
    let blocked = fish_script.parent().unwrap().to_owned();
    fs::rename(&blocked, b.root.join("saved-fish-completions")).unwrap();
    fs::write(&blocked, "A file where the completion folder was.").unwrap();
    let before = (tree(&b.config), b.trees());

    let result = completion_run(&b, &["uninstall"]).await;

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot reach {} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.\n",
            fish_script.display()
        )
    );
    assert_eq!((tree(&b.config), b.trees()), before);
}

#[tokio::test]
async fn uninstall_of_every_shell_checks_a_later_shells_handover_before_removing_any() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    let old_data = b.root.join("old-zsh-data");
    let new_data = b.root.join("new-zsh-data");
    assert_eq!(completion_run(&b, &["install", "bash"]).await.status, 0);
    for data in [&old_data, &new_data] {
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

    let old_folder = old_data.join("jsonkit/completion/zsh");
    assert!(names_in(&old_folder).is_empty());
    fs::rename(&old_folder, b.root.join("saved-zsh-completions")).unwrap();
    let blocked = b.root.join("blocked");
    let target = blocked.join("completions");
    fs::create_dir_all(&target).unwrap();
    symlink(&target, &old_folder).unwrap();
    let before = tree(&b.root);

    let permissions = fs::metadata(&blocked).unwrap().permissions();
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o600)).unwrap();
    let result = completion_run(&b, &["uninstall"]).await;
    fs::set_permissions(&blocked, permissions).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.\n",
            old_folder.display()
        )
    );
    assert!(tree(&b.root) == before, "the installation changed");
}

/// Ports `uninstall of every shell names the script a folder cannot give up and removes none`
/// (:617): the bash script comes first in the order and must stay.
#[tokio::test]
async fn uninstall_of_every_shell_names_the_script_a_folder_cannot_give_up_and_removes_none() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    for shell in ["bash", "fish"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let before = (tree(&b.config), b.trees());
    let folder = b.script("fish").parent().unwrap().to_owned();

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = completion_run(&b, &["uninstall"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot write {} {UNWRITABLE_TAIL}",
            b.script("fish").display()
        )
    );
    assert_eq!((tree(&b.config), b.trees()), before);
}

/// A startup file of the first shell is untouched and its record stays when a later shell's
/// folder cannot give up its script.
#[tokio::test]
async fn uninstall_leaves_the_first_shells_startup_line_and_record_when_a_later_shell_cannot_be_removed()
 {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    for shell in ["bash", "zsh"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let before = b.trees();
    let folder = b.script("zsh").parent().unwrap().to_owned();

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = completion_run(&b, &["uninstall"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(
        result.stderr,
        format!(
            "Cannot write {} {UNWRITABLE_TAIL}",
            b.script("zsh").display()
        )
    );
    assert_eq!(b.trees(), before);
    assert!(b.script("bash").exists());
    assert!(b.record_path("bash").exists());
}

/// The check before the first removal recovers nothing and removes no leftover: a pending record
/// and a staging file beside it stay as they were when a later shell cannot be removed.
#[tokio::test]
async fn a_refused_uninstall_leaves_a_pending_record_and_its_staging_file_as_they_were() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let b = Sandbox::new();
    for shell in ["bash", "fish"] {
        let result = completion_run(&b, &["install", shell]).await;
        assert_eq!(result.status, 0, "{}", result.stderr);
    }
    let script = b.script("bash");
    let held = digest(&printed(&b, "bash").await);
    b.edit_record("bash", |file| {
        file["state"] = json!("pending");
        file["files"] = json!([{ "intended": held, "path": script, "prior": held }]);
        let lines = file["lines"].take();
        file["lines"] = lines
            .as_array()
            .unwrap()
            .iter()
            .map(|line| json!({ "intended": line["line"], "path": line["path"], "prior": line["line"] }))
            .collect();
    });
    let record = b.record_path("bash");
    let staging = record
        .parent()
        .unwrap()
        .join(".completion.bash.json.0123456789abcdef.loom-staging");
    fs::write(&staging, "{\"format\":1").unwrap();
    let before = (tree(&b.config), b.trees());
    let pending = text(&record);
    let folder = b.script("fish").parent().unwrap().to_owned();

    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let result = completion_run(&b, &["uninstall"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(result.status, 1);
    assert_eq!(
        result.stderr,
        format!(
            "Cannot write {} {UNWRITABLE_TAIL}",
            b.script("fish").display()
        )
    );
    assert_eq!((tree(&b.config), b.trees()), before);
    assert_eq!(text(&record), pending);
    assert!(staging.exists());
}
