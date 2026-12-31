//! The skills plugin's options under other names, over `docs/plugins/README.md`: each suggested
//! command and each failure names them as installed, and each suggested command runs.

use loomcli_core::{Application, Command, Context, WithOptions};
use loomcli_plugins::skills::skills;

use crate::skills_support::{App, Sandbox, Scenario, notes, run_application, sandbox, skill_of};

fn renamed(sandbox: &Sandbox) -> App {
    let settings = skills(vec![skill_of(&notes(), &sandbox.loaded)]);
    Application::new("notes")
        .description("Keep notes in sync.")
        .plugins((settings.plugin().with_options(|edits| {
            edits.named("agent").rename("to");
            edits.named("force").rename("overwrite");
            edits.named("project").rename("here");
            edits.named("directory").rename("root").short('r');
        }),))
        .command(
            Command::new("ping").action(|ctx: Context| async move { ctx.out.print("pong").await }),
        )
}

/// A sandbox whose repository holds `.git`, so a project install stays inside it.
fn repository() -> Sandbox {
    let box_ = sandbox();
    std::fs::create_dir(box_.repo.join(".git")).unwrap();
    box_
}

async fn run(sandbox: &Sandbox, argv: &[&str]) -> crate::skills_support::Ran {
    run_application(&renamed(sandbox), sandbox, argv, &Scenario::default()).await
}

/// The words of the first `notes skills ...` command a text suggests, up to ` to `.
fn suggested(text: &str, verb: &str) -> Vec<String> {
    let start = text.find(&format!("notes skills {verb}")).unwrap();
    let command = text[start..].split(" to ").next().unwrap();
    command.split(' ').skip(1).map(str::to_owned).collect()
}

async fn assert_runs(sandbox: &Sandbox, words: &[String]) {
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let ran = run(sandbox, &words).await;
    assert_eq!(ran.status, 0, "{words:?}: {}", ran.stderr);
}

#[tokio::test]
async fn a_status_note_names_installs_options_and_runs() {
    for (argv, expected) in [
        (
            &["skills", "status", "--to", "claude"][..],
            "Run notes skills install notes --to claude to install it.",
        ),
        (
            &["skills", "status", "--here", "--to", "claude"][..],
            "Run notes skills install notes --here --to claude to install it.",
        ),
    ] {
        let box_ = repository();
        let ran = run(&box_, argv).await;
        let shown = format!("{}{}", ran.stdout, ran.stderr);
        assert!(shown.contains(expected), "{shown}");
        assert_runs(&box_, &suggested(expected, "install")).await;
    }
}

#[tokio::test]
async fn a_project_note_for_a_named_directory_names_the_installed_directory_option() {
    let box_ = repository();
    let repo = box_.repo.to_str().unwrap();
    let ran = run(&box_, &["skills", "status", "--here", "-r", repo]).await;
    let shown = format!("{}{}", ran.stdout, ran.stderr);
    assert!(
        shown.contains("skills install notes --here --to claude --root "),
        "{shown}"
    );
}

#[tokio::test]
async fn the_step_for_a_folder_both_agents_use_names_the_installed_option_and_runs() {
    let box_ = repository();
    let shared = box_.home.join(".agents/skills");
    std::fs::create_dir_all(&shared).unwrap();
    std::fs::create_dir_all(box_.home.join(".claude")).unwrap();
    std::os::unix::fs::symlink(&shared, box_.home.join(".claude/skills")).unwrap();
    let install = ["skills", "install", "notes", "--to"];
    run(&box_, &[&install[..], &["claude"]].concat()).await;
    run(&box_, &[&install[..], &["agents", "--overwrite"]].concat()).await;
    let kept = run(&box_, &["skills", "uninstall", "--to", "claude"]).await;
    assert!(
        kept.stderr
            .contains("Run notes skills uninstall notes --to agents to remove it."),
        "{}",
        kept.stderr
    );
    assert_runs(
        &box_,
        &["skills", "uninstall", "notes", "--to", "agents"].map(str::to_owned),
    )
    .await;
    assert!(!shared.join("notes").exists());
}

#[tokio::test]
async fn the_directory_refusals_name_the_installed_options() {
    let box_ = repository();
    let missing = run(&box_, &["skills", "install", "--root", "."]).await;
    assert_eq!(missing.status, 2);
    assert!(
        missing
            .stderr
            .starts_with("notes: Option \"--root\" needs --here. Add --here, or leave out --root."),
        "{}",
        missing.stderr
    );
    let absent = run(&box_, &["skills", "status", "--here", "--root", "nowhere"]).await;
    assert!(
        absent.stderr.contains("Option \"--root\""),
        "{}",
        absent.stderr
    );
}

#[tokio::test]
async fn a_folder_in_the_way_suggests_the_installed_force_option_which_replaces_it() {
    let box_ = repository();
    let folder = crate::skills_support::folder_of(&box_, "claude", "notes");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("SKILL.md"), "Someone's own.\n").unwrap();
    let ran = run(&box_, &["skills", "install"]).await;
    let expected = "notes skills install notes --to claude --overwrite";
    assert!(ran.stderr.contains(expected), "{}", ran.stderr);
    assert_runs(&box_, &suggested(expected, "install")).await;
}

#[cfg(feature = "format")]
#[tokio::test]
async fn a_generated_command_reference_lists_the_installed_spelling_and_no_unadvertised_alias() {
    let box_ = repository();
    let settings = skills(vec![skill_of(&notes(), &box_.loaded)])
        .select_commands("notes".to_owned(), [["ping"]]);
    let formatter = loomcli_plugins::format::format().with_options(|edits| {
        edits.named("format").rename("output").aliases(["encoding"]);
    });
    let app =
        Application::new("notes")
            .description("Keep notes in sync.")
            .plugins((settings.plugin(), formatter))
            .command(
                Command::new("ping")
                    .description("Answer.")
                    .result(loomcli_core::ResultViews::new().view(
                        "text",
                        loomcli_core::View::new(|value: &String, _| value.clone()),
                    ))
                    .action(
                        |ctx: Context<
                            loomcli_core::NoInputs,
                            loomcli_core::ValueResult<String>,
                        >| async move {
                            ctx.out.results("pong".to_owned()).await
                        },
                    ),
            );
    let ran = run_application(
        &app,
        &box_,
        &["skills", "install", "--project"],
        &Scenario::default(),
    )
    .await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    let references: String = crate::skills_support::tree(&box_.repo)
        .into_iter()
        .filter(|(path, _)| path.contains("references"))
        .map(|(_, content)| content)
        .collect();
    assert!(references.contains("--output"), "{references}");
    assert!(!references.contains("--format"), "{references}");
    assert!(!references.contains("--encoding"), "{references}");
}

#[tokio::test]
async fn skills_without_cli_input_omit_steps_the_operator_cannot_take() {
    let box_ = repository();
    let settings = skills(vec![skill_of(&notes(), &box_.loaded)]);
    let app = Application::new("notes")
        .plugins((settings.plugin().with_options(|edits| {
            edits.named("agent").cli(false);
            edits.named("force").cli(false);
            edits.named("project").cli(false);
        }),))
        .command(Command::new("ping").action(|_: Context| async { Ok(()) }));
    let scenario = Scenario::default();
    let status = run_application(&app, &box_, &["skills", "status"], &scenario).await;
    assert_eq!(status.status, 0, "{}", status.stderr);
    assert!(status.stdout.contains("missing"), "{}", status.stdout);
    assert!(
        !status.stdout.contains("Run notes skills install"),
        "{}",
        status.stdout
    );
    let refused = run_application(
        &app,
        &box_,
        &["skills", "install", "--directory", "."],
        &scenario,
    )
    .await;
    assert_eq!(refused.status, 2);
    assert!(
        refused.stderr.starts_with(
            "notes: Option \"--directory\" needs a project install. Leave out --directory."
        ),
        "{}",
        refused.stderr
    );
    let folder = crate::skills_support::folder_of(&box_, "claude", "notes");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("SKILL.md"), "Someone's own.\n").unwrap();
    let blocked = run_application(&app, &box_, &["skills", "install"], &scenario).await;
    assert_eq!(blocked.status, 1);
    assert!(
        blocked
            .stderr
            .ends_with("Copy any file you want to keep out of them, then remove them.\n"),
        "{}",
        blocked.stderr
    );
}
