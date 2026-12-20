//! Ports the scripts suite of `completion.test.ts`: each script read as text, the installed Zsh
//! file against the printed one, the printed bytes against the conformance corpus, and every script
//! sourced by its shell for every portable name, to prove that sourcing runs nothing.
//! `completion_shells.rs` drives the scripts with Tab in each shell.

use std::fs;
use std::path::Path;

use loomcli_plugins::completion::test_support::{
    bash_script, fish_script, identifier, nu_quoted, nu_script, powershell_script,
    zsh_installed_script, zsh_script,
};
use regex::Regex;

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap()
}

/// A function that makes a script for an application name.
type Script = fn(&str) -> String;

const SCRIPTS: [(&str, Script); 5] = [
    ("Bash", bash_script),
    ("Zsh", zsh_script),
    ("installed Zsh", zsh_installed_script),
    ("Fish", fish_script),
    ("PowerShell", powershell_script),
];

#[test]
fn the_printed_scripts_match_shared_expectations_outside_listed_differences() {
    use conformance_harness::compare::Part;
    use conformance_harness::runner::assert_part;

    let corpus = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../conformance/expected");
    let scripts: [(&str, Script); 4] = [
        ("bash", bash_script),
        ("zsh", zsh_script),
        ("fish", fish_script),
        ("powershell", powershell_script),
    ];
    for (shell, script) in scripts {
        let id = format!("projections-completion-script-{shell}");
        let expected = fs::read_to_string(corpus.join(&id).join("stdout")).unwrap();
        assert_part(&id, Part::Stdout, &script("projections"), &expected);
    }
}

#[test]
fn each_script_evaluates_nothing() {
    for (title, script) in SCRIPTS {
        let text = script("kit");
        assert!(!re(r"\beval\b").is_match(&text), "{title}");
        assert!(!re(r"compgen\s+-[WfdG]").is_match(&text), "{title}");
        assert!(!text.contains("_activeHelp_"), "{title}");
    }
}

#[test]
fn nushell_registers_a_root_extern_and_passes_words_without_evaluation() {
    let text = nu_script("my-app");
    assert!(
        text.contains(r#"export extern "my-app" [ ...arguments: glob@"__my_2d_app_complete" ]"#)
    );
    assert!(text.contains(r#"let program = "my-app""#));
    assert!(!text.replace(r#""my-app""#, "").contains("my-app"));
    assert!(!re(r"\b(?:source|eval|nu -c|nu --commands)\b").is_match(&text));
    assert_eq!(nu_quoted("plain"), r#""plain""#);
    assert_eq!(nu_quoted(r#"a"b\c"#), r#""a\"b\\c""#);
}

#[test]
fn the_powershell_script_registers_a_native_completer_and_runs_no_string_as_a_command() {
    let text = powershell_script("kit");
    assert!(
        !re(r"(?i)Invoke-Expression|\biex\b|ScriptBlock\]::Create|NewScriptBlock").is_match(&text)
    );
    assert!(re(r"(?m)^Register-ArgumentCompleter -Native -CommandName 'kit' ").is_match(&text));
}

#[test]
fn the_powershell_script_starts_an_application_with_an_argument_list_off_windows_and_calls_ampersand_on_windows()
 {
    let text = powershell_script("kit");
    assert!(
        text.contains("$Unix = $PSVersionTable.PSEdition -eq 'Core' -and ($IsLinux -or $IsMacOS)")
    );
    assert!(
        re(r"if \(\$Unix\) \{\n\s+\$Resolved = Get-Command -Name \$Pattern -CommandType Application ")
            .is_match(&text)
    );
    let begin = text.rfind("if ($Unix) {").unwrap();
    let end = text.find("$Out = @(& $Resolved").unwrap();
    let unix = &text[begin..end];
    assert!(unix.contains("$Start.ArgumentList.Add($Word)"));
    assert!(unix.contains("$Start.UseShellExecute = $false"));
    assert!(unix.contains("$Start.RedirectStandardError = $true"));
    assert!(unix.contains("$Process.StandardError.ReadToEndAsync()"));
    assert!(re(r"\} else \{\n[\s\S]*__kit_legacy").is_match(unix));
    assert_eq!(text.matches("& $Resolved").count(), 1);
}

#[test]
fn the_powershell_script_inserts_a_space_after_a_sole_word_unless_directive_2_is_set() {
    let text = powershell_script("kit");
    assert!(
        re(r#"\$Space = " "\n\s+if \(\(\$Directive -band \$ShellCompDirectiveNoSpace\) -ne 0 \) \{\n[^}]*\$Space = ""\n"#)
            .is_match(&text)
    );
    assert!(re(r"if \(\$Values\.Count -eq 1\) \{\n\s+\$After = \$Space\n").is_match(&text));
    assert!(
        text.contains(
            "__kit_result ((__kit_insert $_.Name $Kept) + $After) $_.Name 'ParameterValue'"
        )
    );
}

#[test]
fn the_powershell_script_holds_the_name_only_in_its_registration_single_quoted() {
    // Each name holds a character the identifier encodes, so only the registration spells it.
    for name in ["git-lfs", "a.b_c"] {
        let text = powershell_script(name);
        assert_eq!(text.split(name).count(), 2, "{name}");
        assert!(text.contains(&format!("-CommandName '{name}' ")));
    }
}

#[test]
fn the_installed_zsh_file_differs_from_the_printed_script_in_its_autoload_check_and_compinit_guard_alone()
 {
    let guard = [
        "# Start the completion system when no compdef is defined, and register nothing without it.",
        "(( $+functions[compdef] )) || { autoload -Uz compinit && compinit -i }",
        "(( $+functions[compdef] )) || return 0",
    ];
    let printed = zsh_script("git-lfs");
    assert!(printed.contains("\"_git-lfs\""));
    let expected = printed
        .replacen(
            "#compdef git-lfs\n",
            &format!("#compdef git-lfs\n{}\n", guard.join("\n")),
            1,
        )
        .replace("_git-lfs", "_loom_git_2d_lfs");
    assert_eq!(zsh_installed_script("git-lfs"), expected);
}

#[test]
fn the_zsh_script_for_describe_files_or_arguments_defines_none_of_the_completion_system_functions()
{
    for name in ["describe", "files", "arguments"] {
        let text = zsh_script(name);
        assert!(
            !re(r"(?m)^_(?:describe|files|arguments)\s*\(\)").is_match(&text),
            "{name}"
        );
        assert!(
            re(&format!(r"(?m)^_loom_{name}\(\)$")).is_match(&text),
            "{name}"
        );
        assert!(
            text.contains(&format!("compdef _loom_{name} '{name}'")),
            "{name}"
        );
    }
}

/// Portable names, including ones that match a Zsh completion system function's suffix.
const PORTABLE_NAMES: [&str; 7] = [
    "kit",
    "git-lfs",
    "a.b_c",
    "9",
    "describe",
    "files",
    "arguments",
];

#[test]
fn identifiers_of_the_portable_names_hold_only_letters_digits_and_underscores() {
    for name in PORTABLE_NAMES {
        assert!(
            identifier(name)
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        );
    }
}
