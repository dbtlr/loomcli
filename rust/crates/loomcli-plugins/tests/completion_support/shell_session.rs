//! A completion session using the protocol of v0.20.0:scripts/test-shell.ts.

use std::ffi::OsString;
use std::fs;
use std::io::{Read as _, Write as _};
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use loomcli_plugins::completion::test_support::posix_quoted;
use regex::Regex;
use serde::Deserialize;

use crate::completion_support::{TempDir, help_kit, kit_named};
use crate::pty::Pty;

const PROMPT: &str = "@@PROMPT@@";
const READBACK: &str = "@@LINE@@";
const STEP_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shell {
    Bash,
    BashCompletion(&'static str),
    Zsh,
    Fish,
    Nu,
    Pwsh,
}

impl Shell {
    pub fn suites() -> Vec<Self> {
        let mut all = vec![Self::Bash, Self::Zsh, Self::Fish, Self::Nu, Self::Pwsh];
        let package = [
            "/usr/share/bash-completion/bash_completion",
            "/etc/bash_completion",
        ]
        .into_iter()
        .find(|path| Path::new(path).is_file());
        assert!(
            package.is_some() || !cfg!(target_os = "linux"),
            "Install bash-completion to run the Linux completion suite."
        );
        if let Some(path) = package {
            all.insert(1, Self::BashCompletion(path));
        }
        all
    }

    pub fn executable(self) -> &'static str {
        match self {
            Self::Bash | Self::BashCompletion(_) if cfg!(target_os = "macos") => "/bin/bash",
            Self::Bash | Self::BashCompletion(_) => "bash",
            Self::Zsh => "zsh",
            Self::Fish => "fish",
            Self::Nu => "nu",
            Self::Pwsh => "pwsh",
        }
    }

    pub fn title(self) -> &'static str {
        match self {
            Self::Bash => "Bash",
            Self::BashCompletion(_) => "Bash with bash-completion",
            Self::Zsh => "Zsh",
            Self::Fish => "Fish",
            Self::Nu => "Nushell",
            Self::Pwsh => "PowerShell",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Bash | Self::BashCompletion(_) => "bash",
            Self::Zsh => "zsh",
            Self::Fish => "fish",
            Self::Nu => "nu",
            Self::Pwsh => "pwsh",
        }
    }

    fn print_child(self) -> &'static str {
        match self {
            Self::Pwsh => "powershell",
            _ => self.name(),
        }
    }

    pub fn is_bash(self) -> bool {
        matches!(self, Self::Bash | Self::BashCompletion(_))
    }
}

pub fn verify_shells() {
    let sandbox = Sandbox::new("kit");
    for shell in [Shell::Bash, Shell::Zsh, Shell::Fish, Shell::Nu, Shell::Pwsh] {
        let mut command = Command::new(shell.executable());
        if shell == Shell::Pwsh {
            command.args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "exit 0",
            ]);
        } else {
            command.arg("--version");
        }
        let output = sandbox.run(command);
        assert!(
            output.status.success(),
            "{} must be installed: {output:?}",
            shell.title()
        );
    }
}

pub fn fixture(name: &str) -> ExitCode {
    let words: Vec<_> = std::env::args().skip(1).collect();
    if matches!(words.as_slice(), [completion, answer, separator, ..]
        if completion == "completion" && answer == "__complete" && separator == "--")
    {
        if let Some(path) = std::env::var_os("LOOM_COMPLETION_TRACE") {
            let mut file = fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .unwrap();
            writeln!(file, "{}", serde_json::to_string(&words[3..]).unwrap()).unwrap();
        }
        let status = match std::env::var("LOOM_COMPLETION_ANSWER").ok().as_deref() {
            Some("nonzero") => ExitCode::FAILURE,
            Some("bad-directive") => {
                print!("cache\n:\n");
                ExitCode::SUCCESS
            }
            _ => run_fixture(name),
        };
        if let Some(path) = std::env::var_os("LOOM_COMPLETION_ANSWERED") {
            std::io::stdout().flush().unwrap();
            let mut marker = fs::OpenOptions::new().append(true).open(path).unwrap();
            marker.write_all(b".").unwrap();
        }
        return status;
    }
    run_fixture(name)
}

fn run_fixture(name: &str) -> ExitCode {
    match name {
        "app" => help_kit().main(),
        "dynamic" => crate::dynamic::kit().main(),
        _ => kit_named(name).main(),
    }
}

pub struct Sandbox {
    root: TempDir,
    pub home: PathBuf,
    pub cwd: PathBuf,
    bin: PathBuf,
    name: String,
    fixture: Option<&'static str>,
    pub before: Vec<String>,
    pub callback: Option<&'static str>,
    pub default_zsh_fpath: Option<OsString>,
}

impl Sandbox {
    pub fn new(name: &str) -> Self {
        let scratch = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.scratch");
        let root = TempDir::under(&scratch, "completion-shell");
        let home = root.path.join("home");
        let cwd = root.path.join("work");
        let bin = root.path.join("bin");
        for path in [&home, &cwd, &bin] {
            fs::create_dir(path).unwrap();
        }
        symlink(std::env::current_exe().unwrap(), bin.join(name)).unwrap();
        Self {
            root,
            home,
            cwd,
            bin,
            name: name.into(),
            fixture: None,
            before: Vec::new(),
            callback: None,
            default_zsh_fpath: None,
        }
    }

    pub fn with_fixture(mut self, fixture: &'static str) -> Self {
        self.fixture = Some(fixture);
        self
    }

    pub fn files(&self, paths: &[&str]) {
        for path in paths {
            let target = self.cwd.join(path);
            if path.ends_with('/') {
                fs::create_dir_all(target).unwrap();
            } else {
                fs::create_dir_all(target.parent().unwrap()).unwrap();
                fs::write(target, "").unwrap();
            }
        }
    }

    pub fn command(&self, command: &mut Command) {
        let path = std::env::var_os("PATH").unwrap_or_default();
        let path = std::env::join_paths(
            std::iter::once(self.bin.clone()).chain(std::env::split_paths(&path)),
        )
        .unwrap();
        command
            .env_clear()
            .current_dir(&self.cwd)
            .env("PATH", path)
            .env("HOME", &self.home)
            .env("TERM", "dumb")
            .env("COLUMNS", "200")
            .env("HISTFILE", "")
            .env("INPUTRC", "/dev/null")
            .env(
                "LANG",
                if cfg!(target_os = "macos") {
                    "en_US.UTF-8"
                } else {
                    "C.UTF-8"
                },
            )
            .env("BASH_SILENCE_DEPRECATION_WARNING", "1")
            .env("FISH_UNIT_TESTS_RUNNING", "1")
            .env("POWERSHELL_TELEMETRY_OPTOUT", "1")
            .env("POWERSHELL_UPDATECHECK", "Off")
            .env("PS1", PROMPT)
            .env("XDG_CACHE_HOME", self.home.join(".cache"))
            .env("XDG_CONFIG_HOME", self.home.join(".config"))
            .env("XDG_DATA_HOME", self.home.join(".local/share"))
            .env("XDG_STATE_HOME", self.home.join(".local/state"))
            .env("ZDOTDIR", &self.home)
            .env(
                "LOOM_COMPLETION_FIXTURE",
                self.fixture.unwrap_or(&self.name),
            )
            .env("LOOM_COMPLETION_TRACE", self.root.path.join("requests"));
        if let Some(callback) = self.callback {
            command.env("LOOM_COMPLETION_ANSWER", callback);
        }
        if let Some(fpath) = &self.default_zsh_fpath {
            command.env("FPATH", fpath);
        }
    }

    pub fn requests(&self) -> Vec<Vec<String>> {
        let path = self.root.path.join("requests");
        match fs::read_to_string(path) {
            Ok(text) => text
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => panic!("Could not read the completion requests: {error}"),
        }
    }

    pub fn cmd_file(&self) {
        let path = self.bin.join("kit.cmd");
        fs::write(&path, "#!/bin/sh\ntouch sentinel\n").unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    pub fn run(&self, mut command: Command) -> Output {
        self.command(&mut command);
        bounded_output(command)
    }

    pub fn zsh(&self, words: &[&str]) -> Output {
        let mut command = Command::new("zsh");
        command.args(words);
        self.run(command)
    }

    fn secure_zsh_fpath(&self) -> OsString {
        let audit = self.zsh(&[
            "-f",
            "-c",
            r#"
autoload -Uz +X compaudit || exit 1
typeset -a secure
for folder in "${fpath[@]}"; do
    if compaudit "$folder" >/dev/null 2>&1; then
        secure+=("$folder")
    fi
done
print -rn -- "${(j.:.)secure}"
"#,
        ]);
        assert!(
            audit.status.success(),
            "Could not audit Zsh's fpath: {audit:?}"
        );
        OsString::from_vec(audit.stdout)
    }

    pub fn invoke(&self, words: &[&str]) -> Output {
        let mut command = Command::new(self.bin.join(&self.name));
        command.args(words);
        self.run(command)
    }

    pub fn install(&self, shell: Shell) {
        let output = self.invoke(&["completion", "install", shell.name()]);
        assert!(
            output.status.success(),
            "install {}: {}",
            shell.title(),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    pub fn printed(&self, shell: Shell) -> PathBuf {
        let output = self.invoke(&["completion", shell.print_child()]);
        assert!(
            output.status.success(),
            "print {}: {output:?}",
            shell.title()
        );
        let extension = if shell == Shell::Pwsh {
            "ps1"
        } else {
            shell.name()
        };
        let path = self.root.path.join(format!("script.{extension}"));
        fs::write(&path, output.stdout).unwrap();
        path
    }

    pub fn open(&self, shell: Shell) -> Session<'_> {
        let script = self.printed(shell);
        self.open_script(shell, Some(script))
    }

    pub fn open_installed(&self, shell: Shell) -> Session<'_> {
        self.open_script(shell, None)
    }

    fn open_script(&self, shell: Shell, script: Option<PathBuf>) -> Session<'_> {
        let (terminal, startup) = if shell == Shell::Pwsh {
            (None, String::new())
        } else {
            let (terminal, startup) = self.terminal(shell, script.as_deref());
            (Some(terminal), startup)
        };
        Session {
            sandbox: self,
            shell,
            terminal,
            script,
            startup,
        }
    }

    fn terminal(&self, shell: Shell, script: Option<&Path>) -> (Pty, String) {
        let mut command = Pty::command(if shell == Shell::Nu {
            "/bin/sh"
        } else {
            shell.executable()
        });
        let setup = self.root.path.join(format!("setup.{}", shell.name()));
        let setup_quoted = posix_quoted(setup.to_str().unwrap());
        let own_startup = script.is_none();
        match shell {
            Shell::Bash | Shell::BashCompletion(_) => {
                if !own_startup {
                    command.args(["--noprofile", "--norc"]);
                } else if cfg!(target_os = "macos") {
                    command.arg("--login");
                }
                command.arg("-i");
            }
            Shell::Zsh => {
                command.args([if own_startup { "-d" } else { "-f" }, "-i"]);
            }
            Shell::Fish => {
                if !own_startup {
                    command.arg("--no-config");
                }
                command.args(["-i", "-C", &format!("source {setup_quoted}")]);
            }
            Shell::Nu => {
                command
                    .args([
                        "-c",
                        r#"stty cols 200 rows 50; exec "$@""#,
                        "sh",
                        shell.executable(),
                        "--config",
                    ])
                    .arg(&setup)
                    .args(["--env-config", "/dev/null"]);
            }
            Shell::Pwsh => unreachable!(),
        }
        let mut lines = Vec::new();
        if let Shell::BashCompletion(file) = shell {
            lines.push(format!("source {}", posix_quoted(file)));
        }
        lines.extend_from_slice(&self.before);
        lines.extend(setup_lines(shell).trim().lines().map(str::to_owned));
        if let Some(path) = script {
            if shell == Shell::Zsh {
                lines.push("autoload -U compinit; compinit -u -D".into());
            }
            let path = path.to_str().unwrap();
            let quoted = if shell == Shell::Nu {
                serde_json::to_string(path).unwrap()
            } else {
                posix_quoted(path)
            };
            lines.push(format!("source {quoted}"));
        }
        fs::write(&setup, lines.join("\n") + "\n").unwrap();
        self.command(&mut command);
        if own_startup && shell.is_bash() {
            command.env("PROMPT_COMMAND", format!("PS1={PROMPT}"));
        }
        if own_startup && shell == Shell::Zsh {
            command.env("FPATH", self.secure_zsh_fpath());
        }
        if shell == Shell::Nu {
            // The driver reports a fixed cursor position so Reedline has room for its menu.
            let answered = self.root.path.join("answered");
            fs::write(&answered, "").unwrap();
            command
                .env("TERM", "xterm")
                .env("LOOM_PTY_REPORTS_CURSOR", "1")
                .env("LOOM_COMPLETION_ANSWERED", answered);
        }
        let mut pty = Pty::open(command).unwrap();
        let startup = pty.expect(PROMPT).unwrap();
        if !matches!(shell, Shell::Fish | Shell::Nu) {
            pty.send(format!("source {setup_quoted}\n")).unwrap();
            pty.expect(PROMPT).unwrap();
        }
        (pty, plain(&String::from_utf8_lossy(&startup)))
    }
}

fn setup_lines(shell: Shell) -> &'static str {
    match shell {
        Shell::Bash | Shell::BashCompletion(_) => {
            r#"
PS1='@@PROMPT@@'
stty cols 200
bind 'set show-all-if-ambiguous on'
bind 'set page-completions off'
bind 'set completion-query-items -1'
bind 'set bell-style none'
# Bash 3.2 exposes the edited line through history after it is made a comment.
__loom_readback() { printf '%s%s\n' '@@LI''NE@@' "$(fc -ln -1)"; }
bind '"\C-]": "\C-a#\C-m__loom_readback\C-m"'
"#
        }
        Shell::Zsh => {
            r#"
PS1='@@PROMPT@@'
unset zle_bracketed_paste
setopt no_beep no_prompt_sp
stty cols 200
zstyle ':completion:*' menu no
bindkey '^I' complete-word
__loom_readback() { __loom_line=$BUFFER; BUFFER='print -r -- @@LI""NE@@$__loom_line'; zle accept-line; }
zle -N __loom_readback
bindkey '^]' __loom_readback
"#
        }
        Shell::Fish => {
            r#"
function fish_prompt; printf '%s' '@@PRO''MPT@@'; end
function __loom_readback
    commandline -r "printf '%s\n' @@LI''NE@@"(string escape -- (commandline | string collect))
    commandline -f execute
end
bind \x1d __loom_readback
"#
        }
        Shell::Nu => include_str!("nu-config.nu"),
        Shell::Pwsh => unreachable!(),
    }
}

pub struct Session<'a> {
    sandbox: &'a Sandbox,
    shell: Shell,
    terminal: Option<Pty>,
    script: Option<PathBuf>,
    pub startup: String,
}

#[derive(Debug)]
pub struct Completed {
    pub line: String,
    pub listed: Vec<String>,
    pub listing: String,
}

impl Session<'_> {
    pub fn complete(&mut self, line: &str) -> Completed {
        let Some(terminal) = &mut self.terminal else {
            let result = powershell(self.sandbox, self.script.as_deref(), line);
            return result;
        };
        terminal.send(line).unwrap();
        if self.shell == Shell::Nu {
            // Reedline completes asynchronously and discards a read-back sent during completion.
            terminal.tab_and_settle("../answered").unwrap();
            terminal.send(b"\x1d").unwrap();
        } else {
            terminal.send(b"\t\x1d").unwrap();
        }
        let block = terminal.expect(&format!("{READBACK}*{PROMPT}")).unwrap();
        let block = String::from_utf8_lossy(&block);
        let inserted = block
            .rsplit_once(READBACK)
            .unwrap()
            .1
            .split(['\n', '\r'])
            .next()
            .unwrap();
        let inserted = if self.shell.is_bash() {
            inserted.trim_start().strip_prefix('#').unwrap_or(inserted)
        } else {
            inserted
        };
        let listing = match self.shell {
            Shell::Fish => fish_listing(self.sandbox, self.script.as_deref(), line),
            Shell::Nu => nu_listing(&block),
            _ => block
                .split('\n')
                .skip(1)
                .take_while(|line| !line.contains(PROMPT) && !line.contains(READBACK))
                .map(plain)
                .collect::<Vec<_>>()
                .join("\n"),
        };
        let listed = match self.shell {
            Shell::Fish => listing
                .lines()
                .map(|entry| entry.split('\t').next().unwrap().to_owned())
                .collect(),
            Shell::Nu => {
                let columns = Regex::new(r"\s{2,}").unwrap();
                listing
                    .lines()
                    .filter_map(|row| columns.split(row).next().map(str::to_owned))
                    .collect()
            }
            _ => tabular_words(&listing),
        };
        Completed {
            line: inserted.to_owned(),
            listed,
            listing,
        }
    }

    pub fn inserts(&mut self, typed: &str, expected: &str) {
        let result = self.complete(typed);
        assert_eq!(
            result.line.trim_end(),
            expected,
            "{} {typed:?}: {result:?}",
            self.shell.title()
        );
    }
}

/// Reads the menu after the last erase. Reedline indents its signature hint by two spaces.
fn nu_listing(block: &str) -> String {
    let painted = block.split_once(READBACK).unwrap().0;
    let Some((_, menu)) = painted.rsplit_once("\x1b[J") else {
        return String::new();
    };
    let controls =
        Regex::new(r"\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-9;?]*[A-Za-z]|[78])").unwrap();
    controls
        .replace_all(menu, "")
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.is_empty() && !line.starts_with("  "))
        .collect::<Vec<_>>()
        .join("\n")
}

fn plain(line: &str) -> String {
    Regex::new(r"\x1b\[[0-9;?]*[A-Za-z]")
        .unwrap()
        .replace_all(line, "")
        .replace(['\x08', '\r'], "")
}

fn tabular_words(listing: &str) -> Vec<String> {
    let column = Regex::new(r"\s{2,}").unwrap();
    listing
        .lines()
        .map(|line| {
            line.split_once(" -- ")
                .map_or(line, |(word, _)| word)
                .trim()
        })
        .flat_map(|line| column.split(line))
        .filter(|word| !(word.is_empty() || word.starts_with('(') && word.ends_with(')')))
        .map(str::to_owned)
        .collect()
}

fn fish_listing(sandbox: &Sandbox, script: Option<&Path>, line: &str) -> String {
    let mut command = Command::new("fish");
    if let Some(script) = script {
        command
            .args(["--no-config", "-c", "source $argv[1]; complete -C $argv[2]"])
            .arg(script)
            .arg(line);
    } else {
        command.args(["-c", "complete -C $argv[1]", line]);
    }
    sandbox.command(&mut command);
    let result = bounded_output(command);
    assert!(result.status.success(), "fish complete -C: {result:?}");
    String::from_utf8(result.stdout).unwrap()
}

/// Split the edited Zsh line and remove quoting, without executing it.
pub fn zsh_words(sandbox: &Sandbox, line: &str) -> Vec<String> {
    let result = sandbox.zsh(&["-f", "-c", r#"print -rN -- "${(@Q)${(z)1}}""#, "zsh", line]);
    assert!(result.status.success(), "{result:?}");
    String::from_utf8(result.stdout)
        .unwrap()
        .split_terminator('\0')
        .map(str::to_owned)
        .collect()
}

#[derive(Deserialize)]
struct PowerShellReport {
    index: usize,
    length: usize,
    matches: Vec<PowerShellMatch>,
}

#[derive(Deserialize)]
struct PowerShellMatch {
    text: String,
    tip: String,
}

fn powershell(sandbox: &Sandbox, script: Option<&Path>, line: &str) -> Completed {
    let mut command = Command::new("pwsh");
    let source = [
        sandbox.before.join("\n"),
        include_str!("tab-expansion.ps1").to_owned(),
    ]
    .join("\n");
    command.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        &source,
    ]);
    sandbox.command(&mut command);
    command.env("LOOM_TEST_LINE", line);
    if let Some(script) = script {
        command.env("LOOM_TEST_SCRIPT", script);
    }
    let result = bounded_output(command);
    assert!(
        result.status.success() && result.stderr.is_empty(),
        "pwsh TabExpansion2 for {line:?}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    let report: PowerShellReport = serde_json::from_slice(&result.stdout).unwrap();
    let listing = report
        .matches
        .iter()
        .map(|item| format!("{}\t{}", item.text, item.tip))
        .collect::<Vec<_>>()
        .join("\n");
    let completed = if let [sole] = report.matches.as_slice() {
        let original = line.encode_utf16().collect::<Vec<_>>();
        format!(
            "{}{}{}",
            String::from_utf16(&original[..report.index]).unwrap(),
            sole.text,
            String::from_utf16(&original[report.index + report.length..]).unwrap()
        )
    } else {
        line.to_owned()
    };
    Completed {
        line: completed,
        listed: report.matches.into_iter().map(|item| item.text).collect(),
        listing,
    }
}

fn bounded_output(mut command: Command) -> Output {
    let mut process = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap_or_else(|error| panic!("Could not start {command:?}: {error}"));
    let stdout = process.stdout.take().unwrap();
    let stderr = process.stderr.take().unwrap();
    let collect = |mut stream: Box<dyn std::io::Read + Send>| {
        thread::spawn(move || {
            let mut data = Vec::new();
            stream.read_to_end(&mut data).unwrap();
            data
        })
    };
    let out = collect(Box::new(stdout));
    let err = collect(Box::new(stderr));
    let deadline = Instant::now() + STEP_TIMEOUT;
    let status = loop {
        if let Some(status) = process.try_wait().unwrap() {
            break status;
        }
        if Instant::now() >= deadline {
            process.kill().unwrap();
            process.wait().unwrap();
            panic!("{command:?} exceeded {STEP_TIMEOUT:?}");
        }
        thread::sleep(Duration::from_millis(10));
    };
    Output {
        status,
        stdout: out.join().unwrap(),
        stderr: err.join().unwrap(),
    }
}
