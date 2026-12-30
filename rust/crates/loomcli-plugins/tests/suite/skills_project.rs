//! Ports the project installs of `skills.test.ts` and `installation-write-errors.test.ts`:
//! the repository root, the global folder guard, preflight, whole-folder replacement, and the
//! `--directory` option. The two cases that need no `.git` above the sandbox run only where no
//! stray `.git` sits above the system's temporary folder, as the reference's process fixture
//! traps `lstat` at its ceiling.

use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};

use crate::skills_support::{
    AGENTS, CLAUDE, Sandbox, Scenario, entry, file, folder_of, git_above, holding, lines, loaded,
    mode_of, notes, project_folder, run, sandbox, tree, written,
};

/// The path from the test process's working directory to `target`, as the reference's
/// `relative(process.cwd(), target)` gives it.
fn relative_to_process(target: &Path) -> PathBuf {
    let here = std::env::current_dir().unwrap().canonicalize().unwrap();
    let target = target.canonicalize().unwrap();
    let shared = here
        .components()
        .zip(target.components())
        .take_while(|(left, right)| left == right)
        .count();
    let mut path = PathBuf::new();
    for _ in here.components().skip(shared) {
        path.push("..");
    }
    for component in target.components().skip(shared) {
        path.push(component);
    }
    path
}

fn guard(path: &std::path::Path) -> String {
    format!(
        "notes skills install --project would write to {}, the folder notes skills install keeps for your home folder. Run it inside a repository, name one with --directory, or leave out --project.",
        path.display()
    )
}

fn written_tree() -> std::collections::BTreeMap<String, String> {
    holding(&written())
}

fn project_with_copies(targets: &[&str]) -> Sandbox {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    for target in targets {
        let folder = project_folder(&box_.repo, target);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("SKILL.md"), "Old copy\n").unwrap();
    }
    box_
}

async fn assert_unwritable(
    box_: &Sandbox,
    scenario: &Scenario,
    locked: &Path,
    mode: u32,
    named: &Path,
) {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let before = tree(&box_.repo);
    // Restore the original directory even if a failed install renamed it.
    let directory = fs::File::open(locked).unwrap();
    let permissions = directory.metadata().unwrap().permissions();
    directory
        .set_permissions(fs::Permissions::from_mode(mode))
        .unwrap();
    let result = run(box_, &["skills", "install", "--project"], scenario).await;
    directory.set_permissions(permissions).unwrap();
    assert_eq!(result.status, 1);
    assert_eq!(result.stdout, "");
    assert_eq!(
        result.stderr,
        format!(
            "Cannot write {} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n",
            named.display()
        )
    );
    assert_eq!(tree(&box_.repo), before);
}

#[tokio::test]
async fn names_the_agents_skill_its_parent_cannot_take_and_replaces_no_copy() {
    let box_ = project_with_copies(&[CLAUDE]);
    let agents = project_folder(&box_.repo, AGENTS);
    fs::create_dir_all(agents.parent().unwrap()).unwrap();
    assert_unwritable(
        &box_,
        &Scenario::default(),
        agents.parent().unwrap(),
        0o555,
        &agents,
    )
    .await;
}

#[tokio::test]
async fn names_the_outermost_missing_folder_and_creates_no_parents() {
    let box_ = project_with_copies(&[]);
    let agents = box_.repo.join(".agents");
    fs::create_dir(&agents).unwrap();
    assert_unwritable(
        &box_,
        &Scenario::default(),
        &agents,
        0o555,
        &agents.join("skills"),
    )
    .await;
}

#[tokio::test]
async fn names_a_copy_it_cannot_empty_before_creating_the_other_target() {
    let box_ = project_with_copies(&[AGENTS]);
    let agents = project_folder(&box_.repo, AGENTS);
    assert_unwritable(&box_, &Scenario::default(), &agents, 0o555, &agents).await;
}

#[tokio::test]
async fn names_an_unsearchable_subfolder_of_the_last_skill_and_replaces_no_copy() {
    let box_ = project_with_copies(&[CLAUDE, AGENTS]);
    let scenario = Scenario::default().skills(vec![
        notes(),
        entry("publish", vec![file("SKILL.md", "New\n")]),
    ]);
    let locked = box_.repo.join(".agents/skills/publish/references");
    fs::create_dir_all(&locked).unwrap();
    fs::write(locked.join("guide.md"), "Old guide\n").unwrap();
    assert_unwritable(&box_, &scenario, &locked, 0o644, &locked).await;
}

#[tokio::test]
async fn names_a_locked_subfolder_in_a_leftover_and_keeps_the_leftover_and_every_copy() {
    for suffix in ["loom-retired", "loom-staging"] {
        let box_ = project_with_copies(&[CLAUDE]);
        let locked = box_.repo.join(format!(
            ".agents/skills/.notes.0123456789abcdef.{suffix}/sub"
        ));
        fs::create_dir_all(&locked).unwrap();
        fs::write(locked.join("left.md"), "Left by a stopped run\n").unwrap();
        assert_unwritable(&box_, &Scenario::default(), &locked, 0o555, &locked).await;
    }
}

#[tokio::test]
async fn a_file_or_dangling_link_in_place_of_the_agents_skills_folder_blocks_both_targets() {
    for dangling in [false, true] {
        let box_ = project_with_copies(&[CLAUDE]);
        let skills = box_.repo.join(".agents/skills");
        fs::create_dir(box_.repo.join(".agents")).unwrap();
        let expected = if dangling {
            symlink(box_.elsewhere.join("gone"), &skills).unwrap();
            format!(
                "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.\n",
                skills.join("notes").display()
            )
        } else {
            fs::write(&skills, "In the way\n").unwrap();
            format!(
                "Cannot reach {} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.\n",
                skills.display()
            )
        };
        let before = tree(&box_.repo);
        let result = run(
            &box_,
            &["skills", "install", "--project"],
            &Scenario::default(),
        )
        .await;
        assert_eq!(result.status, 1);
        assert_eq!(result.stdout, "");
        assert_eq!(result.stderr, expected);
        assert_eq!(tree(&box_.repo), before);
    }
}

#[tokio::test]
async fn writes_to_the_root_that_holds_a_git_directory_from_a_subdirectory() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    let start = box_.repo.join("packages").join("app");
    fs::create_dir_all(&start).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project"],
        &Scenario::default().cwd(&start),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [
            format!(
                "Installed notes for claude in {}.",
                project_folder(&box_.repo, CLAUDE).display()
            ),
            format!(
                "Installed notes for agents in {}.",
                project_folder(&box_.repo, AGENTS).display()
            ),
        ]
    );
    assert_eq!(tree(&project_folder(&box_.repo, CLAUDE)), written_tree());
    assert_eq!(
        mode_of(&project_folder(&box_.repo, AGENTS).join("scripts/run.sh")),
        0o755
    );
    assert!(!box_.state.join("notes").exists());
}

#[tokio::test]
async fn treats_a_git_file_as_the_root_marker() {
    let box_ = sandbox();
    fs::write(box_.repo.join(".git"), "gitdir: elsewhere\n").unwrap();
    let start = box_.repo.join("sub");
    fs::create_dir(&start).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project", "--agent", "agents"],
        &Scenario::default().cwd(&start),
    )
    .await;
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "Installed notes for agents in {}.",
            project_folder(&box_.repo, AGENTS).display()
        )]
    );
}

#[tokio::test]
async fn writes_to_the_start_when_no_git_is_above_it() {
    let box_ = sandbox();
    if git_above(&box_) {
        eprintln!("skipped: a .git entry sits above the temporary folder");
        return;
    }
    let start = box_.repo.join("sub");
    fs::create_dir(&start).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project", "--agent", "claude"],
        &Scenario::default().cwd(&start),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(tree(&project_folder(&start, CLAUDE)), written_tree());
}

#[tokio::test]
async fn starts_the_walk_at_the_directory_c_names() {
    let box_ = sandbox();
    let other = box_.root.join("other");
    fs::create_dir_all(other.join(".git")).unwrap();
    fs::create_dir(other.join("deep")).unwrap();
    let deep = other.join("deep").to_string_lossy().into_owned();
    let result = run(
        &box_,
        &[
            "skills",
            "install",
            "--project",
            "-C",
            &deep,
            "--agent",
            "claude",
        ],
        &Scenario::default(),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(tree(&project_folder(&other, CLAUDE)), written_tree());
    let relative = run(
        &box_,
        &[
            "skills",
            "install",
            "--project",
            "--directory",
            "../other",
            "--agent",
            "claude",
        ],
        &Scenario::default(),
    )
    .await;
    assert_eq!(relative.status, 0);
    assert_eq!(
        lines(&relative.stderr),
        [format!(
            "Installed notes for claude in {}, replacing the copy that was there.",
            project_folder(&other, CLAUDE).display()
        )]
    );
}

#[tokio::test]
async fn resolves_a_relative_mock_cwd_against_the_process_directory_before_the_directory_option() {
    let box_ = sandbox();
    let other = box_.root.join("other");
    fs::create_dir_all(other.join(".git")).unwrap();
    fs::create_dir(other.join("deep")).unwrap();
    let cwd = relative_to_process(&box_.repo);
    assert!(cwd.is_relative());
    let result = run(
        &box_,
        &[
            "skills",
            "install",
            "--project",
            "--directory",
            "../other/deep",
            "--agent",
            "claude",
        ],
        &Scenario::default().cwd(cwd),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "Installed notes for claude in {}.",
            project_folder(&other, CLAUDE).display()
        )]
    );
    assert_eq!(tree(&project_folder(&other, CLAUDE)), written_tree());
}

#[tokio::test]
async fn exits_2_for_a_c_directory_that_is_missing_or_is_a_file() {
    let box_ = sandbox();
    let missing = box_.root.join("missing");
    let result = run(
        &box_,
        &[
            "skills",
            "install",
            "--project",
            "-C",
            &missing.to_string_lossy(),
        ],
        &Scenario::default(),
    )
    .await;
    assert_eq!(result.status, 2);
    assert_eq!(
        lines(&result.stderr)[0],
        format!(
            "notes: Option \"--directory\" names {}, which is not a directory. Name a directory that exists.",
            missing.display()
        )
    );
    assert!(loaded(&box_).is_empty());
    let plain = box_.root.join("file");
    fs::write(&plain, "x").unwrap();
    let result = run(
        &box_,
        &[
            "skills",
            "install",
            "--project",
            "-C",
            &plain.to_string_lossy(),
        ],
        &Scenario::default(),
    )
    .await;
    assert_eq!(result.status, 2);
}

#[tokio::test]
async fn exits_2_for_c_without_project() {
    let box_ = sandbox();
    let result = run(
        &box_,
        &["skills", "install", "-C", &box_.repo.to_string_lossy()],
        &Scenario::default(),
    )
    .await;
    assert_eq!(result.status, 2);
    assert_eq!(
        lines(&result.stderr)[0],
        "notes: Option \"--directory\" needs --project. Add --project, or leave out --directory."
    );
    assert!(loaded(&box_).is_empty());
}

#[tokio::test]
async fn refuses_from_a_home_folder_that_holds_git_and_writes_nothing() {
    let box_ = sandbox();
    fs::create_dir(box_.home.join(".git")).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project"],
        &Scenario::default().cwd(&box_.home),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [guard(&folder_of(&box_, CLAUDE, "notes"))]
    );
    assert!(!box_.home.join(".claude").exists());
    assert!(loaded(&box_).is_empty());
}

#[tokio::test]
async fn refuses_from_a_home_folder_with_no_git_above_it() {
    let box_ = sandbox();
    if git_above(&box_) {
        eprintln!("skipped: a .git entry sits above the temporary folder");
        return;
    }
    let result = run(
        &box_,
        &["skills", "install", "--project", "--agent", "agents"],
        &Scenario::default().cwd(&box_.home),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [guard(&folder_of(&box_, AGENTS, "notes"))]
    );
}

#[tokio::test]
async fn refuses_a_repository_whose_claude_links_to_the_home_folders_claude() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    run(&box_, &["skills", "install"], &Scenario::default()).await;
    let before = tree(&box_.home.join(".claude"));
    symlink(box_.home.join(".claude"), box_.repo.join(".claude")).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project"],
        &Scenario::default(),
    )
    .await;
    assert_eq!(result.status, 1);
    assert_eq!(
        lines(&result.stderr),
        [guard(&folder_of(&box_, CLAUDE, "notes"))]
    );
    assert_eq!(tree(&box_.home.join(".claude")), before);
}

#[tokio::test]
async fn refuses_a_repository_reached_through_a_linked_root() {
    let box_ = sandbox();
    fs::create_dir(box_.home.join(".git")).unwrap();
    let alias = box_.root.join("alias");
    symlink(&box_.home, &alias).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project", "--agent", "claude"],
        &Scenario::default().cwd(&alias),
    )
    .await;
    assert_eq!(result.status, 1);
    assert!(!box_.home.join(".claude").exists());
}

#[tokio::test]
async fn removes_a_link_inside_the_folder_as_a_link_and_leaves_the_directory_it_pointed_at() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    let argv = ["skills", "install", "--project", "--agent", "claude"];
    run(&box_, &argv, &Scenario::default()).await;
    fs::write(box_.elsewhere.join("keep.md"), "keep").unwrap();
    let before = tree(&box_.elsewhere);
    symlink(
        &box_.elsewhere,
        project_folder(&box_.repo, CLAUDE).join("link"),
    )
    .unwrap();
    let result = run(&box_, &argv, &Scenario::default()).await;
    assert_eq!(result.status, 0);
    assert_eq!(tree(&box_.elsewhere), before);
    assert_eq!(tree(&project_folder(&box_.repo, CLAUDE)), written_tree());
}

#[tokio::test]
async fn removes_a_dropped_file_and_an_added_one_and_prints_the_replacing_line() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    let argv = ["skills", "install", "--project", "--agent", "claude"];
    run(&box_, &argv, &Scenario::default()).await;
    fs::write(project_folder(&box_.repo, CLAUDE).join("mine.md"), "mine").unwrap();
    let next = Scenario::default().skills(vec![entry("notes", vec![file("SKILL.md", "v2\n")])]);
    let result = run(&box_, &argv, &next).await;
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "Installed notes for claude in {}, replacing the copy that was there.",
            project_folder(&box_.repo, CLAUDE).display()
        )]
    );
    assert_eq!(
        tree(&project_folder(&box_.repo, CLAUDE)),
        holding(&[("SKILL.md", "file 644 v2\n")])
    );
    let names: Vec<_> = fs::read_dir(box_.repo.join(".claude").join("skills"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(names, ["notes"]);
}

#[tokio::test]
async fn replaces_a_symbolic_link_at_the_folder_without_touching_its_target() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    fs::write(box_.elsewhere.join("keep.md"), "keep").unwrap();
    let before = tree(&box_.elsewhere);
    fs::create_dir_all(box_.repo.join(".claude").join("skills")).unwrap();
    symlink(&box_.elsewhere, project_folder(&box_.repo, CLAUDE)).unwrap();
    let result = run(
        &box_,
        &["skills", "install", "--project", "--agent", "claude"],
        &Scenario::default(),
    )
    .await;
    assert_eq!(
        lines(&result.stderr),
        [format!(
            "Installed notes for claude in {}, replacing the copy that was there.",
            project_folder(&box_.repo, CLAUDE).display()
        )]
    );
    assert_eq!(tree(&box_.elsewhere), before);
    assert_eq!(tree(&project_folder(&box_.repo, CLAUDE)), written_tree());
}

#[tokio::test]
async fn writes_nothing_to_the_installation_record() {
    let box_ = sandbox();
    fs::create_dir(box_.repo.join(".git")).unwrap();
    run(
        &box_,
        &["skills", "install", "--project"],
        &Scenario::default(),
    )
    .await;
    assert!(!box_.state.join("notes").exists());
}

// The installation record is UTF-8 text, so it cannot list a folder under such a home.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_global_install_under_a_home_that_is_not_utf8_fails_before_it_changes_anything() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;

    use loomcli_core::RunOptions;
    use loomcli_testing::{MockFields, mock_process};

    let box_ = sandbox();
    let home = box_.root.join(OsStr::from_bytes(b"home\xff"));
    fs::create_dir(&home).unwrap();
    let app = crate::skills_support::application(&box_, &Scenario::default());
    let process = mock_process(
        MockFields::new()
            .home(&home)
            .env("XDG_STATE_HOME", box_.state.to_str().unwrap())
            .argv(["skills", "install"]),
    );
    let code = app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(code.get(), 1);
    assert_eq!(
        process.stderr_text(),
        "The installation record holds UTF-8 paths, and the path of a file it would list is not UTF-8. Use a folder whose path is UTF-8, then run the command again.\n"
    );
    assert_eq!(fs::read_dir(&home).unwrap().count(), 0);
    // The command took its turn, which leaves only the record's empty folder.
    let record = box_.state.join("notes/installation");
    assert_eq!(fs::read_dir(record).unwrap().count(), 0);
}

// Linux lets the fixture create a non-Unicode directory beside the literal U+FFFD spelling.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn directory_and_short_c_select_the_native_repository_for_install_and_status() {
    use std::ffi::OsStr;
    use std::os::unix::ffi::OsStrExt;

    use loomcli_core::RunOptions;
    use loomcli_testing::{MockFields, mock_process};

    let box_ = sandbox();
    let name = OsStr::from_bytes(b"repo\xff");
    let target = box_.root.join(name);
    let sibling = box_.root.join("repo�");
    for root in [&target, &sibling] {
        fs::create_dir_all(root.join(".git")).unwrap();
    }
    let app = crate::skills_support::application(&box_, &Scenario::default());
    for (verb, flag) in [
        ("status", "-C"),
        ("install", "-C"),
        ("status", "--directory"),
    ] {
        let process = mock_process(MockFields::new().home(&box_.home).cwd(&box_.root).argv([
            OsStr::new("skills"),
            OsStr::new(verb),
            OsStr::new("--project"),
            OsStr::new("--agent"),
            OsStr::new(CLAUDE),
            OsStr::new(flag),
            name,
        ]));
        let code = app.run(RunOptions::new().process(process.clone())).await;
        assert_eq!(code.get(), 0, "{}", process.stderr_text());
        if verb == "status" && flag == "-C" {
            let output = process.stdout_text();
            assert!(output.contains("notes for claude: missing"));
            assert!(output.contains(r"repo\xFF/"), "{output}");
            assert!(output.contains(r"repo\377'"), "{output}");
            assert!(!target.join(".claude").exists());
        } else {
            if verb == "status" {
                assert!(process.stdout_text().contains("notes for claude: current"));
            }
            assert_eq!(tree(&project_folder(&target, CLAUDE)), written_tree());
        }
        assert!(!sibling.join(".claude").exists());
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn claude_config_dir_names_the_global_skills_folder_by_its_bytes() {
    use loomcli_core::RunOptions;
    use loomcli_testing::{MockFields, mock_process};

    use crate::native_pair::{PATH_NOT_UTF8, pair};

    let box_ = sandbox();
    let (selected, spelled) = pair(&box_.root, "claude");
    let app = crate::skills_support::application(&box_, &Scenario::default());
    let ran = async |verb: &str, config: &std::path::Path| {
        let process = mock_process(
            MockFields::new()
                .home(&box_.home)
                .cwd(&box_.repo)
                .env("XDG_STATE_HOME", box_.state.to_str().unwrap())
                .env_os("CLAUDE_CONFIG_DIR", config)
                .argv(["skills", verb, "--agent", CLAUDE]),
        );
        let code = app.run(RunOptions::new().process(process.clone())).await;
        (code.get(), process.stdout_text(), process.stderr_text())
    };
    let installed = ran("install", &spelled).await;
    assert_eq!(installed.0, 0, "{}", installed.2);
    let kept = tree(&spelled);

    let status = ran("status", &selected).await;
    assert!(
        status.1.contains("notes for claude: missing"),
        "{}",
        status.1
    );
    let refused = ran("install", &selected).await;
    assert_eq!((refused.0, refused.2.as_str()), (1, PATH_NOT_UTF8));
    assert_eq!(fs::read_dir(&selected).unwrap().count(), 0);
    assert_eq!(tree(&spelled), kept);
}
