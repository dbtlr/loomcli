//! The `v0.20.0` reference fixture through the renderer, the whole-folder reader, and installs.

#![cfg(all(unix, feature = "skills", feature = "help", feature = "format"))]
#![allow(clippy::unwrap_used)]

mod skills_support;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use loomcli_core::{
    AnyPlugin, Application, Arg, Build, Command, Context, DeclarationError, Error, LogLevel,
    NoInputs, Opt, Passthrough, Plugin, Polarity, RowViews, RowsResult, Stdin, View,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{HELP_COMMAND, HelpCommandFacts};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::extension::{
    CommandExample, DeclaredFailure, MANIFEST_COMMAND, ManifestCommandFacts,
};
use loomcli_plugins::skills::extension::{SKILL_COMMAND, SkillCommandFacts};
use loomcli_plugins::skills::{
    Skill, SkillFile, Skills, command_references, skill_folders, skills,
};
use serde_json::json;
use skills_support::{
    App, CLAUDE, Sandbox, Scenario, folder_of, holding, pinned, project_folder, run_application,
    sandbox, tree,
};

const GUIDANCE: &str =
    "Read each row with `--format json`, and pass its `id` to the Command that changes a note.";

const GOLDEN: [(&str, &str); 4] = [
    (
        "index.md",
        include_str!("fixtures/skill_references/index.md"),
    ),
    (
        "notes-note.md",
        include_str!("fixtures/skill_references/notes-note.md"),
    ),
    (
        "notes-note-add.md",
        include_str!("fixtures/skill_references/notes-note-add.md"),
    ),
    (
        "notes-note-list.md",
        include_str!("fixtures/skill_references/notes-note-list.md"),
    ),
];

async fn noop(_: Context) -> Result<(), Error> {
    Ok(())
}

fn application(settings: Skills, extra: impl IntoIterator<Item = AnyPlugin>) -> App {
    let list = Command::new("list")
        .description("List the notes, newest first.")
        .extend([
            SKILL_COMMAND.value(SkillCommandFacts::new(GUIDANCE)),
            MANIFEST_COMMAND.value(
                ManifestCommandFacts::new()
                    .details("Each row holds `id`, `tag`, and `text`.")
                    .examples([CommandExample::new("note list --tag home --limit 5")
                        .note("The five newest notes tagged home.")])
                    .failures([DeclaredFailure::new(
                        "store-locked",
                        75,
                        "Another run holds the note file.",
                    )]),
            ),
        ])
        .visible_alias("ls")
        .option(
            "tag",
            Opt::string()
                .description("Show only notes with this tag.")
                .env(["NOTES_TAG"]),
        )
        .option(
            "untagged",
            Opt::boolean().description("Show only notes with no tag."),
        )
        .option(
            "limit",
            Opt::string()
                .default("20")
                .description("Show at most this many notes."),
        )
        .exclusive(&["tag", "untagged"])
        .rows(RowViews::new().view("table", View::new(|_: &[String], _| String::new())))
        .action(|_: Context<NoInputs, RowsResult<String>>| async { Ok(()) });
    let add = Command::new("add")
        .description("Add a note.")
        .stdin(Stdin::new().description("The note text.").required())
        .action(noop);
    let plugins = [help().into(), format().into(), settings.into()];
    Application::new("notes")
        .description("Keep short notes in one file.")
        .version("1.4.0")
        .plugins(plugins.into_iter().chain(extra).collect::<Vec<_>>())
        .command(
            Command::new("note")
                .description("Write and list notes.")
                .command(add)
                .command(list),
        )
}

#[test]
fn the_selected_subtree_is_the_documented_worked_example() {
    let graph = application(skills(Vec::new()), []).inspect().unwrap();
    let files = command_references(&graph, [["note"]], true).unwrap();
    assert_eq!(
        files
            .iter()
            .map(|file| (file.name.as_str(), file.content.as_str()))
            .collect::<Vec<_>>(),
        GOLDEN,
    );

    let page = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../docs/plugins/skills.md"
    ));
    for (name, body) in GOLDEN
        .into_iter()
        .filter(|(name, _)| *name != "notes-note.md")
    {
        let fence = if name == "index.md" { "```" } else { "````" };
        assert!(
            page.contains(&format!("{fence}markdown\n{body}{fence}\n")),
            "{name}"
        );
    }
}

#[test]
fn overlapping_paths_keep_graph_order_and_the_guidance_can_be_left_out() {
    let graph = application(skills(Vec::new()), []).inspect().unwrap();
    let files = command_references(
        &graph,
        [vec!["note", "list"], vec!["note"], vec!["note", "list"]],
        false,
    )
    .unwrap();
    assert_eq!(
        files
            .iter()
            .map(|file| file.name.as_str())
            .collect::<Vec<_>>(),
        GOLDEN.map(|(name, _)| name),
    );
    assert_eq!(
        files[3].content,
        GOLDEN[3]
            .1
            .replace(&format!("## Guidance\n\n{GUIDANCE}\n\n"), "")
    );
}

#[test]
fn escaped_reference_text_preserves_authored_markdown_and_canonical_option_labels() {
    let get = Command::new("get")
        .deprecated("Use\nread instead.")
        .description("1. Read <path> & see &amp; or [x] *now*_ok a_b _c NOTES_TAG `t`")
        .extend([
            SKILL_COMMAND.value(SkillCommandFacts::new(
                "\r\n\n  \n    indented code\r\nline two  \n\n",
            )),
            HELP_COMMAND.value(HelpCommandFacts::new().details("# First\n")),
            MANIFEST_COMMAND.value(
                ManifestCommandFacts::new()
                    .details("\n\nSecond.")
                    .examples([
                        CommandExample::new("get `x`"),
                        CommandExample::new("get a").note("- one"),
                    ]),
            ),
        ])
        .visible_alias("read")
        .visible_alias("fetch")
        .argument(
            "path",
            Arg::string().default("a.json").description("# The file."),
        )
        .passthrough(Passthrough::new().description("Arguments for the reader."))
        .option(
            "file",
            Opt::string()
                .description("The file.")
                .short('f')
                .visible_aliases(["input"]),
        )
        .option(
            "metric",
            Opt::string()
                .description("The metric.")
                .short('m')
                .short_only(),
        )
        .option("verbose", Opt::count().short('v'))
        .option(
            "backup",
            Opt::string()
                .description("Back up.")
                .implied("simple")
                .short('b'),
        )
        .option(
            "color",
            Opt::boolean()
                .description("> Color it.")
                .polarity(Polarity::Both),
        )
        .option("secret", Opt::boolean().hidden())
        .action(noop);
    let graph = Application::new("index-tools")
        .description("+ Tools.")
        .version("1.10")
        .plugins((help(),))
        .global_option("trace", Opt::boolean().description("Trace & log."))
        .global_option("quiet-hidden", Opt::boolean().hidden())
        .command(get)
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files
            .iter()
            .map(|file| file.name.as_str())
            .collect::<Vec<_>>(),
        ["index.md", "index-tools-get.md"]
    );
    assert_eq!(
        files[0].content,
        concat!(
            "---\napplication: \"index-tools\"\nversion: \"1.10\"\n---\n\n# index-tools commands\n\n",
            r"- [index-tools get](index-tools-get.md): 1. Read \<path> & see \&amp; or \[x] \*now\*\_ok a_b \_c NOTES_TAG \`t\` (aliases: read, fetch; deprecated)",
            "\n\n## Global options\n\n- `--trace`: Trace & log.\n- `--help`: Show this help.\n",
        )
    );
    assert_eq!(
        files[1].content,
        concat!(
            "# index-tools get\n\nAliases: read, fetch\n\nDeprecated: Use read instead.\n\n",
            r"1\. Read \<path> & see \&amp; or \[x] \*now\*\_ok a_b \_c NOTES_TAG \`t\`",
            "\n\n## Usage\n\n```text\nindex-tools get [path] [options] [-- <args>...]\n```\n\n",
            "## Arguments\n\n- `path`: # The file.  (default: a.json)\n- `-- <args>...`: Arguments for the reader.\n\n",
            "## Options\n\n- `--file <file>`: The file.\n- `-m <metric>`: The metric.\n- `--verbose...`\n",
            "- `--backup[=<backup>]`: Back up.  (implied: simple)\n- `--[no-]color`: > Color it.\n\n",
            "## Guidance\n\n    indented code\nline two  \n\n## Details\n\nSecond.\n\n# First\n\n",
            "## Examples\n\n- `` index-tools get `x` ``\n- `index-tools get a`: - one\n",
        )
    );
}

const OWNED: [&str; 3] = [
    "references/commands/index.md",
    "references/commands/notes-old.md",
    "references/commands/notes.md",
];

const AUTHORED: [(&str, &str); 12] = [
    ("SKILL.md", "# Notes\n"),
    ("references/commands/deep/notes-x.md", "Below the folder.\n"),
    (OWNED[0], "An old index.\n"),
    (
        "references/commands/notes-deep/a.md",
        "In a folder named like a reference.\n",
    ),
    (OWNED[1], "A Command since removed.\n"),
    ("references/commands/notes-x.markdown", "Long extension.\n"),
    (OWNED[2], "An old root.\n"),
    ("references/commands/notes.txt", "Not Markdown.\n"),
    ("references/commands/notesx.md", "Another prefix.\n"),
    (
        "references/commands/overview.md",
        "How the Commands fit together.\n",
    ),
    ("references/commands/sub/index.md", "Nested index.\n"),
    (
        "references/workflow.md",
        "Take a note, then list the notes.\n",
    ),
];

fn write_notes(sandbox: &Sandbox) -> PathBuf {
    let folder = sandbox.root.join("skills");
    put_files(&folder.join("notes"), &AUTHORED);
    folder
}

fn put_files(folder: &Path, files: &[(&str, &str)]) {
    use std::os::unix::fs::PermissionsExt;

    for (path, body) in files {
        let path = folder.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, body).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o644)).unwrap();
    }
}

fn settings(folder: &Path) -> Skills {
    skills(Vec::new())
        .folder(folder)
        .select_commands("notes", [["note"]])
}

fn check_installed(folder: &Path) {
    let expected: Vec<_> = AUTHORED
        .into_iter()
        .filter(|(path, _)| !OWNED.contains(path))
        .map(|(path, content)| (path.to_owned(), format!("file 644 {content}")))
        .chain(GOLDEN.into_iter().map(|(name, content)| {
            (
                format!("references/commands/{name}"),
                format!("file 644 {content}"),
            )
        }))
        .collect();
    let expected: Vec<_> = expected
        .iter()
        .map(|(path, body)| (path.as_str(), body.as_str()))
        .collect();
    assert_eq!(tree(folder), holding(&expected));
}

#[tokio::test]
async fn an_install_writes_the_authored_and_generated_files_and_logs_owned_names() {
    let sandbox = sandbox();
    let folder = write_notes(&sandbox);
    let before = tree(&folder);
    let events = Arc::new(Mutex::new(Vec::new()));
    let observer = Plugin::new("fixture/observer").on_log({
        let events = Arc::clone(&events);
        move |event, _| {
            if event.level == LogLevel::Trace
                && event.plugin.as_deref() == Some("@loomcli/plugins/skills")
            {
                events
                    .lock()
                    .unwrap()
                    .push((event.message.clone(), event.fields.clone()));
            }
        }
    });
    let app = application(settings(&folder), [observer.into()]);
    let result = run_application(
        &app,
        &sandbox,
        &["skills", "install", "--agent", CLAUDE],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(result.stdout.is_empty());
    assert_eq!(
        pinned(&sandbox, &result.stderr),
        ["Installed notes for claude in HOME/.claude/skills/notes."]
    );
    check_installed(&folder_of(&sandbox, CLAUDE, "notes"));
    assert_eq!(tree(&folder), before);
    let events = events.lock().unwrap();
    assert_eq!(events.len(), OWNED.len());
    for ((message, fields), path) in events.iter().zip(OWNED) {
        assert_eq!(
            message,
            "Left out {path}, which the skill {skill} supplies, because the plugin owns that name for its command references."
        );
        assert_eq!(json!(fields), json!({"path": path, "skill": "notes"}));
    }
}

#[cfg(feature = "verbose")]
#[tokio::test]
async fn verbose_update_names_the_authored_file_it_left_out() {
    let sandbox = sandbox();
    let folder = sandbox.root.join("skills");
    put_files(&folder.join("notes"), &[AUTHORED[0], AUTHORED[6]]);
    let app = application(
        settings(&folder),
        [loomcli_plugins::verbose::verbose().into()],
    );
    let result = run_application(
        &app,
        &sandbox,
        &["skills", "update", "-vv"],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(result.stdout.is_empty());
    assert!(skills_support::lines(&result.stderr).iter().any(|line| line == "Left out references/commands/notes.md, which the skill notes supplies, because the plugin owns that name for its command references."), "{}", result.stderr);
}

#[tokio::test]
async fn a_project_install_writes_the_same_folder_for_each_target() {
    let sandbox = sandbox();
    let folder = write_notes(&sandbox);
    fs::create_dir(sandbox.repo.join(".git")).unwrap();
    let app = application(settings(&folder), []);
    let result = run_application(
        &app,
        &sandbox,
        &["skills", "install", "--project"],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(result.stdout.is_empty());
    for target in [CLAUDE, "agents"] {
        check_installed(&project_folder(&sandbox.repo, target));
    }
}

#[tokio::test]
async fn a_skill_that_selects_nothing_keeps_all_its_files() {
    let sandbox = sandbox();
    let folder = write_notes(&sandbox);
    let app = application(skills(Vec::new()).folder(&folder), []);
    let result = run_application(
        &app,
        &sandbox,
        &["skills", "install", "--agent", CLAUDE],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    assert!(result.stdout.is_empty());
    assert_eq!(
        tree(&folder_of(&sandbox, CLAUDE, "notes")),
        tree(&folder.join("notes"))
    );
}

#[tokio::test]
async fn update_leaves_the_same_graph_alone_and_installs_changes_to_the_graph() {
    let sandbox = sandbox();
    let folder = write_notes(&sandbox);
    let before = tree(&folder);
    let scenario = Scenario::default().build(Build::Source);
    let app = || {
        application(
            skills(Vec::new())
                .folder(&folder)
                .select_commands("notes", [[] as [&str; 0]]),
            [],
        )
    };
    let first = run_application(&app(), &sandbox, &["skills", "install"], &scenario).await;
    assert_eq!(first.status, 0, "{}", first.stderr);
    let unchanged = run_application(&app(), &sandbox, &["skills", "update"], &scenario).await;
    assert_eq!(unchanged.status, 0, "{}", unchanged.stderr);
    assert_eq!(
        pinned(&sandbox, &unchanged.stderr),
        [
            "HOME/.claude/skills/notes is unchanged.",
            "HOME/.agents/skills/notes is unchanged."
        ]
    );

    let grown = app().command(
        Command::new("tags")
            .description("List the tags.")
            .action(noop),
    );
    let changed = run_application(&grown, &sandbox, &["skills", "update"], &scenario).await;
    assert_eq!(changed.status, 0, "{}", changed.stderr);
    assert_eq!(
        pinned(&sandbox, &changed.stderr),
        [
            "Updated notes for claude in HOME/.claude/skills/notes.",
            "Updated notes for agents in HOME/.agents/skills/notes."
        ]
    );
    let generated = folder_of(&sandbox, CLAUDE, "notes").join("references/commands");
    assert_eq!(
        fs::read_to_string(generated.join("notes-tags.md")).unwrap(),
        "# notes tags\n\nList the tags.\n\n## Usage\n\n```text\nnotes tags [options]\n```\n"
    );
    assert!(
        fs::read_to_string(generated.join("index.md"))
            .unwrap()
            .contains("- [notes tags](notes-tags.md): List the tags.\n")
    );
    assert_eq!(tree(&folder), before);
}

#[tokio::test]
async fn skill_folders_returns_every_file_an_install_writes_without_writing_anything() {
    use std::os::unix::fs::PermissionsExt;

    let sandbox = sandbox();
    let folder = write_notes(&sandbox);
    let script = folder.join("notes/run.sh");
    fs::write(&script, "#!/bin/sh\n").unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
    let app = application(settings(&folder), []);
    let before = tree(&sandbox.root);
    let read = skill_folders(&app.inspect().unwrap())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(tree(&sandbox.root), before);
    assert_eq!(read.len(), 1);
    assert_eq!(read[0].name, "notes");
    assert_eq!(
        read[0]
            .files
            .iter()
            .rev()
            .take(4)
            .rev()
            .map(|file| file.path())
            .collect::<Vec<_>>(),
        [
            "references/commands/index.md",
            "references/commands/notes-note.md",
            "references/commands/notes-note-add.md",
            "references/commands/notes-note-list.md",
        ]
    );

    let result = run_application(
        &app,
        &sandbox,
        &["skills", "install", "--agent", CLAUDE],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 0, "{}", result.stderr);
    let expected: Vec<_> = read[0]
        .files
        .iter()
        .map(|file| {
            (
                file.path(),
                format!(
                    "file {} {}",
                    if file.is_executable() { "755" } else { "644" },
                    String::from_utf8_lossy(file.content())
                ),
            )
        })
        .collect();
    let expected: Vec<_> = expected
        .iter()
        .map(|(path, body)| (*path, body.as_str()))
        .collect();
    assert_eq!(
        tree(&folder_of(&sandbox, CLAUDE, "notes")),
        holding(&expected)
    );
}

#[tokio::test]
async fn skill_folders_reports_loader_errors_and_the_same_folder_fault_as_install() {
    let sandbox = sandbox();
    let failing = Skill::loaded_async("notes", || async {
        Err(std::io::Error::other("The loader failed.").into())
    });
    let app = application(skills(vec![failing]), []);
    let failure = skill_folders(&app.inspect().unwrap()).await.unwrap_err();
    assert_eq!(failure.foreign().unwrap().to_string(), "The loader failed.");

    let path = sandbox.root.join("missing");
    let app = application(skills(Vec::new()).folder(&path), []);
    let failure = skill_folders(&app.inspect().unwrap()).await.unwrap_err();
    let fault = failure.downcast_failure::<DeclarationError>().unwrap();
    assert_eq!(
        fault.rule().unwrap().identity(),
        "@loomcli/plugins/skills/folder"
    );
    assert_eq!(
        fault.sentence(),
        format!(
            "Plugin \"@loomcli/plugins/skills\" setting \"folder\" names {}, which is not a folder.",
            path.display()
        )
    );
    assert_eq!(
        fault.correction(),
        ["Create the folder, or name the folder that holds the skills."]
    );
    let result = run_application(
        &app,
        &sandbox,
        &["skills", "install", "--agent", CLAUDE],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 1);
    assert!(result.stdout.is_empty());
    assert!(
        result.stderr.contains(fault.sentence()),
        "{}",
        result.stderr
    );
}

#[tokio::test]
async fn skill_folders_reads_the_absolute_folder_then_awaits_listed_loaders_in_order() {
    let sandbox = sandbox();
    let folder = sandbox.root.join("skills");
    for name in ["second", "first"] {
        put_files(&folder.join(name), &[("SKILL.md", name)]);
    }
    let calls = Arc::new(Mutex::new(Vec::new()));
    let listed = ["zebra", "aardvark"].map(|name| {
        let calls = Arc::clone(&calls);
        Skill::loaded_async(name, move || {
            let calls = Arc::clone(&calls);
            async move {
                tokio::task::yield_now().await;
                calls.lock().unwrap().push(name);
                Ok(vec![SkillFile::new("SKILL.md", name)])
            }
        })
    });
    let app = application(
        skills(listed.to_vec())
            .folder(&folder)
            .select_commands("first", [["note", "add"]]),
        [],
    );
    let graph = app.inspect().unwrap();
    assert!(calls.lock().unwrap().is_empty());
    let result = skill_folders(&graph).await.unwrap().unwrap();
    assert_eq!(
        result
            .iter()
            .map(|folder| folder.name.as_str())
            .collect::<Vec<_>>(),
        ["first", "second", "zebra", "aardvark"]
    );
    assert_eq!(*calls.lock().unwrap(), ["zebra", "aardvark"]);
    assert_eq!(
        result[0].files[2].path(),
        "references/commands/notes-note-add.md"
    );
    assert_eq!(result[1].files.len(), 1);
}

#[tokio::test]
async fn a_bad_selection_faults_before_an_unrelated_action_runs() {
    let sandbox = sandbox();
    let app = application(
        skills(vec![Skill::new("notes", [])])
            .select_commands("notes", [vec!["note"], vec!["note", "show"]]),
        [],
    );
    let fault = app.inspect().unwrap_err();
    assert_eq!(
        fault.rule().unwrap().identity(),
        "@loomcli/plugins/skills/commands"
    );
    assert_eq!(
        fault.sentence(),
        "Skill \"notes\" selects the path [\"note\", \"show\"], which names no Command."
    );
    assert_eq!(
        fault.correction(),
        [
            "Name each Command on the path from the root down, such as [\"note\", \"add\"], or select [] for the whole application."
        ]
    );
    let result = run_application(
        &app,
        &sandbox,
        &["note", "list"],
        &Scenario::default().build(Build::Source),
    )
    .await;
    assert_eq!(result.status, 1);
    assert!(result.stdout.is_empty());
    for part in [
        fault.rule().unwrap().identity(),
        fault.sentence(),
        &fault.correction()[0],
    ] {
        assert!(result.stderr.contains(part), "{}", result.stderr);
    }
}
