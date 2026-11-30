//! Nushell cases from v0.20.0:packages/plugins/tests/completion-shells.test.ts.

use std::process::Command;

use crate::cases::{list, names, unchanged};
use crate::shell_session::{Sandbox, Shell};

pub fn run() {
    literals();
    spans_and_groups();
    words_at_the_cursor();
    extern_arguments();
    global_completer();
    native_file_completion();
}

fn nu(test: &Sandbox, code: &str) -> String {
    let mut command = Command::new("nu");
    command.args(["--no-config-file", "-c", code]);
    let result = test.run(command);
    assert!(
        result.status.success() && result.stderr.is_empty(),
        "nu {code:?}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout).unwrap()
}

fn literals() {
    let test = Sandbox::new("kit");
    let mut session = test.open(Shell::Nu);
    for value in ["true", "false", "null"] {
        let typed = &value[..3];
        let result = session.complete(&format!("kit odd words {typed}"));
        let inserted = result
            .line
            .strip_prefix("kit odd words ")
            .unwrap()
            .trim_end();
        assert_eq!(inserted, format!("`{value}`"), "{result:?}");
        let output = nu(
            &test,
            &format!("def probe [...a: string] {{ $a | to json -r }}; probe {inserted}"),
        );
        assert_eq!(output.trim_end(), format!(r#"["{value}"]"#));
    }
    list(
        &session.complete("kit keys "),
        &[
            "plain",
            "`$(touch sentinel)`",
            r#""`touch sentinel`""#,
            "`;touch sentinel`",
        ],
    );
    for typed in [
        r#"kit "$(touch sentinel)" "#,
        "kit $(touch sentinel) ",
        "kit keys `touch sentinel` ",
    ] {
        unchanged(&mut session, typed);
    }
    for (typed, value) in [("p", r"`p\q`"), ("r", r"`r\:s`")] {
        session.inserts(
            &format!("kit odd values {typed}"),
            &format!("kit odd values {value}"),
        );
    }
    let result = session.complete("kit odd ");
    list(&result, &["colon", "values", "words"]);
    assert!(result.listing.contains(r"One: two \ three."), "{result:?}");
    session.inserts("kit odd c", "kit odd colon");

    test.files(&["a.json"]);
    for typed in ["~", "*.json"] {
        session.complete(&format!("kit keys '{typed}' "));
        assert_eq!(test.requests().last().unwrap(), &["keys", typed, ""]);
    }
    session.complete("kit paths --field r'a b' --fo");
    assert_eq!(
        test.requests().last().unwrap(),
        &["paths", "--field", "ra b", "--fo"]
    );
    assert!(!test.cwd.join("sentinel").exists());
}

fn spans_and_groups() {
    let test = Sandbox::new("kit");
    let mut session = test.open(Shell::Nu);
    for value in [
        "`a b`",
        r#"`a "b' \ c`"#,
        r#""a`b c""#,
        r#""a\"b c""#,
        r#""a`\"b c""#,
        "r#'a b'#",
        "r##'a 'b'# c'##",
        "(whoami)",
        "{a: 1}",
        "(echo (whoami))",
        "report(1).json",
        r#"$"x(echo " b ")""#,
        "[b c]",
        r#"$"x(^touch "sentinel")""#,
        r#""a|b;c""#,
        r#""$(touch sentinel)""#,
    ] {
        let typed = format!("kit paths --field {value} --fo");
        session.inserts(&typed, &format!("{typed}rmat"));
    }
    for typed in [
        r#"kit paths --field="a b" --fo"#,
        "kit paths --field='a b' --fo",
        "kit paths --field foo'b c' --fo",
    ] {
        session.inserts(typed, &format!("{typed}rmat"));
    }
    for typed in [
        "kit paths --field `a b --fo",
        "kit paths --field='a b --fo",
        "kit paths --field r#'a b --fo",
        "kit paths --field r##'a b'# --fo",
        r#"kit paths --field $"x(echo " b --fo"#,
        r#"kit "pa"#,
        r#"kit paths "--fo"#,
        "kit paths '--fo",
        "kit paths `--fo",
        "kit paths [b c",
        "kit paths [b --fo",
    ] {
        let before = test.requests().len();
        unchanged(&mut session, typed);
        assert_eq!(test.requests().len(), before, "{typed}");
    }
    for (typed, expected) in [
        ("echo x | kit ke", "echo x | kit keys"),
        ("echo x; kit ke", "echo x; kit keys"),
        ("do { kit ke", "do { kit keys"),
        ("let a = (kit ke", "let a = (kit keys"),
        ("echo x | kit paths --fo", "echo x | kit paths --format"),
        (r#"echo "a|b; (c" | kit ke"#, r#"echo "a|b; (c" | kit keys"#),
        ("let a = [(kit ke", "let a = [(kit keys"),
        ("echo [x (kit paths --fo", "echo [x (kit paths --format"),
        ("let a = {k: (kit ke", "let a = {k: (kit keys"),
    ] {
        session.inserts(typed, expected);
    }
    assert!(!test.cwd.join("sentinel").exists());
}

/// Runs the script's word reader directly for multiline input and exact token boundaries.
fn words_at_the_cursor() {
    let test = Sandbox::new("kit");
    let script = test.printed(Shell::Nu);
    let script = serde_json::to_string(script.to_str().unwrap()).unwrap();
    let cases: &[(&str, &[&str])] = &[
        ("echo x\nkit ke", &["ke"]),
        ("echo x\r\nkit ke", &["ke"]),
        (
            "kit paths --field (whoami) --fo",
            &["paths", "--field", "(whoami)", "--fo"],
        ),
        (
            "kit paths --field report(1).json --fo",
            &["paths", "--field", "report(1).json", "--fo"],
        ),
        ("kit a (echo x | kit b", &["b"]),
        (
            r#"kit a $"x(echo " b ")" --fo"#,
            &["a", r#"x(echo " b ")"#, "--fo"],
        ),
        (
            r#"kit a $"x(echo "b")" --fo"#,
            &["a", r#"x(echo "b")"#, "--fo"],
        ),
        (r#"kit a $"abc" --fo"#, &["a", "abc", "--fo"]),
        ("kit a $'a(b)c' --fo", &["a", "a(b)c", "--fo"]),
        (r#"kit a $"x\(b" --fo"#, &["a", r"x\(b", "--fo"]),
        (
            r#"kit a $"x(echo (echo " b "))" --fo"#,
            &["a", r#"x(echo (echo " b "))"#, "--fo"],
        ),
        (
            r#"kit a $"x(echo (echo a) " b ")" --fo"#,
            &["a", r#"x(echo (echo a) " b ")"#, "--fo"],
        ),
        (
            r#"kit a $"x(echo `a " b`)" --fo"#,
            &["a", r#"x(echo `a " b`)"#, "--fo"],
        ),
        (
            r#"kit a $"x(echo $"y(echo " b ")")" --fo"#,
            &["a", r#"x(echo $"y(echo " b ")")"#, "--fo"],
        ),
        (
            "kit a $'x(echo ' b ')' --fo",
            &["a", "x(echo ' b ')", "--fo"],
        ),
        (
            r"kit a $'x\(echo ' b ')' --fo",
            &["a", r"x\(echo ' b ')", "--fo"],
        ),
        (r"kit a $'x\' --fo", &["a", "x\\", "--fo"]),
        ("kit a [b c] --fo", &["a", "[b c]", "--fo"]),
        (r#"kit a [b " c "] --fo"#, &["a", r#"[b " c "]"#, "--fo"]),
        (
            "kit a report[b c].json --fo",
            &["a", "report[b c].json", "--fo"],
        ),
        ("kit a b] --fo", &["a", "b]", "--fo"]),
    ];
    for (line, words) in cases {
        let input = serde_json::to_string(line).unwrap();
        let result = nu(
            &test,
            &format!("source {script}; __kit_words {input} | get word | to json -r"),
        );
        assert_eq!(
            result.trim_end(),
            serde_json::to_string(words).unwrap(),
            "{line:?}"
        );
    }
}

fn extern_arguments() {
    let test = Sandbox::new("kit");
    test.files(&["a.txt", "b.txt"]);
    // The sandbox adds only kit to PATH, so printf resolves to the system program.
    std::fs::write(
        test.cwd.join("printf.nu"),
        loomcli_plugins::completion::test_support::nu_script("printf"),
    )
    .unwrap();
    let call = "printf '<%s>' *.txt '*.txt' ~ 1 --x=y (echo z)";
    let expected = format!(
        "<a.txt><b.txt><*.txt><{}><1><--x=y><z>",
        test.home.display()
    );
    assert_eq!(nu(&test, call), expected);
    assert_eq!(nu(&test, &format!("source ./printf.nu; {call}")), expected);
}

fn global_completer() {
    let test = Sandbox::new("kit");
    let script = test.printed(Shell::Nu);
    let script = serde_json::to_string(script.to_str().unwrap()).unwrap();
    let output = nu(
        &test,
        &format!(
            "$env.config.completions.external.completer = {{|words| $words }}; \
             source {script}; do $env.config.completions.external.completer [another-command partial] | to json -r"
        ),
    );
    assert_eq!(output.trim_end(), r#"["another-command","partial"]"#);
}

fn native_file_completion() {
    let test = Sandbox::new("kit");
    test.files(&[
        "A.JSON",
        "alpha.json",
        "notes.txt",
        "one.csv",
        "x.tar.gz",
        "docs/",
    ]);
    let mut session = test.open(Shell::Nu);
    let every = [
        "A.JSON",
        "alpha.json",
        "docs",
        "notes.txt",
        "one.csv",
        "x.tar.gz",
    ];
    for typed in ["kit scan --config ", "kit scan --into ", "kit scan "] {
        names(&session.complete(typed), &every);
    }
    for typed in [
        "kit scan --config=",
        "kit scan --into=",
        "kit scan --config=a",
        "kit scan -pa",
        "kit scan -vpa",
        "kit scan -da",
        "kit scan --path=a",
    ] {
        unchanged(&mut session, typed);
    }
    session.inserts("kit scan --config x", "kit scan --config x.tar.gz");

    let test = Sandbox::new("kit");
    test.files(&["-palpha.json"]);
    test.open(Shell::Nu)
        .inserts("kit scan -pa", "kit scan `-palpha.json`");
}
