//! The shared coverage from completion-shells.test.ts at v0.20.0.

use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;

use regex::{Captures, Regex};

use crate::shell_session::{Completed, Sandbox, Session, Shell, zsh_words};

const COMMANDS: &[&str] = &["cache", "completion", "keys", "paths"];

pub fn run(shell: Shell) {
    grammar(shell);
    if shell != Shell::Nu {
        unexpanded_words(shell);
    }
    file_fallback(shell);
    if shell != Shell::Nu {
        static_hints(shell);
        attached_file_values(shell);
        bare_leads(shell);
    }
    help(shell);
    installed(shell);
    named_completer(shell);
    match shell {
        Shell::Bash | Shell::BashCompletion(_) => bash_literals(shell),
        Shell::Zsh => zsh_lists_files(),
        Shell::Fish => fish_hides_control_characters(),
        Shell::Nu => crate::nu_cases::run(),
        Shell::Pwsh => powershell_reads_words(),
    }
    println!("{} completion passed", shell.title());
}

fn unquoted(word: &str) -> String {
    Regex::new(r"\\(.)|'([^']*)'")
        .unwrap()
        .replace_all(word, |caps: &Captures<'_>| {
            caps.get(1)
                .or_else(|| caps.get(2))
                .unwrap()
                .as_str()
                .to_owned()
        })
        .into_owned()
}

pub fn list(result: &Completed, expected: &[&str]) {
    assert_list(result.listed.clone(), expected, result);
}

fn assert_list(mut actual: Vec<String>, expected: &[&str], result: &Completed) {
    actual.sort_unstable();
    let mut expected = expected.to_vec();
    expected.sort_unstable();
    assert_eq!(actual, expected, "{result:?}");
}

pub fn names(result: &Completed, expected: &[&str]) {
    let actual = result
        .listed
        .iter()
        .flat_map(|word| word.split_whitespace())
        .map(|word| {
            let word = if word.starts_with("--") {
                word.split_once('=').map_or(word, |(_, name)| name)
            } else {
                word
            };
            word.trim_start_matches("./")
                .trim_end_matches('/')
                .to_owned()
        })
        .collect();
    assert_list(actual, expected, result);
}

pub fn unchanged(session: &mut Session<'_>, typed: &str) {
    let result = session.complete(typed);
    assert_eq!(result.line, typed, "{result:?}");
    list(&result, &[]);
}

fn grammar(shell: Shell) {
    let test = Sandbox::new("kit");
    test.files(&["alpha.json"]);
    let mut session = test.open(shell);
    session.inserts("kit ca", "kit cache");
    let quoted = match shell {
        Shell::Fish | Shell::Zsh => Some("'kit'"),
        Shell::Pwsh => Some("& 'kit'"),
        _ => None,
    };
    if let Some(program) = quoted {
        session.inserts(&format!("{program} ca"), &format!("{program} cache"));
    }
    list(
        &session.complete("kit paths -qf "),
        &["json", "jsonl", "table"],
    );
    for (typed, expected) in [
        ("kit paths -qft", "kit paths -qftable"),
        ("kit backups -v --verb", "kit backups -v --verbose"),
        ("kit stats depth m", "kit stats depth max"),
        ("kit stats depth max --fi", "kit stats depth max --file"),
    ] {
        session.inserts(typed, expected);
    }
    names(
        &session.complete("kit backups --backup="),
        &["none", "numbered", "simple"],
    );
    list(
        &session.complete("kit backups --backup "),
        &["disk", "tape"],
    );
    unchanged(&mut session, "kit -q paths -");
    unchanged(&mut session, "kit nope a");
    let before = test.requests().len();
    unchanged(&mut session, "kit keys \"a");
    assert_eq!(test.requests().len(), before);

    for callback in ["nonzero", "bad-directive"] {
        let mut failing = Sandbox::new("kit");
        failing.callback = Some(callback);
        failing.files(&["alpha.json"]);
        unchanged(&mut failing.open(shell), "kit --file a");
        // The callback ran and failed; the shell did not reject the line before asking.
        assert_eq!(failing.requests().last().unwrap(), &["--file", "a"]);
    }
}

fn unexpanded_words(shell: Shell) {
    let test = Sandbox::new("kit");
    let mut session = test.open(shell);
    for (typed, expected) in [
        ("$", "$(touch sentinel)"),
        ("`", "`touch sentinel`"),
        (";", ";touch sentinel"),
    ] {
        let typed = if shell == Shell::Pwsh {
            format!("'{typed}'")
        } else {
            format!("\\{typed}")
        };
        let completed = session.complete(&format!("kit keys {typed}"));
        let inserted = completed.line.strip_prefix("kit keys ").unwrap().trim_end();
        assert_ne!(inserted, expected);
        assert_eq!(unquoted(inserted), expected, "{completed:?}");
    }
    let words = session.complete("kit keys ");
    assert_list(
        words.listed.iter().map(|word| unquoted(word)).collect(),
        &[
            "plain",
            "$(touch sentinel)",
            "`touch sentinel`",
            ";touch sentinel",
        ],
        &words,
    );
    for typed in [
        "kit \"$(touch sentinel)\" ",
        "kit $(touch sentinel) ",
        "kit keys `touch sentinel` ",
    ] {
        unchanged(&mut session, typed);
    }
    if shell != Shell::Pwsh {
        for (typed, prefix) in [(r"\$", "$(touch sentinel)"), (r"a\ ", "a b")] {
            let completed = session.complete(&format!("kit odd values {typed}"));
            let inserted = completed
                .line
                .strip_prefix("kit odd values ")
                .unwrap()
                .trim_end();
            assert_ne!(inserted, prefix);
            assert_eq!(unquoted(inserted), prefix, "{completed:?}");
        }
    }
    for (typed, expected) in [("p", r"p\q"), ("r", r"r\:s")] {
        let completed = session.complete(&format!("kit odd values {typed}"));
        assert_eq!(
            unquoted(
                completed
                    .line
                    .strip_prefix("kit odd values ")
                    .unwrap()
                    .trim_end()
            ),
            expected,
            "{completed:?}"
        );
    }
    let descriptions = session.complete("kit odd ");
    list(&descriptions, &["colon", "values", "words"]);
    assert!(
        descriptions.listing.contains(r"One: two \ three."),
        "{descriptions:?}"
    );
    session.inserts("kit odd c", "kit odd colon");
    session.inserts(
        r#"kit paths --field "$(touch sentinel)" --fo"#,
        r#"kit paths --field "$(touch sentinel)" --format"#,
    );
    test.files(&["a.json"]);
    for word in ["~", "*.json"] {
        session.complete(&format!("kit keys '{word}' "));
        assert_eq!(test.requests().last().unwrap(), &["keys", word, ""]);
    }
    assert!(!test.cwd.join("sentinel").exists());
}

fn file_fallback(shell: Shell) {
    let test = Sandbox::new("kit");
    test.files(&["alpha.json", "doc-a.json", "doc-b.json"]);
    let mut session = test.open(shell);
    if shell == Shell::Pwsh {
        names(
            &session.complete("kit --file d"),
            &["doc-a.json", "doc-b.json"],
        );
    } else {
        session.inserts("kit --file d", "kit --file doc-");
    }
}

fn static_hints(shell: Shell) {
    let test = Sandbox::new("kit");
    test.files(&[
        "A.JSON",
        "alpha.json",
        "beta.json",
        "notes.txt",
        "one.csv",
        "two.csv",
        "x.tar.gz",
        "docs/",
        "more/",
    ]);
    let mut session = test.open(shell);
    for typed in ["kit scan --config ", "kit scan --config="] {
        names(
            &session.complete(typed),
            &["alpha.json", "beta.json", "docs", "more"],
        );
    }
    for typed in ["kit scan --into ", "kit scan --into="] {
        names(&session.complete(typed), &["docs", "more"]);
    }
    names(
        &session.complete("kit scan "),
        &["docs", "more", "one.csv", "two.csv"],
    );
    for (typed, expected) in [
        ("kit scan --config=a", "kit scan --config=alpha.json"),
        ("kit scan --into=d", "kit scan --into=docs/"),
        ("kit scan --config A", "kit scan --config A"),
        ("kit scan --into x", "kit scan --into x"),
        ("kit scan --into=x", "kit scan --into=x"),
        ("kit scan --config x", "kit scan --config x"),
        ("kit scan --config=x", "kit scan --config=x"),
        ("kit scan -id", "kit scan -idocs/"),
    ] {
        session.inserts(typed, expected);
    }
    let short = if shell == Shell::Pwsh {
        "kit scan '-calpha.json'"
    } else {
        "kit scan -calpha.json"
    };
    session.inserts("kit scan -ca", short);
}

fn attached_file_values(shell: Shell) {
    let test = Sandbox::new("kit");
    test.files(&["alpha.json", "notes.txt", "docs/"]);
    let mut session = test.open(shell);
    for (typed, inserted) in [
        ("-pa", "-palpha.json"),
        ("-vpa", "-vpalpha.json"),
        ("-pn", "-pnotes.txt"),
        ("-pdo", "-pdocs/"),
        ("-da", "-dalpha.json"),
        ("-vda", "-vdalpha.json"),
        ("-p=a", "-p=alpha.json"),
        ("--path=a", "--path=alpha.json"),
        ("--data=n", "--data=notes.txt"),
    ] {
        let inserted =
            if shell == Shell::Pwsh && !inserted.starts_with("--") && inserted.contains('.') {
                format!("'{inserted}'")
            } else {
                inserted.to_owned()
            };
        session.inserts(
            &format!("kit scan {typed}"),
            &format!("kit scan {inserted}"),
        );
    }
    for typed in [
        "kit scan -p$(touch sentinel)/",
        "kit scan -vd$(touch sentinel)/",
    ] {
        assert!(session.complete(typed).line.starts_with(typed), "{typed}");
        assert!(!test.cwd.join("sentinel").exists());
    }
}

fn bare_leads(shell: Shell) {
    let test = Sandbox::new("kit");
    test.files(&[".hidden.json", "alpha.json"]);
    let mut session = test.open(shell);
    if !shell.is_bash() {
        for (typed, expected) in [
            ("kit scan --path=", "kit scan --path=alpha.json"),
            ("kit scan --data=", "kit scan --data=alpha.json"),
            ("kit scan --path=a", "kit scan --path=alpha.json"),
            ("kit paths -- --x=", "kit paths -- --x=alpha.json"),
        ] {
            session.inserts(typed, expected);
        }
        for lead in ["-p=", "-vp="] {
            let word = format!("{lead}alpha.json");
            let word = if shell == Shell::Pwsh {
                format!("'{word}'")
            } else {
                word
            };
            session.inserts(&format!("kit scan {lead}"), &format!("kit scan {word}"));
        }
    }
    unchanged(&mut session, "kit scan --label=");
    unchanged(&mut session, "kit scan -l=");
    if matches!(shell, Shell::Zsh | Shell::Pwsh) {
        unchanged(&mut session, "kit paths -- --x$(touch sentinel)=");
        if shell == Shell::Zsh {
            unchanged(&mut session, "kit paths -- --x`touch sentinel`=");
        }
        assert!(!test.cwd.join("sentinel").exists());
    }
}

fn help(shell: Shell) {
    let test = Sandbox::new("app");
    let mut session = test.open(shell);
    session.inserts("app help ta", "app help task");
    names(&session.complete("app help t"), &["task", "team"]);
    names(&session.complete("app help task sh"), &["shelve", "show"]);
    session.inserts("app help task shel", "app help task shelve");
}

fn installed(shell: Shell) {
    let test = Sandbox::new("kit");
    test.install(shell);
    installed_commands(&test, shell);
    if shell != Shell::Zsh {
        return;
    }
    for name in ["files", "describe"] {
        let other = Sandbox::new(name);
        other.files(&["alpha.json"]);
        other.install(shell);
        let mut session = other.open_installed(shell);
        names(&session.complete(&format!("{name} ")), COMMANDS);
        session.inserts("ls alp", "ls alpha.json");
    }

    let zshrc = test.home.join(".zshrc");
    let line = fs::read_to_string(&zshrc).unwrap();
    let compinit = "autoload -Uz compinit\ncompinit\n";
    fs::write(&zshrc, format!("{compinit}{line}{compinit}")).unwrap();
    installed_commands(&test, shell);

    fs::write(&zshrc, format!("{line}{compinit}")).unwrap();
    for _ in 0..2 {
        installed_commands(&test, shell);
        assert!(test.home.join(".zcompdump").is_file());
    }

    let insecure = Sandbox::new("kit");
    let folder = insecure.home.join("site-functions");
    fs::create_dir(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o777)).unwrap();
    let audited = insecure.zsh(&[
        "-f",
        "-c",
        "fpath=(\"$1\" $fpath); autoload -Uz compaudit; compaudit",
        "zsh",
        folder.to_str().unwrap(),
    ]);
    assert!(
        String::from_utf8_lossy(&audited.stdout).contains(folder.to_str().unwrap()),
        "{audited:?}"
    );
    let zshrc = insecure.home.join(".zshrc");
    fs::write(&zshrc, format!("fpath=('{}' $fpath)\n", folder.display())).unwrap();
    insecure.install(shell);
    installed_commands(&insecure, shell);

    let grouped = Sandbox::new("kit");
    let mut install = Command::new("sh");
    install.args(["-c", "umask 002; exec kit completion install zsh"]);
    let result = grouped.run(install);
    assert!(result.status.success(), "{result:?}");
    let zshrc = grouped.home.join(".zshrc");
    let content = fs::read_to_string(&zshrc).unwrap();
    fs::write(&zshrc, format!("{content}{compinit}")).unwrap();
    installed_commands(&grouped, shell);

    harness_audit_drops_an_insecure_system_fpath_folder(compinit);
}

/// A self-test of the harness, not of Loom: the session's `fpath` audit (`secure_zsh_fpath`, as the
/// reference's `secureFpath` in `scripts/test-shell.ts`) drops a system folder `compaudit` judges
/// insecure, as on GitHub's Ubuntu runner, so a plain `compinit` asks nothing.
fn harness_audit_drops_an_insecure_system_fpath_folder(compinit: &str) {
    let mut test = Sandbox::new("kit");
    let system = test.home.join("system-zsh");
    let vendor = system.join("vendor-completions");
    fs::create_dir_all(&vendor).unwrap();
    fs::set_permissions(&system, fs::Permissions::from_mode(0o777)).unwrap();

    let default = test.zsh(&["-f", "-c", r#"print -rn -- "$FPATH""#]);
    assert!(default.status.success(), "{default:?}");
    let mut fpath = vendor.into_os_string();
    fpath.push(":");
    fpath.push(OsString::from_vec(default.stdout));
    test.default_zsh_fpath = Some(fpath);

    fs::write(test.home.join(".zshrc"), compinit).unwrap();
    test.install(Shell::Zsh);
    installed_commands(&test, Shell::Zsh);
}

fn installed_commands(test: &Sandbox, shell: Shell) {
    let mut session = test.open_installed(shell);
    assert!(!session.startup.contains('?'), "{}", session.startup);
    names(&session.complete("kit "), COMMANDS);
}

fn named_completer(shell: Shell) {
    let test = Sandbox::new("kit").with_fixture("dynamic");
    test.files(&["q-local.json", "task-1-local.json"]);
    test.install(shell);
    let mut session = test.open_installed(shell);
    for line in ["kit task --id ", "kit task --id=", "kit task "] {
        let result = session.complete(line);
        names(&result, &["task-1", "task-2", "zeta"]);
        for description in ["Fix the build.", "Write the docs."] {
            assert!(result.listing.contains(description), "{line:?}: {result:?}");
        }
    }
    names(
        &session.complete("kit task --id=task-"),
        &["task-1", "task-2"],
    );
    session.inserts("kit task --id=ze", "kit task --id=zeta");
    let typed = "kit task --id task-1";
    if cfg!(target_os = "linux") && shell.is_bash() {
        let result = session.complete(typed);
        assert_eq!(result.line, "kit task --id task-1 ", "{result:?}");
    } else {
        session.inserts(typed, typed);
    }
    let result = session.complete("kit task --id q");
    assert_eq!(result.line.trim_end(), "kit task --id q", "{result:?}");
    assert!(result.listed.is_empty(), "{result:?}");
}

fn bash_literals(shell: Shell) {
    let test = Sandbox::new("kit");
    let mut session = test.open(shell);
    for typed in [
        "kit --file $((x[$(touch sentinel)]))/",
        "kit --file ${HOME[$(touch sentinel)]}/",
    ] {
        unchanged(&mut session, typed);
    }
    assert!(
        session
            .complete("kit --file $HOME/")
            .line
            .starts_with("kit --file $HOME/")
    );
    for (typed, expected) in [("a=", r"a=\~root"), ("x", r"x:\~root"), ("b", r"b=\~root")] {
        session.inserts(
            &format!("kit odd values {typed}"),
            &format!("kit odd values {expected}"),
        );
    }
    assert!(!test.cwd.join("sentinel").exists());
}

fn fish_hides_control_characters() {
    let test = Sandbox::new("kit");
    test.files(&["ok.json", "tab\tname.json"]);
    list(
        &test.open(Shell::Fish).complete("kit scan --config "),
        &["ok.json"],
    );
}

fn powershell_reads_words() {
    let shell = Shell::Pwsh;
    let test = Sandbox::new("kit");
    test.cmd_file();
    let mut session = test.open(shell);
    for typed in [
        "kit $(New-Item sentinel) ",
        "kit \"$(New-Item sentinel)\" ",
        "kit.cmd keys ",
    ] {
        unchanged(&mut session, typed);
    }
    for (typed, expected) in [
        (
            "kit paths --field $(New-Item sentinel) --fo",
            "kit paths --field $(New-Item sentinel) --format ",
        ),
        ("kit quotes '$(New'", "kit quotes '$(New-Item sentinel)' "),
        ("kit quotes it", "kit quotes 'it’’s' "),
        (
            r#"kit paths --field '' --field 'a"b c' --fo"#,
            r#"kit paths --field '' --field 'a"b c' --format "#,
        ),
        ("kit pa", "kit paths "),
    ] {
        assert_eq!(session.complete(typed).line, expected, "{typed}");
    }
    list(
        &session.complete("kit quotes "),
        &["'$(New-Item sentinel)'", "'it’’s'"],
    );
    assert!(!test.cwd.join("sentinel").exists());

    let mut legacy = Sandbox::new("kit");
    legacy
        .before
        .push("$PSNativeCommandArgumentPassing = 'Legacy'".into());
    let mut session = legacy.open(shell);
    let words = session.complete("kit keys ");
    assert_list(
        words.listed.iter().map(|word| unquoted(word)).collect(),
        &[
            "plain",
            "$(touch sentinel)",
            "`touch sentinel`",
            ";touch sentinel",
        ],
        &words,
    );
    session.inserts(
        r#"kit paths --field '' --field 'a"b c\' --fo"#,
        r#"kit paths --field '' --field 'a"b c\' --format"#,
    );
    drop(session);

    let dots = Sandbox::new("kit");
    dots.files(&[
        ".journal.json",
        "alpha.json",
        "notes.txt",
        "x.tar.gz",
        "v1.d/",
        "notes. january.txt",
        "beta. one.json",
        "v2. d/",
    ]);
    let mut session = dots.open(shell);
    for (typed, expected) in [
        ("-pnotes.", "-pnotes'.txt'"),
        ("-palpha.j", "-palpha'.json'"),
        ("-px.tar.", "-px'.tar.gz'"),
        ("-p./no", "-p'./notes.txt'"),
        ("-calpha.", "-calpha'.json'"),
        ("-calpha.j", "-calpha'.json'"),
        ("-iv1.", "-iv1'.d/'"),
        ("-c .j", "-c .journal.json"),
        ("-pnotes.` j", "-pnotes'. january.txt'"),
        ("-cbeta.` o", "-cbeta'. one.json'"),
        ("-iv2.` d", "-iv2'. d/'"),
    ] {
        let test = if ["-pnotes.", "-p./no"].contains(&typed) {
            // These cases each require a sole match. The escaped-space fixture has its own files.
            let isolated = Sandbox::new("kit");
            isolated.files(&["notes.txt"]);
            isolated.open(shell).complete(&format!("kit scan {typed}"))
        } else {
            session.complete(&format!("kit scan {typed}"))
        };
        assert_eq!(
            test.line.trim_end(),
            format!("kit scan {expected}"),
            "{typed}: {test:?}"
        );
    }
    for typed in [
        "-p$(touch sentinel).",
        "-pnotes.$(touch sentinel).",
        "-pnotes.` $(touch sentinel)x",
        "-pnotes.` j$(touch sentinel)/",
    ] {
        let line = format!("kit scan {typed}");
        assert!(session.complete(&line).line.starts_with(&line), "{line}");
        assert!(!dots.cwd.join("sentinel").exists());
    }
}

fn zsh_lists_files() {
    let shell = Shell::Zsh;
    let mut test = Sandbox::new("kit");
    test.before.extend([
        "HOME=$PWD/home".into(),
        "zsh_directory_name() { touch sentinel; return 1; }".into(),
    ]);
    test.files(&[
        ".hidden.json",
        "alpha.json",
        "docs/a.json",
        "docs/b.csv",
        "docs/inner/",
        "empty/",
        "home/h.json",
        "home/idir/",
        "spaced/my dir/c.json",
    ]);
    let mut session = test.open(shell);
    for lead in [
        "kit --file ",
        "kit scan --config ",
        "kit scan --config=",
        "kit scan -c",
        "kit scan --into ",
        "kit scan --into=",
        "kit scan -i",
    ] {
        for folder in [
            "$(touch sentinel)/",
            "`touch sentinel`/",
            "${HOME[$(touch sentinel)]}/",
            "$((x[$(touch sentinel)]))/",
            "x(e:'touch sentinel':)/",
            "*(e:'touch sentinel':)",
            "=(touch sentinel)/",
            "~/$(touch sentinel)/",
            "~[x]/",
        ] {
            let typed = format!("{lead}{folder}");
            let result = session.complete(&typed);
            assert!(result.line.starts_with(&typed), "{result:?}");
            assert!(!test.cwd.join("sentinel").exists(), "{typed}");
        }
    }
    for (typed, expected) in [
        ("kit --file docs/", &["a.json", "b.csv", "inner"][..]),
        ("kit scan --config docs/", &["a.json", "inner"]),
        ("kit --file ~/", &["h.json", "idir"]),
        (
            "kit scan --config ",
            &["alpha.json", "docs", "empty", "home", "spaced"],
        ),
    ] {
        names(&session.complete(typed), expected);
    }
    for (typed, expected) in [
        ("--config ./docs/a", "--config ./docs/a.json"),
        ("--config docs/inner/../a", "--config docs/inner/../a.json"),
        ("--config=docs/a", "--config=docs/a.json"),
        ("-cdocs/a", "-cdocs/a.json"),
        ("--into=docs/i", "--into=docs/inner/"),
        ("-idocs/i", "-idocs/inner/"),
        ("--config ~/h", "--config ~/h.json"),
        ("--into ~/", "--into ~/idir/"),
        ("--into docs/", "--into docs/inner/"),
        ("--config .", "--config .hidden.json"),
        (r"--config spaced/my\ d", r"--config spaced/my\ dir/"),
        (
            r"--config spaced/my\ dir/",
            r"--config spaced/my\ dir/c.json",
        ),
    ] {
        session.inserts(
            &format!("kit scan {typed}"),
            &format!("kit scan {expected}"),
        );
    }
    session.inserts("kit --file docs/b", "kit --file docs/b.csv");
    assert_eq!(
        session.complete("kit scan --into=docs/i").line,
        "kit scan --into=docs/inner/"
    );
    assert_eq!(
        session.complete("kit scan --config=docs/a").line,
        "kit scan --config=docs/a.json "
    );
    let absolute = format!("kit scan --config {}/docs/a", test.cwd.display());
    session.inserts(&absolute, &format!("{absolute}.json"));
    for typed in [
        "kit scan --into $HOME/",
        "kit scan --config empty/",
        "kit --file empty/",
        "kit scan --into empty/",
        "kit scan --config missing/",
        "kit --file missing/a",
        "kit scan --into=missing/",
    ] {
        unchanged(&mut session, typed);
    }

    let mut styles = Sandbox::new("kit");
    styles.before.extend([
        "zstyle ':completion:*' matcher-list 'm:{a-z}={A-Z}'".into(),
        "zstyle ':completion:*:descriptions' format 'heading:%d'".into(),
    ]);
    styles.files(&["Docs/Readme.json", "More/", "Notes.json", "Notes.csv"]);
    let mut session = styles.open(shell);
    for (typed, expected) in [
        ("kit scan --config doc", "kit scan --config Docs/"),
        ("kit scan --config=doc", "kit scan --config=Docs/"),
        ("kit --file doc", "kit --file Docs/"),
        ("kit scan --into doc", "kit scan --into Docs/"),
        ("kit scan --into=doc", "kit scan --into=Docs/"),
        (
            "kit scan --config Docs/r",
            "kit scan --config Docs/Readme.json",
        ),
        ("kit scan --config n", "kit scan --config Notes.json"),
    ] {
        session.inserts(typed, expected);
    }
    for (typed, heading) in [
        ("kit scan --config ", "heading:file"),
        ("kit --file ", "heading:file"),
        ("kit scan --into ", "heading:directory"),
    ] {
        let result = session.complete(typed);
        assert!(result.listing.contains(heading), "{result:?}");
    }

    let sole = Sandbox::new("kit");
    sole.files(&["~lead.json"]);
    let mut session = sole.open(shell);
    for (typed, expected) in [
        ("kit --file ", "~lead.json"),
        ("kit scan --config ", "~lead.json"),
        ("kit scan --config=", "--config=~lead.json"),
        (r"kit scan -c\~", "-c~lead.json"),
    ] {
        let result = session.complete(typed);
        assert!(result.line.ends_with(r"\~lead.json "), "{result:?}");
        assert_eq!(zsh_words(&sole, &result.line).last().unwrap(), expected);
    }

    let multiple = Sandbox::new("kit");
    multiple.files(&["~lead.json", "~load.json", "=eq.json"]);
    let mut session = multiple.open(shell);
    for (typed, expected) in [
        (r"kit --file \~le", r"kit --file \~lead.json "),
        (r"kit scan --config \~lo", r"kit scan --config \~load.json "),
        (r"kit --file \=", r"kit --file \=eq.json "),
        (r"kit scan --config=\=", r"kit scan --config=\=eq.json "),
        (r"kit --file \~", r"kit --file \~l"),
        ("kit scan --config ", "kit scan --config \\"),
    ] {
        assert_eq!(session.complete(typed).line, expected, "{typed}");
    }
    for typed in ["kit scan --config \\", "kit --file \\"] {
        let result = session.complete(typed);
        assert_eq!(result.line, typed, "{result:?}");
        names(&result, &["=eq.json", "~lead.json", "~load.json"]);
    }

    let special = Sandbox::new("kit");
    let filenames = [
        "a b.json",
        "c*.json",
        "d[.json",
        "e(.json",
        "f#.json",
        "g!.json",
        "h$.json",
        "i;.json",
        "j'.json",
        "k\nl.json",
        "m~n.json",
        "o=p.json",
    ];
    let paths: Vec<_> = filenames
        .into_iter()
        .map(|name| format!("odd/{name}"))
        .collect();
    special.files(&paths.iter().map(String::as_str).collect::<Vec<_>>());
    let mut session = special.open(shell);
    for name in filenames {
        let first = name.chars().next().unwrap();
        for lead in ["kit scan --config ", "kit --file "] {
            let result = session.complete(&format!("{lead}odd/{first}"));
            assert_eq!(
                zsh_words(&special, &result.line).last().unwrap(),
                &format!("odd/{name}"),
                "{result:?}"
            );
        }
    }
}
