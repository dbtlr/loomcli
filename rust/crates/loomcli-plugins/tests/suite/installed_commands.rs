//! The options of the agent hooks, MCP, and self-update Commands under other names, over
//! `docs/plugins/README.md`.

use std::sync::Arc;

use loomcli_core::{
    AnyPlugin, Application, Build, ProcessHandle, ReleaseFacts, RunOptions, WithOptions,
};
use loomcli_testing::{MockFields, mock_process};

use crate::skills_support::temporary_root;

/// The exit status and stderr of one run of `notes`, whose home is `home`.
async fn run(plugin: AnyPlugin, home: &std::path::Path, argv: &[&str]) -> (u8, String) {
    let process = mock_process(
        MockFields::new()
            .argv(argv.iter().copied())
            .cwd(home)
            .home(home)
            .platform("linux")
            .program(["/home/me/.local/bin/notes"])
            .release(ReleaseFacts::new(Build::Distributed))
            .script("claude", |_| async {
                Err(std::io::Error::from(std::io::ErrorKind::NotFound))
            }),
    );
    let code = Application::new("notes")
        .plugins([plugin])
        .run(RunOptions::new().process(Arc::clone(&process) as Arc<dyn ProcessHandle>))
        .await;
    (
        code.get(),
        format!("{}{}", process.stdout_text(), process.stderr_text()),
    )
}

#[cfg(feature = "agent-hooks")]
#[tokio::test]
async fn a_hooks_note_names_installs_agent_option_and_the_command_runs() {
    let machine = crate::agent_hooks_support::machine(&["claude"]);
    let hooks = || {
        AnyPlugin::from(
            loomcli_plugins::agent_hooks::agent_hooks([crate::agent_hooks_support::guide()])
                .with_options(|edits| {
                    edits.named("agent").rename("for");
                }),
        )
    };
    let (status, shown) = run(hooks(), &machine.home, &["hooks", "status"]).await;
    assert_eq!(status, 0, "{shown}");
    assert!(
        shown.contains("Run notes hooks install --for claude to add it."),
        "{shown}"
    );
    let install = ["hooks", "install", "--for", "claude"];
    let (status, shown) = run(hooks(), &machine.home, &install).await;
    assert_eq!(status, 0, "{shown}");
}

#[cfg(feature = "mcp")]
#[tokio::test]
async fn an_agent_that_cannot_start_names_the_installed_agent_option() {
    let home = temporary_root("loom-installed-mcp");
    let mcp = loomcli_plugins::mcp::mcp().with_options(|edits| {
        edits.named("agent").rename("for");
    });
    let (status, shown) = run(mcp, &home, &["mcp", "install", "--for", "claude"]).await;
    assert_eq!(status, 1, "{shown}");
    assert!(
        shown.contains("Install claude, or leave out --for."),
        "{shown}"
    );
    std::fs::remove_dir_all(home).unwrap();
}

#[cfg(feature = "self-update")]
#[tokio::test]
async fn a_self_update_conflict_names_the_installed_options() {
    let home = temporary_root("loom-installed-self-update");
    let plugin = || {
        loomcli_plugins::self_update::self_update().with_options(|edits| {
            edits.named("channel").rename("track");
            edits.named("refresh-notice").rename("warm");
        })
    };
    let (status, shown) = run(
        plugin(),
        &home,
        &["self-update", "1.2.0", "--track", "next"],
    )
    .await;
    assert_eq!(status, 2);
    assert!(
        shown.contains(
            "Option \"--track\" cannot be given with a version. Leave out --track, or the version."
        ),
        "{shown}"
    );
    let (_, shown) = run(plugin(), &home, &["self-update", "--warm", "--check"]).await;
    assert!(
        shown.contains("Option \"--warm\" cannot be given with other inputs."),
        "{shown}"
    );
    std::fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn hooks_without_cli_input_for_agent_omit_targeted_install_notes() {
    let machine = crate::agent_hooks_support::machine(&["claude"]);
    let hooks = loomcli_plugins::agent_hooks::agent_hooks([crate::agent_hooks_support::guide()])
        .with_options(|edits| {
            edits.named("agent").cli(false);
        });
    let (status, shown) = run(hooks.into(), &machine.home, &["hooks", "status"]).await;
    assert_eq!(status, 0, "{shown}");
    assert!(shown.contains("missing"), "{shown}");
    assert!(!shown.contains("Run notes hooks install"), "{shown}");
}

#[cfg(all(feature = "mcp", feature = "help"))]
#[tokio::test]
async fn mcp_without_cli_input_for_http_and_force_omits_both_from_instructions() {
    let sandbox = crate::skills_support::sandbox();
    let mcp = loomcli_plugins::mcp::mcp().with_options(|edits| {
        edits.named("http").cli(false);
        edits.named("force").cli(false);
    });
    let app = Application::new("notes").plugins((loomcli_plugins::help::help(), mcp));
    let page = crate::help_support::run(&app, &["mcp", "--help"]).await;
    assert_eq!(page.status, 0, "{}", page.stderr);
    assert!(!page.stdout.contains("--http"), "{}", page.stdout);
    let fields = MockFields::new()
        .argv(["mcp", "install", "--agent", "codex"])
        .home(&sandbox.home)
        .cwd(&sandbox.repo)
        .platform("linux")
        .program(["/home/me/.local/bin/notes"])
        .script("codex", |_| async {
            Ok(loomcli_testing::ProgramAnswer::new())
        });
    let (reply, _) = crate::help_support::run_with(&app, fields, None).await;
    assert_eq!(reply.status, 1, "{}", reply.stderr);
    assert!(
        reply
            .stderr
            .ends_with("Remove it with codex mcp remove notes.\n"),
        "{}",
        reply.stderr
    );
}
