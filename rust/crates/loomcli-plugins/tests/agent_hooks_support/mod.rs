//! The fixture of the agent hooks tests: `notes hooks <child>` on a mock process whose home is a
//! temporary folder, so the agents' files and the installation record are real files.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use loomcli_core::{Application, Build, ReleaseFacts, RunOptions};
use loomcli_plugins::agent_hooks::{
    AgentHook, AgentHookEvent, AgentHookFilteredEvent, agent_hooks,
};
use loomcli_plugins::format::format;
use loomcli_plugins::verbose::verbose;
use loomcli_testing::{MockFields, mock_process};
use serde_json::{Value, json};

pub const PROGRAM: &str = "/home/me/.local/bin/notes";

/// The hook most cases declare.
pub fn guide() -> AgentHook {
    AgentHook::matching(
        AgentHookFilteredEvent::SessionStart,
        "startup",
        ["guide", "--hook"],
    )
}

pub fn stop() -> AgentHook {
    AgentHook::new(AgentHookEvent::Stop, ["save"])
}

/// The entry [`guide`] writes.
pub fn guide_entry() -> Value {
    json!({"matcher": "startup", "hooks": [
        {"type": "command", "command": "/home/me/.local/bin/notes guide --hook"}
    ]})
}

/// A matcher group whose one handler runs `command`.
pub fn startup_entry(command: &str) -> Value {
    json!({"matcher": "startup", "hooks": [{"type": "command", "command": command}]})
}

/// What one run left.
#[derive(Debug, PartialEq, Eq)]
pub struct Ran {
    pub code: u8,
    pub stdout: String,
    pub stderr: String,
}

pub fn ran(code: u8, stdout: &str, stderr: &str) -> Ran {
    Ran {
        code,
        stdout: stdout.to_owned(),
        stderr: stderr.to_owned(),
    }
}

/// How a run differs from the usual one.
pub struct Options {
    pub hooks: Vec<AgentHook>,
    pub env: Vec<(&'static str, OsString)>,
    pub home: Option<PathBuf>,
    pub platform: &'static str,
    pub program: Vec<OsString>,
    pub build: Build,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            hooks: vec![guide()],
            env: Vec::new(),
            home: None,
            platform: "linux",
            program: vec![PROGRAM.into()],
            build: Build::Distributed,
        }
    }
}

impl Options {
    pub fn hooks(hooks: impl IntoIterator<Item = AgentHook>) -> Self {
        Self {
            hooks: hooks.into_iter().collect(),
            ..Self::default()
        }
    }

    pub fn env(name: &'static str, value: impl AsRef<OsStr>) -> Self {
        Self::default().and_env(name, value)
    }

    pub fn program(program: impl Into<OsString>) -> Self {
        Self {
            program: vec![program.into()],
            ..Self::default()
        }
    }

    pub fn and_env(mut self, name: &'static str, value: impl AsRef<OsStr>) -> Self {
        self.env.push((name, value.as_ref().to_owned()));
        self
    }
}

/// A home, removed when it drops, and the paths the plugin reads under it.
pub struct Machine {
    pub home: PathBuf,
    pub claude: PathBuf,
    pub codex: PathBuf,
}

impl Drop for Machine {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}

/// A home with the named agents' directories.
pub fn machine(agents: &[&str]) -> Machine {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let home = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!(
        "loom-agent-hooks-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(&home).unwrap();
    let home = home.canonicalize().unwrap();
    for agent in agents {
        fs::create_dir(home.join(format!(".{agent}"))).unwrap();
    }
    Machine {
        claude: home.join(".claude/settings.json"),
        codex: home.join(".codex/hooks.json"),
        home,
    }
}

pub fn both() -> Machine {
    machine(&["claude", "codex"])
}

impl Machine {
    /// The plugin's file for an agent.
    pub fn record(&self, agent: &str) -> PathBuf {
        self.home.join(format!(
            ".local/state/notes/installation/agent-hooks.{agent}.json"
        ))
    }

    /// Runs `notes hooks <argv>`.
    pub async fn run_with(&self, argv: &[&str], options: Options) -> Ran {
        let mut fields = MockFields::new()
            .argv(["hooks"].iter().chain(argv).copied())
            .cwd(&self.home)
            .home(options.home.as_ref().unwrap_or(&self.home))
            .platform(options.platform)
            .program_os(options.program)
            .release(ReleaseFacts::new(options.build));
        for (name, value) in options.env {
            fields = fields.env_os(name, value);
        }
        let mock = mock_process(fields);
        let app = Application::new("notes")
            .description("Keep notes.")
            .plugins((agent_hooks(options.hooks), format(), verbose()));
        let code = app.run(RunOptions::new().process(mock.clone())).await.get();
        Ran {
            code,
            stdout: mock.stdout_text(),
            stderr: mock.stderr_text(),
        }
    }

    pub async fn run(&self, argv: &[&str]) -> Ran {
        self.run_with(argv, Options::default()).await
    }

    /// The rows of a run under `--format json`.
    pub async fn rows_with(&self, argv: &[&str], options: Options) -> Vec<Value> {
        let argv: Vec<&str> = argv.iter().chain(&["--format", "json"]).copied().collect();
        let ran = self.run_with(&argv, options).await;
        assert_eq!(ran.code, 0, "{}", ran.stderr);
        serde_json::from_str(&ran.stdout).unwrap()
    }

    pub async fn rows(&self, argv: &[&str]) -> Vec<Value> {
        self.rows_with(argv, Options::default()).await
    }

    /// Every file under the home with its bytes, to show that a run changed none.
    pub fn snapshot(&self) -> BTreeMap<PathBuf, Vec<u8>> {
        fn visit(folder: &Path, files: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    visit(&path, files);
                } else {
                    files.insert(path.clone(), fs::read(&path).unwrap());
                }
            }
        }
        let mut files = BTreeMap::new();
        visit(&self.home, &mut files);
        files
    }
}

pub fn text(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

pub fn read(path: &Path) -> Value {
    serde_json::from_str(&text(path)).unwrap()
}

/// Writes a JSON file, its folder too.
pub fn write(path: &Path, value: &Value) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, format!("{value:#}\n")).unwrap();
}

/// The one member of each row a case compares.
pub fn member(rows: &[Value], name: &str) -> Vec<Value> {
    rows.iter().map(|row| row[name].clone()).collect()
}
