//! The bytes `hooks install` and `hooks uninstall` leave in an agent's file
//! (docs/core/installation-record.md#installed-files, JSON entries, The text), ported from
//! `json-text.test.ts`. Each case spells the whole file before and after, so a byte outside the
//! changed array that moves fails it.
//!
//! - Adding. After the last item in the file's indentation and line break, in an empty array or
//!   object, and with each missing member created last. A repeated member is read at its last place.
//! - Replacing. Each item equal to the recorded one, where it stands.
//! - Removing. The first, a middle, and the last item with its comma and the space beside it, every
//!   equal item, and the whole file back.

use std::fs;

use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent};

use crate::agent_hooks_support::{Machine, Options, machine, text};

/// The entry of a hook at `Stop` that runs `notes <word>`, on one line.
fn entry(word: &str) -> String {
    format!(r#"{{"hooks":[{{"type":"command","command":"notes {word}"}}]}}"#)
}

fn options(word: &str) -> Options {
    Options {
        program: vec!["notes".into()],
        ..Options::hooks([AgentHook::new(AgentHookEvent::Stop, [word])])
    }
}

/// A machine whose Claude Code settings are `before`.
fn holding(before: &str) -> Machine {
    let on = machine(&["claude"]);
    fs::write(&on.claude, before).unwrap();
    on
}

async fn installed(before: &str) -> String {
    let on = holding(before);
    let outcome = on.run_with(&["install"], options("x")).await;
    assert_eq!(outcome.code, 0, "{}", outcome.stderr);
    text(&on.claude)
}

#[tokio::test]
async fn an_added_item_follows_the_last_one_indented_as_the_file_is() {
    for indent in ["\t".to_owned(), "    ".to_owned(), " ".repeat(12)] {
        let i = |depth: usize| indent.repeat(depth);
        let before = format!(
            "{{\n{}\"hooks\": {{\n{}\"Stop\": [\n{}1\n{}]\n{}}}\n}}",
            i(1),
            i(2),
            i(3),
            i(2),
            i(1)
        );
        assert_eq!(
            installed(&before).await,
            format!(
                "{{\n{}\"hooks\": {{\n{}\"Stop\": [\n{}1,\n{}{{\n{}\"hooks\": [\n{}{{\n{}\"type\": \"command\",\n{}\"command\": \"notes x\"\n{}}}\n{}]\n{}}}\n{}]\n{}}}\n}}",
                i(1),
                i(2),
                i(3),
                i(3),
                i(4),
                i(5),
                i(6),
                i(6),
                i(5),
                i(4),
                i(3),
                i(2),
                i(1)
            ),
            "{indent:?}"
        );
    }
}

/// The added entry at the depth of an event's array, in two spaces.
const ADDED: &str = r#"{
        "hooks": [
          {
            "type": "command",
            "command": "notes x"
          }
        ]
      }"#;

#[tokio::test]
async fn each_place_an_item_is_added_keeps_every_other_byte() {
    for (case, before, after) in [
        (
            "a file on one line",
            r#"{"hooks":{"Stop":[{"one":1.0}],"x":"é"}}"#,
            format!(
                r#"{{"hooks":{{"Stop":[{{"one":1.0}},{}      {ADDED}],"x":"é"}}}}"#,
                "\n"
            ),
        ),
        (
            "an empty array",
            "{\n  \"hooks\": {\n    \"Stop\": [ ]\n  }\n}\n",
            format!("{{\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}\n"),
        ),
        (
            "no hooks member",
            "{\n  \"model\": \"x\"\n}\n",
            format!(
                "{{\n  \"model\": \"x\",\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}\n"
            ),
        ),
        (
            "no event member",
            "{\n  \"hooks\": {\n    \"Other\": []\n  }\n}\n",
            format!(
                "{{\n  \"hooks\": {{\n    \"Other\": [],\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}\n"
            ),
        ),
        (
            "an empty file object",
            "{}\n",
            format!("{{\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}\n"),
        ),
        (
            "an empty hooks object",
            "{\n  \"hooks\": {}\n}\n",
            format!("{{\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}\n"),
        ),
        (
            "a repeated member, read at its last place",
            r#"{"hooks":{"Stop":[1],"Stop":[2]}}"#,
            format!(
                r#"{{"hooks":{{"Stop":[1],"Stop":[2,{}      {ADDED}]}}}}"#,
                "\n"
            ),
        ),
        (
            "an escaped member name",
            r#"{"hooks":{"\u0053top":[2]}}"#,
            format!(r#"{{"hooks":{{"\u0053top":[2,{}      {ADDED}]}}}}"#, "\n"),
        ),
        (
            "brackets inside strings and items",
            r#"{"]":"[","hooks":{"Stop":["]",{"a":[2,"}"]}]}}"#,
            format!(
                r#"{{"]":"[","hooks":{{"Stop":["]",{{"a":[2,"}}"]}},{}      {ADDED}]}}}}"#,
                "\n"
            ),
        ),
        (
            "a byte order mark",
            "\u{feff}{}",
            format!("\u{feff}{{\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}"),
        ),
    ] {
        assert_eq!(installed(before).await, after, "{case}");
    }
}

#[tokio::test]
async fn an_edits_lines_end_with_the_files_first_line_break() {
    for line_break in ["\r\n", "\r"] {
        let before = format!("{{{line_break}  \"hooks\": {{}}{line_break}}}");
        let after = format!("{{\n  \"hooks\": {{\n    \"Stop\": [\n      {ADDED}\n    ]\n  }}\n}}")
            .replace('\n', line_break);
        assert_eq!(installed(&before).await, after);
    }
}

#[tokio::test]
async fn every_edit_of_a_run_is_written_in_the_layout_of_the_file_as_found() {
    let on = holding(r#"{"hooks":{"SessionEnd":[1],"Stop":[2]}}"#);
    let hooks = [AgentHookEvent::SessionEnd, AgentHookEvent::Stop]
        .map(|event| AgentHook::new(event, ["x"]));
    let options = Options {
        program: vec!["notes".into()],
        ..Options::hooks(hooks)
    };
    on.run_with(&["install"], options).await;
    assert_eq!(
        text(&on.claude),
        format!(
            r#"{{"hooks":{{"SessionEnd":[1,{}      {ADDED}],"Stop":[2,{}      {ADDED}]}}}}"#,
            "\n", "\n"
        )
    );
}

/// A machine that recorded the hook `old` in a settings file that then reads `before`.
async fn recorded(before: &str) -> Machine {
    let on = holding("{}");
    on.run_with(&["install"], options("old")).await;
    fs::write(&on.claude, before).unwrap();
    on
}

#[tokio::test]
async fn each_item_equal_to_the_recorded_one_is_replaced_where_it_stands() {
    let old = entry("old");
    // Equal by members in any order.
    let turned = r#"{"hooks": [{"command": "notes old", "type": "command"}]}"#;
    let on = recorded(&format!(
        "{{\"hooks\":{{\"Stop\":[1, {old} ,2,{turned}]}}}}\n"
    ))
    .await;
    on.run_with(&["install"], options("x")).await;
    assert_eq!(
        text(&on.claude),
        format!("{{\"hooks\":{{\"Stop\":[1, {ADDED} ,2,{ADDED}]}}}}\n")
    );
}

#[tokio::test]
async fn an_item_is_removed_with_its_comma_and_the_space_beside_it() {
    let old = entry("old");
    let file = |items: &str| {
        format!("{{\n  \"hooks\": {{\n    \"Stop\": {items}\n  }},\n  \"x\": 1.0\n}}\n")
    };
    for (case, before, after) in [
        (
            "the first item",
            format!("[\n      {old},\n      2,\n      3\n    ]"),
            "[\n      2,\n      3\n    ]",
        ),
        (
            "an item between two",
            format!("[\n      1,\n      {old},\n      3\n    ]"),
            "[\n      1,\n      3\n    ]",
        ),
        (
            "the last item",
            format!("[\n      1,\n      2,\n      {old}\n    ]"),
            "[\n      1,\n      2\n    ]",
        ),
        (
            "every equal item",
            format!("[{old}, 1, {old}, {old}]"),
            "[1]",
        ),
        (
            "the only items",
            format!("[\n      {old},\n      {old}\n    ]"),
            "[]",
        ),
    ] {
        let on = recorded(&file(&before)).await;
        on.run_with(&["uninstall"], options("old")).await;
        assert_eq!(text(&on.claude), file(after), "{case}");
    }
}

#[tokio::test]
async fn numbers_are_equal_by_value() {
    let on = holding("{}");
    let hook = || {
        let hook = AgentHook::new(AgentHookEvent::Stop, ["x"]).timeout_seconds(10);
        Options {
            program: vec!["notes".into()],
            ..Options::hooks([hook])
        }
    };
    on.run_with(&["install"], hook()).await;
    let mine = r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"notes x","timeout":1.0e1}]}]}}"#;
    fs::write(&on.claude, mine).unwrap();
    let rows = on.rows_with(&["install"], hook()).await;
    assert_eq!(rows[0]["change"], "unchanged");
    assert_eq!(text(&on.claude), mine);
    on.run_with(&["uninstall"], hook()).await;
    assert_eq!(text(&on.claude), r#"{"hooks":{"Stop":[]}}"#);
}

#[tokio::test]
async fn an_items_text_is_escaped_as_json_stringify_escapes_it() {
    let on = holding("{}");
    let message = "\u{8}\u{c}\n\r\t\u{1f}\"\\/\u{7f}\u{2028}é😀";
    let hook = AgentHook::new(AgentHookEvent::Stop, ["x"]).status_message(message);
    on.run_with(&["install"], Options::hooks([hook])).await;
    assert!(
        text(&on.claude)
            .contains("\"statusMessage\": \"\\b\\f\\n\\r\\t\\u001f\\\"\\\\/\u{7f}\u{2028}é😀\"\n"),
        "{}",
        text(&on.claude)
    );
}
