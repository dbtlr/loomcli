//! Acceptance plan for the agent hooks plugin (docs/plugins/agent-hooks.md), ported from
//! `agent-hooks.test.ts`.
//!
//! The sentences are the contract's, spelled here in full. `agent_hooks_text.rs` holds the bytes an
//! edit leaves in an agent's file, and the installation module's own tests a run stopped around a
//! write and a file saved during one.
//!
//! - The entry. One matcher group per event and matcher in first-seen order, one handler per hook,
//!   a repeated hook once, absent members left out, and each command word quoted for a shell.
//! - Install. Each state's change and row, the lines after, a skipped and a missing agent, the
//!   agents' variables, a build note, an entry this version does not write, and a moved directory.
//! - Uninstall. Removed, kept, and gone, the operator's hooks untouched, and nothing recorded.
//! - Status. Each state with its notes, an entry this version does not write, and nothing written.
//! - Checks. Each refusal in its order, with no file changed at either agent.
//! - Output. The JSON rows in the documented member order, and the change events.

use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::Path;

use loomcli_core::Build;
use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, AgentHookFilteredEvent};
use serde_json::{Value, json};

use crate::agent_hooks_support::{
    Options, both, guide, guide_entry, machine, member, ran, read, startup_entry, stop, text, write,
};

const REVIEW: &str = "ℹ Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.\n";
const REMOVED: &str = "ℹ Codex keeps an approval by a hook's place in its file, so a hook listed after the one removed may need your review again. Start codex and open /hooks to check.\n";
const SESSION: &str = "ℹ Start a new agent session to use it.\n";
const REVIEW_NOTE: &str = "Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.";

fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}

/// The operator's own hook beside the application's.
fn mine() -> Value {
    startup_entry("echo mine")
}

// The entry.

#[tokio::test]
async fn an_entry_holds_one_group_per_event_and_matcher_and_only_declared_members() {
    let on = machine(&["claude"]);
    let sync = AgentHook::matching(AgentHookFilteredEvent::SessionStart, "startup", ["sync"])
        .timeout_seconds(5)
        .status_message("Syncing");
    let any = AgentHook::new(AgentHookEvent::SessionStart, ["any"]);
    on.run_with(
        &["install"],
        Options::hooks([guide(), stop(), sync, guide(), any]),
    )
    .await;
    assert_eq!(
        text(&on.claude),
        r#"{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup",
        "hooks": [
          {
            "type": "command",
            "command": "/home/me/.local/bin/notes guide --hook"
          },
          {
            "type": "command",
            "command": "/home/me/.local/bin/notes sync",
            "timeout": 5,
            "statusMessage": "Syncing"
          }
        ]
      },
      {
        "hooks": [
          {
            "type": "command",
            "command": "/home/me/.local/bin/notes any"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/home/me/.local/bin/notes save"
          }
        ]
      }
    ]
  }
}
"#
    );
    assert_eq!(mode(&on.claude), 0o600);
}

#[tokio::test]
async fn every_event_is_spelled_as_the_agents_spell_it() {
    use AgentHookFilteredEvent as Filtered;
    let on = machine(&["claude"]);
    let filtered = [
        Filtered::SessionStart,
        Filtered::SessionEnd,
        Filtered::PreToolUse,
        Filtered::PostToolUse,
        Filtered::PermissionRequest,
        Filtered::PreCompact,
        Filtered::PostCompact,
        Filtered::SubagentStart,
        Filtered::SubagentStop,
        Filtered::Interrupt,
    ];
    let hooks = filtered
        .map(|event| AgentHook::matching(event, "x", ["a"]))
        .into_iter()
        .chain([
            AgentHook::new(AgentHookEvent::UserPromptSubmit, ["a"]),
            stop(),
        ]);
    let rows = on.rows_with(&["install"], Options::hooks(hooks)).await;
    assert_eq!(
        member(&rows, "event"),
        [
            "SessionStart",
            "SessionEnd",
            "PreToolUse",
            "PostToolUse",
            "PermissionRequest",
            "PreCompact",
            "PostCompact",
            "SubagentStart",
            "SubagentStop",
            "Interrupt",
            "UserPromptSubmit",
            "Stop",
        ]
    );
}

#[tokio::test]
async fn an_entry_quotes_each_word_a_shell_would_read_otherwise() {
    let on = machine(&["claude"]);
    let say = AgentHook::new(AgentHookEvent::Stop, ["say", "it's", "", "$HOME"]);
    let options = Options {
        program: vec!["/home/me/my tools/notes".into()],
        ..Options::hooks([say])
    };
    on.run_with(&["install"], options).await;
    assert_eq!(
        read(&on.claude)["hooks"]["Stop"][0]["hooks"][0]["command"],
        r"'/home/me/my tools/notes' say 'it'\''s' '' '$HOME'"
    );
}

// Install.

#[tokio::test]
async fn install_adds_the_entry_to_each_agent_records_it_and_says_what_to_do_next() {
    let on = both();
    let (claude, codex) = (on.claude.display(), on.codex.display());
    assert_eq!(
        on.run(&["install"]).await,
        ran(
            0,
            &format!(
                "Added the SessionStart (startup) hook to {claude} for claude.\nAdded the SessionStart (startup) hook to {codex} for codex.\n"
            ),
            &format!("{REVIEW}{SESSION}")
        )
    );
    assert_eq!(
        read(&on.codex),
        json!({"hooks": {"SessionStart": [guide_entry()]}})
    );
    assert_eq!(
        text(&on.record("codex")),
        format!(
            r#"{{"format":1,"state":"committed","directories":[],"files":[],"entries":[{{"path":"{codex}","pointer":["hooks","SessionStart"],"value":{{"matcher":"startup","hooks":[{{"type":"command","command":"/home/me/.local/bin/notes guide --hook"}}]}}}}]}}"#
        ) + "\n"
    );
}

#[tokio::test]
async fn a_second_install_changes_nothing_and_an_uninstall_gives_the_file_back() {
    let on = machine(&["claude"]);
    let before = "{\n\t\"model\": \"opus\",\n\t\"hooks\": {\n\t\t\"SessionStart\": [\n\t\t\t{\"matcher\": \"startup\",  \"hooks\": []}\n\t\t]\n\t}\n}";
    fs::write(&on.claude, before).unwrap();
    on.run(&["install"]).await;
    let after = text(&on.claude);
    assert_eq!(
        after,
        "{\n\t\"model\": \"opus\",\n\t\"hooks\": {\n\t\t\"SessionStart\": [\n\t\t\t{\"matcher\": \"startup\",  \"hooks\": []},\n\t\t\t{\n\t\t\t\t\"matcher\": \"startup\",\n\t\t\t\t\"hooks\": [\n\t\t\t\t\t{\n\t\t\t\t\t\t\"type\": \"command\",\n\t\t\t\t\t\t\"command\": \"/home/me/.local/bin/notes guide --hook\"\n\t\t\t\t\t}\n\t\t\t\t]\n\t\t\t}\n\t\t]\n\t}\n}"
    );
    assert_eq!(
        on.run(&["install"]).await,
        ran(
            0,
            &format!(
                "The SessionStart (startup) hook in {} is unchanged.\n",
                on.claude.display()
            ),
            &format!(
                "ℹ Skipped codex, because {}/.codex does not exist.\n",
                on.home.display()
            )
        )
    );
    assert_eq!(text(&on.claude), after);
    on.run(&["uninstall"]).await;
    assert_eq!(text(&on.claude), before);
}

#[tokio::test]
async fn install_replaces_a_stale_entry_where_it_stands() {
    let on = machine(&["codex"]);
    on.run(&["install"]).await;
    write(
        &on.codex,
        &json!({"hooks": {"SessionStart": [mine(), guide_entry(), mine()]}}),
    );
    assert_eq!(
        on.run_with(&["install"], Options::program("/opt/notes"))
            .await,
        ran(
            0,
            &format!(
                "Updated the SessionStart (startup) hook in {} for codex.\n",
                on.codex.display()
            ),
            &format!(
                "ℹ Skipped claude, because {}/.claude does not exist.\n{REVIEW}{SESSION}",
                on.home.display()
            )
        )
    );
    assert_eq!(
        read(&on.codex)["hooks"]["SessionStart"],
        json!([mine(), startup_entry("/opt/notes guide --hook"), mine()])
    );
}

#[tokio::test]
async fn install_removes_the_outdated_entry_where_the_operator_added_the_new_one() {
    let on = machine(&["codex"]);
    let codex = on.codex.display();
    let old = json!({"hooks": [{"type": "command", "command": "/home/me/.local/bin/notes old"}]});
    let theirs =
        json!({"hooks": [{"type": "command", "command": "/home/me/.local/bin/notes new"}]});
    let next = || Options::hooks([AgentHook::new(AgentHookEvent::Stop, ["new"])]);
    let first = Options::hooks([AgentHook::new(AgentHookEvent::Stop, ["old"])]);
    on.run_with(&["install"], first).await;
    write(&on.codex, &json!({"hooks": {"Stop": [theirs, old]}}));
    let status = on.run_with(&["status", "--agent", "codex"], next()).await;
    assert_eq!(
        status,
        ran(
            0,
            &format!(
                "Stop for codex: current\n  file     {codex}\n  command  /home/me/.local/bin/notes new\n  note     notes hooks install did not add it, so notes hooks uninstall will leave it in place.\n  note     {REVIEW_NOTE}\n"
            ),
            &format!(
                "ℹ notes hooks install added a Stop hook to {codex} that this version does not write. Run notes hooks install --agent codex to remove it.\n"
            )
        )
    );
    assert_eq!(
        on.run_with(&["install", "--agent", "codex"], next()).await,
        ran(
            0,
            &format!(
                "{codex} already holds the Stop hook, which notes hooks install did not add, so it is left as it is.\nRemoved the Stop hook from {codex}.\n"
            ),
            REMOVED
        )
    );
    assert_eq!(read(&on.codex), json!({"hooks": {"Stop": [theirs]}}));
    on.run_with(&["uninstall"], next()).await;
    assert_eq!(read(&on.codex), json!({"hooks": {"Stop": [theirs]}}));
}

#[tokio::test]
async fn install_leaves_an_entry_the_operator_added_and_records_nothing() {
    let on = machine(&["claude"]);
    // Equal whatever the order of the members.
    write(
        &on.claude,
        &json!({"hooks": {"SessionStart": [{"hooks": [
            {"command": "/home/me/.local/bin/notes guide --hook", "type": "command"}
        ], "matcher": "startup"}]}}),
    );
    let before = text(&on.claude);
    assert_eq!(
        on.run(&["install"]).await.stdout,
        format!(
            "{} already holds the SessionStart (startup) hook, which notes hooks install did not add, so it is left as it is.\n",
            on.claude.display()
        )
    );
    assert_eq!(text(&on.claude), before);
    assert!(!on.record("claude").exists());
}

#[tokio::test]
async fn install_keeps_an_entry_the_operator_changed_and_keeps_it_recorded() {
    let command = "/home/me/.local/bin/notes guide --hook";
    let cases = [
        (
            "a time limit",
            json!({"matcher": "startup", "hooks": [{"type": "command", "command": command, "timeout": 9}]}),
        ),
        (
            "words before the command",
            startup_entry("env A=1 /home/me/.local/bin/notes guide --hook"),
        ),
        (
            "a word after the program",
            startup_entry("/home/me/.local/bin/notes other"),
        ),
        (
            "another spelling of the path",
            startup_entry("\"$HOME/.local/bin/notes\" x"),
        ),
        ("the program's name alone", startup_entry("notes x")),
        (
            "a second handler",
            json!({"matcher": "startup", "hooks": [
                {"type": "command", "command": command}, {"type": "command", "command": "echo"}
            ]}),
        ),
    ];
    for (case, changed) in cases {
        let on = machine(&["claude"]);
        on.run(&["install"]).await;
        write(&on.claude, &json!({"hooks": {"SessionStart": [changed]}}));
        let before = text(&on.claude);
        let record = text(&on.record("claude"));
        assert_eq!(
            on.run(&["install"]).await.stdout,
            format!(
                "The SessionStart (startup) hook in {} changed since notes hooks install added it, so it is left as it is. Remove it from the file, then run notes hooks install again to add this version's.\n",
                on.claude.display()
            ),
            "{case}"
        );
        assert_eq!(text(&on.claude), before, "{case}");
        assert_eq!(text(&on.record("claude")), record, "{case}");
    }
}

#[tokio::test]
async fn install_adds_the_entry_again_once_the_operators_copy_is_another_hook() {
    let cases = [
        ("deleted", vec![]),
        (
            "given another matcher",
            vec![json!({"matcher": "resume", "hooks": guide_entry()["hooks"]})],
        ),
        (
            "given no matcher",
            vec![json!({"hooks": guide_entry()["hooks"]})],
        ),
        (
            "pointed at another program",
            vec![startup_entry("/bin/notes2 guide")],
        ),
    ];
    for (case, items) in cases {
        let on = machine(&["claude"]);
        on.run(&["install"]).await;
        write(&on.claude, &json!({"hooks": {"SessionStart": items}}));
        assert_eq!(
            member(&on.rows(&["install"]).await, "change"),
            ["added"],
            "{case}"
        );
        let expected: Vec<Value> = items.into_iter().chain([guide_entry()]).collect();
        assert_eq!(
            read(&on.claude)["hooks"]["SessionStart"],
            json!(expected),
            "{case}"
        );
    }
}

#[tokio::test]
async fn install_drops_each_recorded_entry_this_version_does_not_write() {
    let on = machine(&["codex"]);
    let codex = on.codex.display();
    let end = AgentHook::new(AgentHookEvent::SessionEnd, ["end"]);
    let compact = AgentHook::new(AgentHookEvent::PreCompact, ["compact"]);
    on.run_with(
        &["install"],
        Options::hooks([guide(), stop(), end, compact]),
    )
    .await;
    let mut file = read(&on.codex);
    file["hooks"]["SessionEnd"][0]["hooks"][0]["timeout"] = json!(3);
    file["hooks"]["PreCompact"] = json!([]);
    write(&on.codex, &file);
    let outcome = on.run(&["install", "--agent", "codex"]).await;
    assert_eq!(
        outcome,
        ran(
            0,
            &format!(
                "The SessionStart (startup) hook in {codex} is unchanged.\nRemoved the Stop hook from {codex}.\nThe SessionEnd hook in {codex} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.\n{codex} no longer holds the PreCompact hook.\n"
            ),
            REMOVED
        )
    );
    assert_eq!(
        read(&on.record("codex"))["entries"],
        json!([{"path": on.codex, "pointer": ["hooks", "SessionStart"], "value": guide_entry()}])
    );
    file["hooks"]["Stop"] = json!([]);
    assert_eq!(read(&on.codex), file);
}

#[tokio::test]
async fn install_moves_the_entry_when_the_agents_directory_variable_changed() {
    let on = machine(&["claude"]);
    on.run(&["install"]).await;
    let other = on.home.join("other");
    fs::create_dir(&other).unwrap();
    let moved = other.join("settings.json");
    assert_eq!(
        on.run_with(
            &["install", "--agent", "claude"],
            Options::env("CLAUDE_CONFIG_DIR", &other)
        )
        .await
        .stdout,
        format!(
            "Added the SessionStart (startup) hook to {} for claude.\nRemoved the SessionStart (startup) hook from {}.\n",
            moved.display(),
            on.claude.display()
        )
    );
    assert_eq!(read(&on.claude), json!({"hooks": {"SessionStart": []}}));
    assert_eq!(
        member(
            read(&on.record("claude"))["entries"].as_array().unwrap(),
            "path"
        ),
        [json!(moved)]
    );
}

#[tokio::test]
async fn two_spellings_of_a_linked_directory_name_one_file() {
    let on = machine(&["claude"]);
    on.run(&["install"]).await;
    let link = on.home.join("link");
    symlink(on.home.join(".claude"), &link).unwrap();
    let rows = on
        .rows_with(&["install"], Options::env("CLAUDE_CONFIG_DIR", &link))
        .await;
    assert_eq!(member(&rows, "change"), ["unchanged"]);
    let rows = on
        .rows_with(
            &["install"],
            Options::hooks([stop()]).and_env("CLAUDE_CONFIG_DIR", &link),
        )
        .await;
    assert_eq!(member(&rows, "event"), ["Stop", "SessionStart"]);
    assert_eq!(member(&rows, "change"), ["added", "removed"]);
    assert_eq!(read(&on.claude)["hooks"]["SessionStart"], json!([]));
    assert_eq!(
        read(&on.claude)["hooks"]["Stop"].as_array().unwrap().len(),
        1
    );
}

#[tokio::test]
async fn install_writes_through_a_linked_file_and_keeps_the_link_and_its_mode() {
    let on = machine(&["claude"]);
    let real = on.home.join("dotfiles.json");
    fs::write(&real, "{}").unwrap();
    fs::set_permissions(&real, fs::Permissions::from_mode(0o640)).unwrap();
    symlink(&real, &on.claude).unwrap();
    on.run(&["install"]).await;
    assert_eq!(fs::read_link(&on.claude).unwrap(), real);
    assert_eq!(
        read(&real),
        json!({"hooks": {"SessionStart": [guide_entry()]}})
    );
    assert_eq!(mode(&real), 0o640);
}

#[tokio::test]
async fn install_says_what_a_build_that_is_not_distributed_runs() {
    for (build, word) in [
        (Build::Development, "development"),
        (Build::Source, "source"),
    ] {
        let on = both();
        let options = Options {
            build,
            ..Options::default()
        };
        assert_eq!(
            on.run_with(&["install", "--agent", "claude"], options)
                .await
                .stderr,
            format!(
                "{SESSION}ℹ notes is a {word} build, so the hooks run it from this checkout. Run hooks install from an installed notes to add that one instead.\n"
            )
        );
    }
}

#[tokio::test]
async fn install_fails_for_a_named_agent_that_is_not_there_and_when_none_is_found() {
    let on = machine(&[]);
    let home = on.home.display();
    assert_eq!(
        on.run(&["install", "--agent", "codex"]).await,
        ran(
            1,
            "",
            &format!(
                "notes hooks install cannot add its hooks for codex, because {home}/.codex does not exist. Install codex and start it once, or leave out --agent.\n"
            )
        )
    );
    assert_eq!(
        on.run(&["install"]).await,
        ran(
            1,
            "",
            &format!(
                "notes hooks install found no agent to add its hooks to, because neither {home}/.claude nor {home}/.codex exists. Install claude or codex and start it once, then run notes hooks install again.\n"
            )
        )
    );
    assert!(on.snapshot().is_empty());
}

// Uninstall.

#[tokio::test]
async fn uninstall_removes_the_entry_leaves_the_operators_and_deletes_the_record() {
    let on = both();
    write(&on.codex, &json!({"hooks": {"SessionStart": [mine()]}}));
    on.run(&["install"]).await;
    assert_eq!(
        on.run(&["uninstall"]).await,
        ran(
            0,
            &format!(
                "Removed the SessionStart (startup) hook from {}.\nRemoved the SessionStart (startup) hook from {}.\n",
                on.claude.display(),
                on.codex.display()
            ),
            REMOVED
        )
    );
    assert_eq!(
        read(&on.codex),
        json!({"hooks": {"SessionStart": [mine()]}})
    );
    assert_eq!(
        text(&on.claude),
        "{\n  \"hooks\": {\n    \"SessionStart\": []\n  }\n}\n"
    );
    assert!(!on.record("claude").exists() && !on.record("codex").exists());
}

#[tokio::test]
async fn uninstall_leaves_a_changed_copy_and_forgets_it_and_reports_a_file_that_is_gone() {
    let on = both();
    on.run(&["install"]).await;
    write(
        &on.claude,
        &json!({"hooks": {"SessionStart": [startup_entry("notes x")]}}),
    );
    let before = text(&on.claude);
    fs::remove_file(&on.codex).unwrap();
    assert_eq!(
        on.run(&["uninstall"]).await,
        ran(
            0,
            &format!(
                "The SessionStart (startup) hook in {} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.\n{} no longer holds the SessionStart (startup) hook.\n",
                on.claude.display(),
                on.codex.display()
            ),
            ""
        )
    );
    assert_eq!(text(&on.claude), before);
    assert!(!on.record("claude").exists());
    assert!(!on.codex.exists());
}

#[tokio::test]
async fn uninstall_leaves_an_entry_the_operator_brought_up_to_date_by_hand() {
    let on = machine(&["claude"]);
    on.run(&["install"]).await;
    let newer = AgentHook::matching(
        AgentHookFilteredEvent::SessionStart,
        "startup",
        ["guide", "-s"],
    );
    let entry = startup_entry("/home/me/.local/bin/notes guide -s");
    write(&on.claude, &json!({"hooks": {"SessionStart": [entry]}}));
    assert_eq!(
        on.run_with(&["uninstall"], Options::hooks([newer]))
            .await
            .stdout,
        format!(
            "The SessionStart (startup) hook in {} changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.\n",
            on.claude.display()
        )
    );
    assert_eq!(read(&on.claude)["hooks"]["SessionStart"], json!([entry]));
}

#[tokio::test]
async fn uninstall_reads_a_linked_file_whose_target_is_gone_as_gone() {
    let on = machine(&["claude"]);
    let real = on.home.join("dotfiles.json");
    fs::write(&real, "{}").unwrap();
    symlink(&real, &on.claude).unwrap();
    on.run(&["install"]).await;
    fs::remove_file(&real).unwrap();
    // The file an install writes is refused, and one read for recorded entries alone is not.
    assert_eq!(
        on.run(&["install"]).await,
        ran(
            1,
            "",
            &format!(
                "{} is not a file, so notes cannot change its agent hooks. Remove it, then run notes hooks install again.\n",
                on.claude.display()
            )
        )
    );
    assert_eq!(
        on.run(&["uninstall"]).await,
        ran(
            0,
            &format!(
                "{} no longer holds the SessionStart (startup) hook.\n",
                on.claude.display()
            ),
            ""
        )
    );
    assert!(!on.record("claude").exists());
}

#[tokio::test]
async fn uninstall_acts_on_the_named_agent_alone_and_says_when_nothing_was_added() {
    let on = both();
    on.run(&["install", "--agent", "claude"]).await;
    assert_eq!(
        on.run(&["uninstall", "--agent", "codex"]).await,
        ran(
            0,
            "",
            "✔ notes hooks install added no hook to codex, so there is nothing to remove.\n"
        )
    );
    assert_eq!(
        on.rows(&["uninstall", "--agent", "codex"]).await,
        Vec::<Value>::new()
    );
    on.run(&["uninstall", "--agent", "claude"]).await;
    assert_eq!(
        on.run(&["uninstall"]).await.stderr,
        "✔ notes hooks install added no hook to any agent, so there is nothing to remove.\n"
    );
}

#[tokio::test]
async fn uninstall_reads_only_the_files_the_record_names() {
    let on = both();
    on.run(&["install", "--agent", "claude"]).await;
    fs::write(&on.codex, "not JSON").unwrap();
    let other = on.home.join("other");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("settings.json"), "not JSON").unwrap();
    assert_eq!(
        on.run_with(&["uninstall"], Options::env("CLAUDE_CONFIG_DIR", &other))
            .await,
        ran(
            0,
            &format!(
                "Removed the SessionStart (startup) hook from {}.\n",
                on.claude.display()
            ),
            ""
        )
    );
}

#[tokio::test]
async fn a_row_reports_its_own_entry_beside_one_a_later_version_recorded() {
    let on = machine(&["codex"]);
    let later = json!({"hooks": [{"type": "command", "command": "notes later"}]});
    let own = json!({"hooks": [{"type": "command", "command": "notes own"}]});
    write(&on.codex, &json!({"hooks": {"Later": [later], "Stop": []}}));
    let entry = |event: &str, value: &Value| json!({"path": on.codex, "pointer": ["hooks", event], "value": value});
    write(
        &on.record("codex"),
        &json!({
            "format": 1, "state": "committed", "directories": [], "files": [],
            "entries": [entry("Later", &later), entry("Stop", &own)]
        }),
    );
    assert_eq!(
        on.run(&["uninstall"]).await,
        ran(
            0,
            &format!("{} no longer holds the Stop hook.\n", on.codex.display()),
            ""
        )
    );
    assert_eq!(read(&on.codex), json!({"hooks": {"Later": [], "Stop": []}}));
}

// Status.

#[tokio::test]
async fn status_reports_each_state_with_its_notes_and_writes_nothing() {
    let on = both();
    on.run(&["install", "--agent", "codex"]).await;
    let before = on.snapshot();
    assert_eq!(
        on.run(&["status"]).await,
        ran(
            0,
            &format!(
                "SessionStart (startup) for claude: missing\n  file     {}\n  command  /home/me/.local/bin/notes guide --hook\n  note     Run notes hooks install --agent claude to add it.\n\nSessionStart (startup) for codex: current\n  file     {}\n  command  /home/me/.local/bin/notes guide --hook\n  note     {REVIEW_NOTE}\n",
                on.claude.display(),
                on.codex.display()
            ),
            ""
        )
    );
    assert_eq!(on.snapshot(), before);
}

#[tokio::test]
async fn status_names_a_stale_a_changed_and_an_unrecorded_entry() {
    let on = machine(&["codex"]);
    on.run(&["install"]).await;
    let argv = ["status", "--agent", "codex"];
    let rows = on.rows_with(&argv, Options::program("/opt/notes")).await;
    assert_eq!(rows[0]["state"], "stale");
    assert_eq!(rows[0]["commands"], json!(["/opt/notes guide --hook"]));
    assert_eq!(
        rows[0]["notes"],
        json!([
            "Run notes hooks install --agent codex to bring it up to date.",
            REVIEW_NOTE
        ])
    );
    write(
        &on.codex,
        &json!({"hooks": {"SessionStart": [startup_entry("notes x")]}}),
    );
    let rows = on.rows(&argv).await;
    assert_eq!(rows[0]["state"], "modified");
    assert_eq!(
        rows[0]["notes"],
        json!([
            "It changed since notes hooks install added it, so notes hooks install will leave it as it is. Remove it from the file, then run notes hooks install --agent codex to add this version's.",
            REVIEW_NOTE
        ])
    );
    fs::remove_file(on.record("codex")).unwrap();
    write(
        &on.codex,
        &json!({"hooks": {"SessionStart": [guide_entry()]}}),
    );
    let rows = on.rows(&argv).await;
    assert_eq!(rows[0]["state"], "current");
    assert_eq!(
        rows[0]["notes"],
        json!([
            "notes hooks install did not add it, so notes hooks uninstall will leave it in place.",
            REVIEW_NOTE
        ])
    );
}

#[tokio::test]
async fn status_names_each_recorded_entry_this_version_does_not_write_that_its_file_holds() {
    let on = machine(&["claude"]);
    let claude = on.claude.display();
    let end = AgentHook::new(AgentHookEvent::SessionEnd, ["end"]);
    let interrupt = AgentHook::new(AgentHookEvent::Interrupt, ["halt"]);
    on.run_with(&["install"], Options::hooks([end, stop(), interrupt]))
        .await;
    let mut file = read(&on.claude);
    file["hooks"]["Stop"][0]["hooks"][0]["timeout"] = json!(3);
    write(&on.claude, &file);
    assert_eq!(
        on.run_with(&["status", "--agent", "claude"], Options::hooks([]))
            .await,
        ran(
            0,
            "",
            &format!(
                "ℹ notes hooks install added a SessionEnd hook to {claude} that this version does not write. Run notes hooks install --agent claude to remove it.\nℹ notes hooks install added a Stop hook to {claude} that this version does not write, and it changed since, so notes hooks install will leave it in place. Remove it from the file yourself.\nℹ notes hooks install added an Interrupt hook to {claude} that this version does not write. Run notes hooks install --agent claude to remove it.\n"
            )
        )
    );
}

#[tokio::test]
async fn status_skips_an_agent_neither_found_nor_recorded_and_reports_a_recorded_one_that_is_gone()
{
    let on = machine(&["claude"]);
    on.run(&["install"]).await;
    fs::remove_dir_all(on.home.join(".claude")).unwrap();
    let status = on.run(&["status"]).await;
    assert_eq!(
        status.stderr,
        format!(
            "ℹ Skipped codex, because {}/.codex does not exist.\n",
            on.home.display()
        )
    );
    assert!(
        status
            .stdout
            .starts_with("SessionStart (startup) for claude: missing\n"),
        "{}",
        status.stdout
    );
}

// The checks.

#[tokio::test]
async fn the_checks_refuse_windows_an_unknown_home_and_an_unknown_record_directory_in_order() {
    let on = both();
    let relative = |platform| Options {
        home: Some("relative".into()),
        platform,
        ..Options::env("XDG_STATE_HOME", "state")
    };
    assert_eq!(
        on.run_with(&["install"], relative("win32")).await,
        ran(
            1,
            "",
            "notes hooks install works with claude and codex on Linux and macOS. Add the hook to your agent's settings yourself.\n"
        )
    );
    assert_eq!(
        on.run_with(&["status"], relative("linux")).await,
        ran(
            1,
            "",
            "notes cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.\n"
        )
    );
    // A relative XDG_STATE_HOME falls back to the home folder.
    assert_eq!(
        on.run_with(&["status"], Options::env("XDG_STATE_HOME", "state"))
            .await
            .code,
        0
    );
    let options = Options {
        home: Some("relative".into()),
        ..Options::env("CODEX_HOME", on.home.join(".codex"))
    };
    assert_eq!(
        on.run_with(&["install", "--agent", "codex"], options).await,
        ran(
            1,
            "",
            "notes cannot find its installation record because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.\n"
        )
    );
}

#[tokio::test]
async fn the_checks_refuse_a_damaged_record_naming_the_childs_own_step() {
    let on = both();
    let record = on.record("codex");
    fs::create_dir_all(record.parent().unwrap()).unwrap();
    fs::write(&record, "damaged").unwrap();
    let before = on.snapshot();
    let record = record.display();
    for child in ["install", "uninstall"] {
        assert_eq!(
            on.run(&[child]).await,
            ran(
                1,
                "",
                &format!(
                    "{record} cannot be read, so notes will not change the entries it lists. Remove it, then run notes hooks {child} again.\n"
                )
            )
        );
    }
    assert_eq!(
        on.run(&["status"]).await,
        ran(
            1,
            "",
            &format!(
                "{record} cannot be read, so notes cannot tell which entries it added. Remove it, then run notes hooks install again.\n"
            )
        )
    );
    assert_eq!(on.snapshot(), before);
}

#[tokio::test]
async fn the_checks_refuse_an_agents_file_they_cannot_use_with_neither_agent_changed() {
    let cases: [(&[u8], &str); 7] = [
        (
            b"{\xff",
            "is not UTF-8, so notes cannot change its agent hooks. Save it as UTF-8, then run notes hooks install again.",
        ),
        (
            b"{\n  // mine\n}",
            "is not valid JSON at line 2, column 3, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.",
        ),
        (
            b"{\"model\": \"opus\",\r\n}",
            "is not valid JSON at line 2, column 1, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.",
        ),
        (
            "{\"é😀\": 1.}".as_bytes(),
            "is not valid JSON at line 1, column 10, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.",
        ),
        (
            b"",
            "is not valid JSON at line 1, column 1, so notes cannot change its agent hooks. Correct its syntax, then run notes hooks install again.",
        ),
        (
            b"[]",
            "does not hold a JSON object, so notes cannot change its agent hooks. Write its settings as one JSON object, then run notes hooks install again.",
        ),
        (b"{\"hooks\": 1, \"hooks\": \"last\"}", ""),
    ];
    for (content, sentence) in cases {
        let on = both();
        fs::write(&on.codex, content).unwrap();
        let before = on.snapshot();
        let codex = on.codex.display();
        let expected = if sentence.is_empty() {
            format!(
                "The hooks member of {codex} is not a JSON object, so notes cannot change its agent hooks. Correct it, then run notes hooks install again.\n"
            )
        } else {
            format!("{codex} {sentence}\n")
        };
        assert_eq!(on.run(&["install"]).await, ran(1, "", &expected));
        assert_eq!(on.snapshot(), before);
    }
}

#[tokio::test]
async fn the_checks_refuse_a_hooks_member_for_status_in_its_own_words() {
    for (content, before, fault) in [
        (
            json!({"hooks": []}),
            "The hooks member of",
            "is not a JSON object",
        ),
        (
            json!({"hooks": {"SessionStart": {}}}),
            "The hooks.SessionStart member of",
            "is not an array",
        ),
    ] {
        let on = both();
        write(&on.codex, &content);
        assert_eq!(
            on.run(&["status"]).await,
            ran(
                1,
                "",
                &format!(
                    "{before} {} {fault}, so notes cannot report on its agent hooks. Correct it, then run notes hooks status again.\n",
                    on.codex.display()
                )
            )
        );
    }
}

#[tokio::test]
async fn the_checks_refuse_a_directory_and_judge_no_item_or_event_the_child_does_not_read() {
    let on = both();
    fs::write(
        &on.claude,
        r#"{"big": 1e999, "half": "\ud800", "hooks": {"SessionStart": ["odd", 1, {"hooks": 2}], "Stop": "odd"}}"#,
    )
    .unwrap();
    assert_eq!(on.run(&["install", "--agent", "claude"]).await.code, 0);
    assert!(text(&on.claude).starts_with(
        r#"{"big": 1e999, "half": "\ud800", "hooks": {"SessionStart": ["odd", 1, {"hooks": 2},"#
    ));
    fs::create_dir(&on.codex).unwrap();
    assert_eq!(
        on.run(&["install"]).await.stderr,
        format!(
            "{} is not a file, so notes cannot change its agent hooks. Remove it, then run notes hooks install again.\n",
            on.codex.display()
        )
    );
}

#[tokio::test]
async fn an_agents_folder_the_user_may_not_write_fails_the_run_before_either_agent_changes() {
    if rustix::process::geteuid().is_root() {
        return;
    }
    let on = both();
    let folder = on.home.join(".codex");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let outcome = on.run(&["install"]).await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(
        outcome,
        ran(
            1,
            "",
            &format!(
                "Cannot write {} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again.\n",
                on.codex.display()
            )
        )
    );
    assert!(on.snapshot().is_empty());
}

#[tokio::test]
async fn a_bad_agent_is_the_usage_error() {
    let on = both();
    let outcome = on.run(&["install", "--agent", "vim"]).await;
    assert_eq!((outcome.code, outcome.stdout.as_str()), (2, ""));
}

// A path that is not UTF-8. The reference's runtime has replaced such bytes before it runs.

#[tokio::test]
async fn a_directory_that_is_not_utf8_is_read_by_its_bytes_and_never_recorded_by_a_spelling() {
    let on = machine(&[]);
    let named = |bytes: &[u8]| on.home.join(std::ffi::OsStr::from_bytes(bytes));
    let directory = named(b"cfg\xff");
    // The folder the replacement character would name instead.
    let spelled = on.home.join("cfg\u{fffd}");
    fs::create_dir(&spelled).unwrap();
    let options = || Options::env("CLAUDE_CONFIG_DIR", &directory);
    let missing = on
        .run_with(&["install", "--agent", "claude"], options())
        .await;
    assert_eq!(missing.code, 1);
    if fs::create_dir(&directory).is_err() {
        // The file system holds UTF-8 names alone, as macOS's does.
        return;
    }
    fs::write(
        directory.join("settings.json"),
        json!({"hooks": {"SessionStart": [guide_entry()]}}).to_string(),
    )
    .unwrap();
    let rows = on
        .rows_with(&["status", "--agent", "claude"], options())
        .await;
    assert_eq!(rows[0]["state"], "current");
    assert_eq!(
        rows[0]["file"],
        format!(r"{}/cfg\xFF/settings.json", on.home.display())
    );
    let before = on.snapshot();
    let options = Options::hooks([stop()]).and_env("CLAUDE_CONFIG_DIR", &directory);
    assert_eq!(
        on.run_with(&["install", "--agent", "claude"], options)
            .await,
        ran(
            1,
            "",
            "The installation record holds UTF-8 paths, and the path of a file it would list is not UTF-8. Use a folder whose path is UTF-8, then run the command again.\n"
        )
    );
    assert_eq!(on.snapshot(), before);
}

// The output.

#[tokio::test]
async fn a_row_keeps_the_documented_member_order_and_leaves_out_an_absent_matcher() {
    let on = machine(&["codex"]);
    let codex = on.codex.display();
    let install = on
        .run_with(&["install", "--format", "json"], Options::hooks([stop()]))
        .await;
    assert_eq!(
        install.stdout,
        format!(
            r#"[
  {{
    "agent": "codex",
    "event": "Stop",
    "commands": [
      "/home/me/.local/bin/notes save"
    ],
    "file": "{codex}",
    "change": "added"
  }}
]
"#
        )
    );
    let status = on
        .run(&["status", "--agent", "codex", "--format", "json"])
        .await;
    assert_eq!(
        status.stdout,
        format!(
            r#"[
  {{
    "agent": "codex",
    "event": "SessionStart",
    "matcher": "startup",
    "commands": [
      "/home/me/.local/bin/notes guide --hook"
    ],
    "state": "missing",
    "file": "{codex}",
    "notes": [
      "Run notes hooks install --agent codex to add it."
    ]
  }}
]
"#
        )
    );
    let none = on
        .rows_with(&["status", "--agent", "codex"], Options::hooks([]))
        .await;
    assert_eq!(none, Vec::<Value>::new());
}

#[tokio::test]
async fn a_kept_or_removed_row_repeats_the_recorded_commands() {
    let on = machine(&["claude"]);
    on.run(&["install"]).await;
    let rows = on
        .rows_with(&["uninstall"], Options::program("/opt/notes"))
        .await;
    assert_eq!(
        rows,
        [json!({
            "agent": "claude",
            "event": "SessionStart",
            "matcher": "startup",
            "commands": ["/home/me/.local/bin/notes guide --hook"],
            "file": on.claude,
            "change": "removed",
        })]
    );
}

#[tokio::test]
async fn text_escapes_the_control_characters_a_line_repeats() {
    let on = machine(&["claude"]);
    let hook = AgentHook::matching(AgentHookFilteredEvent::PreToolUse, "[bold]\u{1b}", ["a\nb"]);
    let options = || Options::hooks([hook.clone()]);
    let claude = on.claude.display();
    assert_eq!(
        on.run_with(&["install"], options()).await.stdout,
        format!("Added the PreToolUse ([bold]\\u001b) hook to {claude} for claude.\n")
    );
    assert_eq!(
        on.run_with(&["status", "--agent", "claude"], options())
            .await
            .stdout,
        format!(
            "PreToolUse ([bold]\\u001b) for claude: current\n  file     {claude}\n  command  /home/me/.local/bin/notes 'a\\u000ab'\n"
        )
    );
}

#[tokio::test]
async fn each_write_and_removal_is_recorded_once() {
    let on = machine(&["claude"]);
    let (claude, record) = (on.claude.display(), on.record("claude"));
    let record = record.display();
    let argv = ["install", "--agent", "claude", "-v"];
    assert_eq!(
        on.run_with(&argv, Options::hooks([guide(), stop()]))
            .await
            .stderr,
        format!(
            "› File written. path={record}\n› File written. path={claude}\n› File written. path={record}\n{SESSION}"
        )
    );
    assert_eq!(
        on.run(&["uninstall", "-v"]).await.stderr,
        format!("› File written. path={claude}\n› File removed. path={record}\n")
    );
}

// The record's directory is named by XDG_STATE_HOME's bytes, so one profile's uninstall never
// reads another's record.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn an_uninstall_reads_the_record_under_the_state_folder_the_variable_names() {
    use crate::native_pair::pair;

    let on = machine(&[]);
    let (selected, spelled) = pair(&on.home, "state");
    let (claude, other) = (on.home.join("claude"), on.home.join("other"));
    fs::create_dir(&claude).unwrap();
    fs::create_dir(&other).unwrap();
    let profile = |state: &Path, config: &Path| {
        Options::env("XDG_STATE_HOME", state).and_env("CLAUDE_CONFIG_DIR", config)
    };
    let installed = on
        .run_with(&["install", "--agent", "claude"], profile(&spelled, &other))
        .await;
    assert_eq!(installed.code, 0, "{}", installed.stderr);
    let record = spelled.join("notes/installation/agent-hooks.claude.json");
    let kept = (text(&other.join("settings.json")), text(&record));

    // Nothing is installed for the selected profile.
    let nothing = on
        .run_with(
            &["uninstall", "--agent", "claude"],
            profile(&selected, &claude),
        )
        .await;
    assert_eq!(nothing.code, 0, "{}", nothing.stderr);
    assert_eq!(
        (text(&other.join("settings.json")), text(&record)),
        kept,
        "{}",
        nothing.stdout
    );

    for child in ["install", "uninstall"] {
        let ran = on
            .run_with(&[child, "--agent", "claude"], profile(&selected, &claude))
            .await;
        assert_eq!(ran.code, 0, "{}", ran.stderr);
        assert_eq!(
            selected
                .join("notes/installation/agent-hooks.claude.json")
                .exists(),
            child == "install"
        );
        assert_eq!((text(&other.join("settings.json")), text(&record)), kept);
    }
}

/// A program path whose folder's name ends in byte 0xFD.
fn native_program() -> OsString {
    OsString::from_vec(b"/opt/bin-\xfd/notes".to_vec())
}

#[tokio::test]
async fn an_install_refuses_a_program_path_outside_utf8_before_it_writes() {
    let on = both();
    let before = on.snapshot();
    assert_eq!(
        on.run_with(&["install"], Options::program(native_program()))
            .await,
        ran(
            1,
            "",
            "notes cannot write the command that starts it, because the path of its program, /opt/bin-\\xFD/notes, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.\n"
        )
    );
    assert_eq!(on.snapshot(), before);
}

#[tokio::test]
async fn a_program_path_that_holds_a_literal_replacement_character_installs() {
    let on = machine(&["claude"]);
    let options = || Options::program("/opt/bin-\u{fffd}/notes");
    let rows = on.rows_with(&["install"], options()).await;
    assert_eq!(member(&rows, "change"), ["added"]);
    assert_eq!(
        read(&on.claude)["hooks"]["SessionStart"][0]["hooks"][0]["command"],
        "'/opt/bin-\u{fffd}/notes' guide --hook"
    );
    // The entry runs the folder its text names, not this program, whose path has no text.
    let rows = on
        .rows_with(&["status", "--agent", "claude"], options())
        .await;
    assert_eq!(member(&rows, "state"), ["current"]);
    let rows = on
        .rows_with(
            &["status", "--agent", "claude"],
            Options::program(native_program()),
        )
        .await;
    assert_eq!(member(&rows, "state"), ["stale"]);
}
