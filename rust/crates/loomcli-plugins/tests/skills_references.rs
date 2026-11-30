//! The command-reference selection diagnostics and the generated Markdown.

#![cfg(feature = "skills")]
#![allow(clippy::unwrap_used)]

use std::sync::Arc;

use loomcli_core::{
    Application, Arg, Command, Context, DeclarationError, Error, Group, Opt, Passthrough, Stdin,
};
use loomcli_plugins::manifest::extension::{
    CommandExample, DeclaredFailure, MANIFEST_COMMAND, ManifestCommandFacts,
};
use loomcli_plugins::skills::extension::{SKILL_COMMAND, SkillCommandFacts};
use loomcli_plugins::skills::{
    Skill, SkillFile, Skills, command_references, skill_folders, skills,
};

fn notes() -> Skill {
    Skill::new("notes", [SkillFile::new("SKILL.md", "# Notes")])
}

fn action() -> Command {
    Command::new("set")
        .description("Set.")
        .action(|_: Context| async { Ok(()) })
}

fn graph_app(
    settings: Skills,
) -> Application<loomcli_core::NoInputs, loomcli_core::NoResult, Group> {
    Application::new("notes")
        .plugins((settings,))
        .command(Command::new("config").command(action()))
        .command(Command::new("config-set").action(|_: Context| async { Ok(()) }))
}

#[test]
fn a_name_collision_corrects_a_selecting_skill_and_a_direct_caller() {
    let install = graph_app(skills(vec![notes()]).select_commands("notes", [[] as [&str; 0]]));
    let failure = install.inspect().unwrap_err();
    assert_eq!(
        failure.sentence(),
        "Skill \"notes\" selects Commands \"config set\" and \"config-set\", which both give the file references/commands/notes-config-set.md.",
    );
    assert_eq!(
        failure.correction(),
        ["Rename one of them, hide one, or select one of them alone."]
    );
    assert_eq!(
        failure.rule().unwrap().identity(),
        "@loomcli/plugins/skills/reference-name-taken"
    );
    let graph = graph_app(skills(vec![])).inspect().unwrap();
    let failure = command_references(&graph, [[] as [&str; 0]], true).unwrap_err();
    let failure = failure.downcast_failure::<DeclarationError>().unwrap();
    assert_eq!(
        failure.sentence(),
        "Commands \"config set\" and \"config-set\" both give the file notes-config-set.md."
    );
    assert_eq!(failure.correction(), ["Rename one of them, or hide one."]);

    let hidden = Application::new("notes")
        .plugins((skills(vec![notes()]).select_commands("notes", [[] as [&str; 0]]),))
        .command(Command::new("config").command(action()))
        .command(
            Command::new("config-set")
                .hidden()
                .action(|_: Context| async { Ok(()) }),
        );
    let graph = hidden.inspect().unwrap();
    let references = command_references(&graph, [[] as [&str; 0]], true).unwrap();
    assert_eq!(
        references
            .iter()
            .filter(|file| file.name == "notes-config-set.md")
            .count(),
        1
    );
    assert!(
        command_references(&graph, [["config-set"]], true)
            .unwrap()
            .is_empty()
    );
}

#[test]
fn the_root_index_collision_corrects_a_selecting_skill_and_a_direct_caller() {
    let install = Application::new("index")
        .plugins((skills(vec![notes()]).select_commands("notes", [[] as [&str; 0]]),))
        .command(action());
    let failure = install.inspect().unwrap_err();
    assert_eq!(
        failure.sentence(),
        "Skill \"notes\" selects the root of index, whose file references/commands/index.md is the name of the index.",
    );
    assert_eq!(
        failure.correction(),
        ["Select the root's Commands by their own paths, such as [\"get\"], in place of []."]
    );

    let graph = Application::new("index")
        .command(action())
        .inspect()
        .unwrap();
    let failure = command_references(&graph, [[] as [&str; 0]], true).unwrap_err();
    let failure = failure.downcast_failure::<DeclarationError>().unwrap();
    assert_eq!(
        failure.sentence(),
        "The root of index gives the file index.md, which is the name of the index."
    );
    assert_eq!(failure.correction(), ["Rename the application."]);
}

#[test]
fn a_selection_names_only_canonical_commands() {
    let install = Application::new("notes")
        .plugins((skills(vec![notes()]).select_commands("notes", [["config", "show"]]),))
        .command(Command::new("config").command(action()));
    let failure = install.inspect().unwrap_err();
    assert_eq!(
        failure.sentence(),
        "Skill \"notes\" selects the path [\"config\", \"show\"], which names no Command."
    );
    let graph = graph_app(skills(vec![])).inspect().unwrap();
    let error = command_references(&graph, [["config", "show"]], true).unwrap_err();
    let direct = error.downcast_failure::<DeclarationError>().unwrap();
    assert_eq!(
        direct.sentence(),
        "The path [\"config\", \"show\"] names no Command."
    );
    assert_eq!(direct.correction(), failure.correction());
}

#[test]
fn references_share_graph_order_and_can_include_the_commands_guidance() {
    let graph = Application::new("notes")
        .version("1.2.3")
        .plugins((skills(vec![notes()]),))
        .command(
            Command::new("zeta")
                .description("# Zeta [one]")
                .extend([SKILL_COMMAND.value(SkillCommandFacts::new("\r\n**Keep** the id.\r\n"))])
                .action(|_: Context| async { Ok(()) }),
        )
        .command(
            Command::new("alpha")
                .description("Alpha.")
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["alpha"], ["zeta"], ["alpha"]], true).unwrap();
    assert_eq!(
        files
            .iter()
            .map(|file| file.name.as_str())
            .collect::<Vec<_>>(),
        ["index.md", "notes-zeta.md", "notes-alpha.md"]
    );
    assert_eq!(
        files[0].content,
        "---\napplication: \"notes\"\nversion: \"1.2.3\"\n---\n\n# notes commands\n\n- [notes zeta](notes-zeta.md): # Zeta \\[one]\n- [notes alpha](notes-alpha.md): Alpha.\n"
    );
    assert_eq!(
        files[1].content,
        concat!(
            "# notes zeta\n\n\\# Zeta \\[one]\n\n## Usage\n\n",
            "\x60\x60\x60text\nnotes zeta [options]\n\x60\x60\x60\n\n## Guidance\n\n**Keep** the id.\n",
        )
    );
    let without = command_references(&graph, [["zeta"]], false).unwrap();
    assert!(!without[1].content.contains("## Guidance"));
}

#[test]
fn option_rows_in_command_references_keep_the_canonical_spelling() {
    let graph = Application::new("notes")
        .command(
            Command::new("get")
                .option("size", Opt::string().visible_aliases(["minimum"]))
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert!(files[1].content.contains("--size <size>"));
    assert!(
        !files[1].content.contains("--minimum"),
        "{}",
        files[1].content
    );
}

#[test]
fn a_terminal_need_appears_between_aliases_and_deprecation() {
    let graph = Application::new("p8")
        .command(
            Command::new("get")
                .deprecated("Use open.")
                .description("Edit a note.")
                .visible_alias("e")
                .needs_terminal()
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files[0].content,
        concat!(
            "---\napplication: \"p8\"\nversion: \"0.0.0\"\n---\n\n# p8 commands\n\n",
            "- [p8 get](p8-get.md): Edit a note. (alias: e; needs a terminal; deprecated)\n",
        ),
    );
    assert_eq!(
        files[1].content,
        concat!(
            "# p8 get\n\nAlias: e\n\nNeeds a terminal: stdin and stderr, outside CI.\n\n",
            "Deprecated: Use open.\n\nEdit a note.\n\n## Usage\n\n```text\np8 get [options]\n```\n",
        ),
    );
}

#[test]
fn an_unadvertised_alias_stays_out_of_the_index_and_the_reference() {
    let graph = Application::new("p8")
        .command(
            Command::new("get")
                .description("Edit a note.")
                .alias("e")
                .visible_alias("g")
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files[0].content,
        concat!(
            "---\napplication: \"p8\"\nversion: \"0.0.0\"\n---\n\n# p8 commands\n\n",
            "- [p8 get](p8-get.md): Edit a note. (alias: g)\n",
        ),
    );
    assert!(
        files[1]
            .content
            .starts_with("# p8 get\n\nAlias: g\n\nEdit a note.\n"),
        "{}",
        files[1].content
    );
}
#[test]
fn a_passthrough_row_takes_the_place_of_the_child_name_escape() {
    let graph = Application::new("index-tools")
        .command(
            Command::new("get")
                .argument(
                    "path",
                    Arg::string().default("a.json").description("# The file."),
                )
                .passthrough(Passthrough::new().description("Arguments for the reader."))
                .command(Command::new("child").action(|_: Context| async { Ok(()) }))
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files[1].content,
        concat!(
            "# index-tools get\n\n## Usage\n\n```text\n",
            "index-tools get [path] [options] [-- <args>...]\n",
            "index-tools get <command> [options]\n```\n\n## Arguments\n\n",
            "- `path`: # The file.  (default: a.json)\n",
            "- `-- <args>...`: Arguments for the reader.\n",
        ),
    );
}

#[test]
fn optional_stdin_follows_arguments_without_prefixing_usage() {
    let graph = Application::new("p8")
        .command(
            Command::new("get")
                .argument("path", Arg::string())
                .stdin(Stdin::new().description("- The text."))
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files[1].content,
        concat!(
            "# p8 get\n\n## Usage\n\n```text\np8 get [path] [options]\n```\n\n",
            "## Arguments\n\n- `path`\n\n## Input\n\n\\- The text.\n\n",
            "Optional. Reads piped or redirected stdin. Terminal input is not accepted.\n\n",
            "Example: \\<producer> | p8 get\n",
        ),
    );
}

#[tokio::test]
async fn skill_folders_read_only_the_declaration_for_the_original_graph() {
    let first = Application::new("notes")
        .plugins((skills(vec![notes()]).select_commands("notes", [["set"]]),))
        .command(action());
    let second = Application::new("review")
        .plugins((skills(vec![Skill::new(
            "review",
            [SkillFile::new("SKILL.md", "# Review")],
        )]),))
        .command(action());
    let neither = Application::new("plain").command(action());
    let graph = first.inspect().unwrap();
    let other = second.inspect().unwrap();
    drop(first);

    let weak = Arc::downgrade(&graph);
    let copied = Arc::new(graph.as_ref().clone());
    assert!(skill_folders(&copied).await.unwrap().is_none());
    drop(copied);
    assert!(
        skill_folders(&neither.inspect().unwrap())
            .await
            .unwrap()
            .is_none()
    );

    let read = skill_folders(&graph).await.unwrap().unwrap();
    assert_eq!(read.len(), 1);
    assert_eq!(read[0].name, "notes");
    assert_eq!(read[0].files[0].content(), b"# Notes");
    assert_eq!(read[0].files[1].path(), "references/commands/index.md");
    assert_eq!(read[0].files[2].path(), "references/commands/notes-set.md");
    let read_other = skill_folders(&other).await.unwrap().unwrap();
    assert_eq!(read_other.len(), 1);
    assert_eq!(read_other[0].name, "review");
    assert_eq!(read_other[0].files[0].content(), b"# Review");

    drop(graph);
    assert!(weak.upgrade().is_none());
}

async fn noop(_: Context) -> Result<(), Error> {
    Ok(())
}

fn leaf_reference(command: Command) -> String {
    let graph = Application::new("p8").command(command).inspect().unwrap();
    command_references(&graph, [["get"]], true)
        .unwrap()
        .remove(1)
        .content
}

#[test]
fn no_references_are_generated_for_an_empty_selection_or_hidden_commands() {
    let graph = Application::new("kit")
        .command(
            Command::new("secret").hidden().command(
                Command::new("inner")
                    .description("Under a hidden Command.")
                    .action(noop),
            ),
        )
        .command(Command::new("shown").description("Shown.").action(noop))
        .inspect()
        .unwrap();
    assert!(
        command_references(&graph, [] as [[&str; 1]; 0], true)
            .unwrap()
            .is_empty()
    );
    assert!(
        command_references(&graph, [vec!["secret"], vec!["secret", "inner"]], true)
            .unwrap()
            .is_empty()
    );
    let files = command_references(&graph, [[] as [&str; 0]], true).unwrap();
    assert_eq!(
        files
            .iter()
            .map(|file| file.name.as_str())
            .collect::<Vec<_>>(),
        ["index.md", "kit.md", "kit-shown.md"]
    );
}

const LINE_TERMINATORS: [&str; 8] = [
    "\r\n", "\n", "\u{b}", "\u{c}", "\r", "\u{85}", "\u{2028}", "\u{2029}",
];

#[test]
fn descriptions_are_single_line_commonmark_text() {
    let cases = [
        (r"a \# b", r"a \\# b"),
        ("&#42;", r"\&#42;"),
        ("# hash", r"\# hash"),
        ("> quote", r"\> quote"),
        ("+ plus", r"\+ plus"),
        ("- dash", r"\- dash"),
        ("~~~ warning", r"\~~~ warning"),
        ("~~~~x", r"\~~~~x"),
        ("~/notes and ~~ two", "~/notes and ~~ two"),
        ("1) paren", r"1\) paren"),
        ("12. twelve", r"12\. twelve"),
        ("v1_2", "v1_2"),
        ("foo_ bar", r"foo\_ bar"),
        (" \tedge \t", "edge"),
    ];
    for (description, expected) in cases.into_iter().map(|(d, e)| (d.to_owned(), e)).chain(
        LINE_TERMINATORS
            .into_iter()
            .map(|terminator| (format!("a{terminator}b"), "a b")),
    ) {
        assert_eq!(
            leaf_reference(Command::new("get").description(&description).action(noop)),
            format!("# p8 get\n\n{expected}\n\n## Usage\n\n```text\np8 get [options]\n```\n"),
            "{description:?}",
        );
    }
}

#[test]
fn guidance_normalizes_line_terminators_and_trims_only_outer_blank_lines() {
    let cases = [("\t\nG\n\t \n", "G"), ("G\u{2028}H\rI", "G\nH\nI")];
    for (guidance, expected) in cases.into_iter().map(|(g, e)| (g.to_owned(), e)).chain(
        LINE_TERMINATORS
            .into_iter()
            .map(|terminator| (format!("G{terminator}H"), "G\nH")),
    ) {
        let command = Command::new("get")
            .extend([SKILL_COMMAND.value(SkillCommandFacts::new(&guidance))])
            .action(noop);
        assert_eq!(
            leaf_reference(command),
            format!(
                "# p8 get\n\n## Usage\n\n```text\np8 get [options]\n```\n\n## Guidance\n\n{expected}\n"
            ),
            "{guidance:?}",
        );
    }
}

#[test]
fn an_index_separates_command_facts_and_keeps_alias_names_together() {
    let graph = Application::new("p8")
        .command(
            Command::new("get")
                .description("Edit a note.")
                .deprecated("Use open.")
                .visible_alias("t")
                .visible_alias("tp")
                .needs_terminal()
                .action(noop),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["get"]], true).unwrap();
    assert_eq!(
        files[0].content,
        concat!(
            "---\napplication: \"p8\"\nversion: \"0.0.0\"\n---\n\n# p8 commands\n\n",
            "- [p8 get](p8-get.md): Edit a note. (aliases: t, tp; needs a terminal; deprecated)\n",
        )
    );
}

#[test]
fn right_cells_and_failure_meanings_are_escaped_and_example_code_spans_are_padded() {
    let command = Command::new("get")
        .extend([MANIFEST_COMMAND.value(
            ManifestCommandFacts::new()
                .examples([CommandExample::new("``x``").note("Read <path> *x*")])
                .failures([DeclaredFailure::new("fatal", 1, "Read <path> *now*")]),
        )])
        .argument("path", Arg::string().description("Read <path> *x*"))
        .option("file", Opt::string().description("Read <path> *x*"))
        .action(noop);
    assert_eq!(
        leaf_reference(command),
        concat!(
            "# p8 get\n\n## Usage\n\n```text\np8 get [path] [options]\n```\n\n",
            "## Arguments\n\n- `path`: Read \\<path> \\*x\\*\n\n",
            "## Options\n\n- `--file <file>`: Read \\<path> \\*x\\*\n\n",
            "## Examples\n\n- ``` p8 ``x`` ```: Read \\<path> \\*x\\*\n\n",
            "## Failures\n\n- `fatal` (exit 1): Read \\<path> \\*now\\*\n",
        )
    );
}

#[test]
fn underscore_edges_in_command_names_are_escaped_in_headings_and_links() {
    for (name, escaped) in [("_get", r"\_get"), ("get_", r"get\_")] {
        let graph = Application::new("p8")
            .command(Command::new(name).action(noop))
            .inspect()
            .unwrap();
        let files = command_references(&graph, [[name]], false).unwrap();
        assert_eq!(
            files[0].content,
            format!(
                "---\napplication: \"p8\"\nversion: \"0.0.0\"\n---\n\n# p8 commands\n\n- [p8 {escaped}](p8-{name}.md)\n"
            )
        );
        assert_eq!(
            files[1].content,
            format!("# p8 {escaped}\n\n## Usage\n\n```text\np8 {name} [options]\n```\n")
        );
    }
}

#[test]
fn a_hidden_child_has_no_usage_form_or_child_name_escape() {
    let command = Command::new("get")
        .argument("path", Arg::string())
        .command(Command::new("secret").hidden().action(noop))
        .action(noop);
    assert_eq!(
        leaf_reference(command),
        "# p8 get\n\n## Usage\n\n```text\np8 get [path] [options]\n```\n\n## Arguments\n\n- `path`\n"
    );
}

#[test]
fn option_group_sentences_have_one_blank_line_between_them() {
    let command = Command::new("get")
        .option("a", Opt::boolean())
        .option("b", Opt::boolean())
        .option("c", Opt::boolean())
        .option("d", Opt::boolean())
        .exclusive(&["a", "b"])
        .required_together(&["c", "d"])
        .action(noop);
    assert_eq!(
        leaf_reference(command),
        concat!(
            "# p8 get\n\n## Usage\n\n```text\np8 get [options]\n```\n\n",
            "## Options\n\n- `--a`\n- `--b`\n- `--c`\n- `--d`\n\n",
            "Use at most one of --a and --b.\n\nUse --c and --d together.\n",
        )
    );
}

#[test]
fn arity_options_show_all_words_defaults_and_fixed_count_bindings() {
    let graph = Application::new("draw")
        .global_option(
            "axis",
            Opt::string()
                .arity(2)
                .default(["x", "y"])
                .env(["DRAW_AXIS"])
                .env_delimiter(","),
        )
        .command(
            Command::new("box")
                .option("point", Opt::string().arity(2).required())
                .option(
                    "size",
                    Opt::string()
                        .arity(2)
                        .default(["800", "600"])
                        .env(["BOX_SIZE"])
                        .env_delimiter("x")
                        .visible_aliases(["resize"])
                        .short('s'),
                )
                .action(noop),
        )
        .inspect()
        .unwrap();
    let files = command_references(&graph, [["box"]], true).unwrap();
    assert_eq!(
        files[0].content,
        concat!(
            "---\napplication: \"draw\"\nversion: \"0.0.0\"\n---\n\n# draw commands\n\n",
            "- [draw box](draw-box.md)\n\n## Global options\n\n",
            "- `--axis <axis> <axis>`: (default: x y; env: DRAW_AXIS as 2 values separated by \",\")\n",
        )
    );
    assert_eq!(
        files[1].content,
        concat!(
            "# draw box\n\n## Usage\n\n```text\ndraw box --point <point> <point> [options]\n```\n\n",
            "## Options\n\n- `--point <point> <point>`: (required)\n",
            "- `--size <size> <size>`: (default: 800 600; env: BOX_SIZE as 2 values separated by \"x\")\n",
        )
    );
}

#[test]
fn content_routing_keeps_its_comma_inside_one_fact() {
    let command = Command::new("get")
        .option("file", Opt::content().stdin().required())
        .action(noop);
    assert_eq!(
        leaf_reference(command),
        concat!(
            "# p8 get\n\n## Usage\n\n```text\np8 get [options]\n```\n\n",
            "## Options\n\n- `--file <file>`: (file or piped stdin, - selects stdin; required)\n",
        )
    );
}
