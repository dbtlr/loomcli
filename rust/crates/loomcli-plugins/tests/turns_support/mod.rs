//! The fixture of the installation lock's tests: one application with every plugin whose commands
//! take turns, run on mock processes in a temporary home, and the two ways a test runs a second
//! command between two steps of a first one.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod interrupted;

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, mpsc};
use std::thread::JoinHandle;
use std::time::Duration;

use loomcli_core::{Application, Build, ProcessHandle, ReleaseFacts, RunOptions};
use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, agent_hooks};
use loomcli_plugins::completion::completion;
use loomcli_plugins::installation_test_support::{Step, set_probe};
use loomcli_plugins::manpage::manpage;
use loomcli_plugins::skills::{Skill, SkillFile, skills};
use loomcli_testing::{MockFields, MockProcess, Waits, mock_process};
use serde_json::Value;

use self::interrupted::Interrupted;
use crate::skills_support::temporary_root;

/// A home where Claude Code is found and Codex is not, removed when it drops.
pub struct Machine {
    pub root: PathBuf,
    pub home: PathBuf,
    pub record: PathBuf,
}

impl Drop for Machine {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

pub fn machine() -> Arc<Machine> {
    let root = temporary_root("loom-turns");
    let machine = Machine {
        home: root.join("home"),
        record: root.join("state/notes/installation"),
        root,
    };
    fs::create_dir_all(machine.home.join(".claude")).unwrap();
    fs::create_dir(machine.root.join("state")).unwrap();
    Arc::new(machine)
}

/// What one command left.
#[derive(Debug)]
pub struct Ran {
    pub status: u8,
    pub stderr: String,
    pub waited: Vec<Duration>,
}

impl Machine {
    pub fn lock(&self, plugin: &str) -> PathBuf {
        self.record.join(format!("{plugin}.lock"))
    }

    pub fn skill(&self, target: &str, name: &str) -> PathBuf {
        self.home.join(format!(".{target}/skills/{name}/SKILL.md"))
    }

    /// The mock process of one command.
    pub fn process(&self, words: &str, waits: Waits) -> Arc<MockProcess> {
        mock_process(
            MockFields::new()
                .argv(words.split(' '))
                .cwd(&self.home)
                .home(&self.home)
                .env("HOME", &self.home.to_string_lossy())
                .env("SHELL", "/bin/bash")
                .env("XDG_STATE_HOME", &self.root.join("state").to_string_lossy())
                .program(["/home/me/.local/bin/notes"])
                .release(ReleaseFacts::new(Build::Distributed))
                .waits(waits),
        )
    }

    /// Runs `notes <words>`.
    pub async fn run(&self, words: &str) -> Ran {
        let process = self.process(words, Waits::Instant);
        run_on(&process, Arc::clone(&process) as Arc<dyn ProcessHandle>).await
    }

    /// The skills a target's record lists.
    pub fn recorded(&self, target: &str) -> Vec<String> {
        let Ok(text) = fs::read_to_string(self.record.join(format!("skills.{target}.json"))) else {
            return Vec::new();
        };
        let record: Value = serde_json::from_str(&text).unwrap();
        let mut names: Vec<String> = record["folders"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|folder| {
                let path = Path::new(folder["path"].as_str().unwrap());
                path.file_name().unwrap().to_string_lossy().into_owned()
            })
            .collect();
        names.sort();
        names
    }

    /// Every file under the root with its bytes.
    pub fn files(&self) -> BTreeMap<PathBuf, Vec<u8>> {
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
        visit(&self.root, &mut files);
        files
    }
}

/// Runs the application on a handle, and answers what the mock process behind it recorded.
pub async fn run_on(process: &MockProcess, handle: Arc<dyn ProcessHandle>) -> Ran {
    let skill = |name: &'static str| {
        Skill::loaded(name, move || {
            Ok(vec![SkillFile::new("SKILL.md", format!("# {name}\n"))])
        })
    };
    let hook = AgentHook::new(AgentHookEvent::SessionStart, ["guide"]);
    let listed = skills(vec![skill("alpha"), skill("beta"), skill("gamma")])
        .optional("alpha")
        .optional("beta")
        .optional("gamma");
    let app = Application::new("notes")
        .description("Keep notes.")
        .plugins((
            agent_hooks([hook]),
            completion(),
            manpage(),
            listed.plugin(),
        ));
    let code = app.run(RunOptions::new().process(handle)).await;
    Ran {
        status: code.get(),
        stderr: process.stderr_text(),
        waited: process.waited(),
    }
}

/// A command on a thread and a runtime of its own, as another process's would run.
pub struct Beside {
    pub process: Arc<MockProcess>,
    thread: JoinHandle<Ran>,
}

impl Beside {
    pub fn start(machine: &Machine, words: &str) -> Self {
        let process = machine.process(words, Waits::Real);
        let running = Arc::clone(&process);
        let thread = std::thread::spawn(move || {
            tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap()
                .block_on(run_on(
                    &running,
                    Arc::clone(&running) as Arc<dyn ProcessHandle>,
                ))
        });
        Self { process, thread }
    }

    /// Blocks until the command ended or waits its turn.
    pub fn settle(&self) {
        while !self.thread.is_finished() && self.process.waited().is_empty() {
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    pub fn end(self) -> Ran {
        self.thread.join().unwrap()
    }
}

/// What a command's write of a record sets off, once, by the record's path.
type Act = Box<dyn FnOnce() + Send>;
static BEFORE_WRITE: LazyLock<Mutex<HashMap<PathBuf, Act>>> = LazyLock::new(|| {
    set_probe(|step| {
        if let Step::BeforeRename { to, .. } = step {
            // The guard goes before the act runs, which renames files of its own.
            let act = BEFORE_WRITE.lock().unwrap().remove(to);
            if let Some(act) = act {
                act();
            }
        }
    });
    Mutex::new(HashMap::new())
});

/// Runs `first`, and starts `second` between the first one's read of `record` and its write of it.
/// The first goes on once the second ended or waits its turn.
pub async fn overlap(
    machine: &Arc<Machine>,
    first: &str,
    record: &str,
    second: &'static str,
) -> (Ran, Ran) {
    let (send, receive) = mpsc::channel();
    let other = Arc::clone(machine);
    let act = move || {
        let beside = Beside::start(&other, second);
        beside.settle();
        send.send(beside).unwrap();
    };
    BEFORE_WRITE
        .lock()
        .unwrap()
        .insert(machine.record.join(record), Box::new(act));
    let ran = machine.run(first).await;
    (ran, receive.try_recv().expect("the first writes").end())
}

/// Runs `first`, and starts `second` once the first one wrote its first line.
pub async fn overlap_at_first_line(
    machine: &Arc<Machine>,
    first: &str,
    second: &'static str,
) -> (Ran, Ran) {
    let (send, receive) = mpsc::channel();
    let other = Arc::clone(machine);
    let process = machine.process(first, Waits::Instant);
    let handle = Interrupted::new(Arc::clone(&process), move || {
        let beside = Beside::start(&other, second);
        beside.settle();
        send.send(beside).unwrap();
    });
    let ran = run_on(&process, Arc::new(handle)).await;
    (
        ran,
        receive.try_recv().expect("the first says a line").end(),
    )
}
