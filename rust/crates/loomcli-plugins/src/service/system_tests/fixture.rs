//! A sandbox for a system service: the folders a system service lives in, rebuilt under a temporary
//! root that the test's own user owns, a user database and managers that answer from a script, and
//! an application whose service plugin reads that sandbox in place of the real system.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use loomcli_core::{
    AnyPlugin, Application, Build, Command, Context, Env, GroupApplication, Opt, ReleaseFacts,
    RunOptions, WithOptions,
};
use loomcli_testing::{MockFields, ProgramAnswer, ProgramCall, Waits, mock_process};

use crate::config::extension::{CONFIG_INPUT, ConfigInputFacts};
use crate::config::{ConfigurationSettings, configuration};
use crate::format::format;
use crate::logging::{LogTarget, logging};
use crate::service::places::{PlacesByManager, SystemPlaces};
use crate::service::{Service, service};
use crate::verbose::verbose;

pub(super) const LABEL: &str = "com.acme.notes";

/// The user every file of the sandbox belongs to, who stands in for root and for the account.
pub(super) fn uid() -> u32 {
    rustix::process::geteuid().as_raw()
}

/// The group the sandbox's files are given to.
pub(super) fn gid() -> u32 {
    rustix::process::getegid().as_raw()
}

pub(super) fn set_mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

/// The permission bits of a path, read without following a link.
pub(super) fn mode_of(path: &Path) -> u32 {
    fs::symlink_metadata(path).unwrap().permissions().mode() & 0o777
}

/// Creates a folder and each missing one above it with mode 755, whatever the umask.
pub(super) fn folder(path: impl Into<PathBuf>) -> PathBuf {
    let path = path.into();
    if !path.exists() {
        folder(path.parent().unwrap());
        fs::create_dir(&path).unwrap();
        set_mode(&path, 0o755);
    }
    path
}

/// Writes an executable file and each missing folder above it.
pub(super) fn executable(path: impl Into<PathBuf>) -> PathBuf {
    let path = path.into();
    folder(path.parent().unwrap());
    fs::write(&path, "#!/bin/sh\n").unwrap();
    set_mode(&path, 0o755);
    path
}

/// Where a system service lives on each platform, under the sandbox's root.
fn places_in(root: &Path, owner: u32) -> PlacesByManager {
    PlacesByManager {
        launchd: SystemPlaces {
            logs: root.join("Library/Logs"),
            owner,
            records: root.join("Library/Application Support/loomcli"),
            start: root.to_path_buf(),
            units: root.join("Library/LaunchDaemons"),
        },
        systemd: SystemPlaces {
            logs: root.join("var/log"),
            owner,
            records: root.join("var/lib/loomcli"),
            start: root.to_path_buf(),
            units: root.join("etc/systemd/system"),
        },
    }
}

/// One call a scripted program received: its environment and its words.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Call {
    pub(super) env: Env,
    pub(super) words: String,
}

/// A sandbox for one platform, with the folders a system ships and an installed `notes`.
pub(super) struct SystemBox {
    pub(super) root: PathBuf,
    pub(super) platform: &'static str,
    pub(super) account_home: PathBuf,
    pub(super) home: PathBuf,
    pub(super) log: PathBuf,
    /// The platform's log folder.
    pub(super) logs: PathBuf,
    pub(super) program: PathBuf,
    pub(super) record: PathBuf,
    pub(super) show: String,
    pub(super) unit: PathBuf,
    pub(super) user_unit: PathBuf,
    calls: Arc<Mutex<Vec<Call>>>,
}

impl Drop for SystemBox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

/// A fresh, empty directory under the workspace's scratch folder, named through no link.
fn temporary_root() -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let scratch = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.scratch/system-tests");
    fs::create_dir_all(&scratch).unwrap();
    let root = scratch.join(format!(
        "{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir(&root).unwrap();
    set_mode(&root, 0o755);
    fs::canonicalize(root).unwrap()
}

impl SystemBox {
    pub(super) fn new(platform: &'static str) -> Self {
        let root = temporary_root();
        let linux = platform == "linux";
        let places = places_in(&root, uid());
        let SystemPlaces {
            logs,
            records,
            units,
            ..
        } = if linux {
            places.systemd
        } else {
            places.launchd
        };
        folder(&units);
        folder(&logs);
        let file = if linux {
            format!("{LABEL}.service")
        } else {
            format!("{LABEL}.plist")
        };
        Self {
            account_home: folder(root.join("home/svc")),
            home: folder(root.join("home/me")),
            log: logs.join("notes/notes.log"),
            logs,
            platform,
            program: executable(root.join("usr/local/bin/notes")),
            record: records.join("notes/installation/service.json"),
            show: if linux {
                show(&format!("{LABEL}.service"))
            } else {
                format!("launchctl print system/{LABEL}")
            },
            unit: units.join(&file),
            user_unit: root
                .join(if linux {
                    "home/me/.config/systemd/user"
                } else {
                    "home/me/Library/LaunchAgents"
                })
                .join(&file),
            root,
            calls: Arc::default(),
        }
    }

    pub(super) fn linux() -> Self {
        Self::new("linux")
    }

    /// The calls the last run made.
    pub(super) fn records(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }

    /// The words of each call the last run made.
    pub(super) fn calls(&self) -> Vec<String> {
        self.records().into_iter().map(|call| call.words).collect()
    }

    /// The call that asks whether the account can use a path.
    pub(super) fn asks_as(&self, account: &str, flag: &str, path: &Path) -> String {
        let path = path.display();
        if self.platform == "linux" {
            format!("runuser -u {account} -- /usr/bin/test {flag} {path}")
        } else {
            format!("sudo -n -u {account} -- /bin/test {flag} {path}")
        }
    }

    pub(super) fn asks(&self, flag: &str, path: &Path) -> String {
        self.asks_as("svc", flag, path)
    }

    /// The call that reads an account from the user database.
    pub(super) fn lookup(&self, account: &str) -> String {
        if self.platform == "linux" {
            format!("getent passwd {account}")
        } else {
            format!(
                "dscl . -read /Users/{account} RecordName UniqueID PrimaryGroupID NFSHomeDirectory"
            )
        }
    }

    /// The user database's answer for an account that owns the sandbox's files.
    fn account(&self, name: &str) -> Answer {
        let (home, uid, gid) = (self.account_home.display(), uid(), gid());
        Answer::stdout(if self.platform == "linux" {
            format!("{name}:x:{uid}:{gid}:Notes,,,:{home}:/usr/sbin/nologin\n")
        } else {
            format!(
                "NFSHomeDirectory: {home}\nPrimaryGroupID: {gid}\nRecordName: {name}\nUniqueID: {uid}\n"
            )
        })
    }

    pub(super) fn assert_nothing_written(&self) {
        assert!(!self.unit.exists());
        assert!(!self.record.exists());
        assert!(!self.log.parent().unwrap().exists());
    }
}

/// The systemd state read of a unit by the system's manager.
pub(super) fn show(unit: &str) -> String {
    format!(
        "systemctl show {unit} --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus"
    )
}

/// One answer of a scripted program.
#[derive(Clone, Debug, Default)]
pub(super) struct Answer {
    code: i32,
    stdout: Vec<u8>,
}

impl Answer {
    pub(super) fn code(code: i32) -> Self {
        Self {
            code,
            stdout: Vec::new(),
        }
    }

    pub(super) fn stdout(text: impl Into<Vec<u8>>) -> Self {
        Self {
            code: 0,
            stdout: text.into(),
        }
    }
}

/// The state read of a service that stays running.
pub(super) fn running(platform: &str) -> Answer {
    Answer::stdout(if platform == "linux" {
        "ActiveState=active\nSubState=running\nMainPID=4120\nNRestarts=0\n"
    } else {
        "\tstate = running\n\tpid = 4120\n\truns = 1\n"
    })
}

/// The logging plugin that writes to the console alone.
pub(super) fn console() -> Option<AnyPlugin> {
    Some(logging().target(LogTarget::Stderr).into())
}

/// The author's settings of a scenario, over a service that allows a system service.
type Settings = Box<dyn Fn(Service) -> Service + Send + Sync>;

/// What a run needs besides its words. The default is root on a distributed build of an
/// application that allows a system service.
pub(super) struct Scenario {
    /// Whether the author allows a system service.
    pub(super) allowed: bool,
    pub(super) label: &'static str,
    /// What each call answers, in turn, the last answer repeating.
    pub(super) answers: Vec<(String, Vec<Answer>)>,
    /// Programs that never start.
    pub(super) missing: Vec<&'static str>,
    pub(super) settings: Option<Settings>,
    pub(super) env: Vec<(&'static str, OsString)>,
    pub(super) uid: u32,
    pub(super) platform: Option<&'static str>,
    pub(super) build: Build,
    pub(super) program: Option<Vec<OsString>>,
    pub(super) home: Option<PathBuf>,
    /// The logging plugin, when the application installs it.
    pub(super) logging: Option<AnyPlugin>,
    /// The owner the sandbox trusts, when a case needs another than the test's user.
    pub(super) owner: u32,
    pub(super) plugins: Vec<AnyPlugin>,
    /// Whether the application installs the service's `system` as `machine` and its `account` as
    /// `as-user`.
    pub(super) renamed: bool,
    /// Whether operators can supply the system and account options.
    pub(super) system_cli: bool,
    /// Whether the application closes `account` alone to the command line and binds it to a
    /// configuration key.
    pub(super) account_configured: bool,
    /// Whether the application removes both options.
    pub(super) system_removed: bool,
}

impl Default for Scenario {
    fn default() -> Self {
        Self {
            allowed: true,
            label: LABEL,
            answers: Vec::new(),
            missing: Vec::new(),
            settings: None,
            env: Vec::new(),
            uid: 0,
            platform: None,
            build: Build::Distributed,
            program: None,
            home: None,
            logging: None,
            owner: uid(),
            plugins: Vec::new(),
            renamed: false,
            system_cli: true,
            account_configured: false,
            system_removed: false,
        }
    }
}

impl Scenario {
    pub(super) fn answer(mut self, call: impl Into<String>, answer: Answer) -> Self {
        self.answers.push((call.into(), vec![answer]));
        self
    }

    pub(super) fn answers(mut self, call: impl Into<String>, answers: Vec<Answer>) -> Self {
        self.answers.push((call.into(), answers));
        self
    }

    pub(super) fn settings(
        mut self,
        settings: impl Fn(Service) -> Service + Send + Sync + 'static,
    ) -> Self {
        self.settings = Some(Box::new(settings));
        self
    }

    pub(super) fn logging(mut self, logging: impl Into<AnyPlugin>) -> Self {
        self.logging = Some(logging.into());
        self
    }

    pub(super) fn output(self, output: &str) -> Self {
        let output = output.to_owned();
        self.settings(move |service| service.output(&output))
    }

    pub(super) fn program(mut self, words: impl IntoIterator<Item = impl Into<OsString>>) -> Self {
        self.program = Some(words.into_iter().map(Into::into).collect());
        self
    }
}

/// What one run left.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Ran {
    pub(super) status: u8,
    pub(super) stdout: String,
    pub(super) stderr: String,
}

/// A failed run that wrote one sentence and nothing else.
pub(super) fn failure(sentence: &str) -> Ran {
    Ran {
        status: 1,
        stdout: String::new(),
        stderr: format!("{sentence}\n"),
    }
}

/// The lines a run wrote to stderr, each with any lane glyph removed.
pub(super) fn lines(stderr: &str) -> Vec<String> {
    stderr
        .trim()
        .split('\n')
        .map(|line| match line.split_once(' ') {
            Some((glyph, rest)) if !glyph.is_ascii() && glyph.chars().count() == 1 => {
                rest.to_owned()
            }
            _ => line.to_owned(),
        })
        .collect()
}

/// The application under test, whose service plugin reads the sandbox's system folders.
pub(super) fn application(system: &SystemBox, scenario: &mut Scenario) -> GroupApplication {
    let mut settings = service(scenario.label, ["serve", "--port", "8080"]);
    if scenario.allowed {
        settings = settings.system();
    }
    if let Some(adjust) = &scenario.settings {
        settings = adjust(settings);
    }
    let mut plugins: Vec<AnyPlugin> = vec![format().into(), verbose().into()];
    plugins.extend(scenario.logging.take());
    plugins.append(&mut scenario.plugins);
    let plugin: AnyPlugin = settings
        .plugin_in(places_in(&system.root, scenario.owner))
        .into();
    if scenario.account_configured {
        let config = configuration::<serde_json::Value>(ConfigurationSettings::new(None));
        plugins.push(config.plugin.into());
    }
    plugins.push(if scenario.system_removed {
        plugin.with_options(|edits| {
            edits.named("system").disable();
            edits.named("account").disable();
        })
    } else if scenario.account_configured {
        plugin.with_options(|edits| {
            edits
                .named("account")
                .cli(false)
                .extend([CONFIG_INPUT.value(ConfigInputFacts::path("account"))]);
        })
    } else if !scenario.system_cli {
        plugin.with_options(|edits| {
            edits.named("system").cli(false);
            edits.named("account").cli(false);
        })
    } else if scenario.renamed {
        plugin.with_options(|edits| {
            edits.named("system").rename("machine");
            edits.named("account").rename("as-user");
        })
    } else {
        plugin
    });
    Application::new("notes")
        .plugins(plugins)
        .description("Keep notes in sync.")
        .command(
            Command::new("serve")
                .option("port", Opt::string())
                .action(|context: Context| async move { context.out.print("serving").await }),
        )
}

/// The answers of a system whose service starts and stays running, under the scenario's own.
fn answers_of(
    system: &SystemBox,
    argv: &[&str],
    scenario: &mut Scenario,
) -> HashMap<String, Vec<Answer>> {
    let state = running(system.platform);
    let installs = system.platform == "darwin" && argv.first() == Some(&"install");
    let mut answers = HashMap::from([
        (system.lookup("svc"), vec![system.account("svc")]),
        (system.lookup("root"), vec![system.account("root")]),
        (
            system.show.clone(),
            if installs {
                vec![Answer::code(113), state]
            } else {
                vec![state]
            },
        ),
    ]);
    answers.extend(scenario.answers.drain(..));
    answers
}

const PROGRAMS: [&str; 7] = [
    "systemctl",
    "loginctl",
    "launchctl",
    "getent",
    "dscl",
    "runuser",
    "sudo",
];

/// A scripted program's answers and how many times each call was made.
struct Script {
    answers: HashMap<String, Vec<Answer>>,
    used: Mutex<HashMap<String, usize>>,
    calls: Arc<Mutex<Vec<Call>>>,
}

impl Script {
    /// Records one call and answers it; a call no rule names exits 0.
    fn answer(&self, call: &ProgramCall) -> ProgramAnswer {
        let words = std::iter::once(call.command.as_str())
            .chain(call.args.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" ");
        self.calls.lock().unwrap().push(Call {
            env: call.env.clone(),
            words: words.clone(),
        });
        let mut used = self.used.lock().unwrap();
        let turn = used.entry(words.clone()).or_default();
        let answer = self
            .answers
            .get(&words)
            .map(|answers| answers[(*turn).min(answers.len() - 1)].clone())
            .unwrap_or_default();
        *turn += 1;
        ProgramAnswer::new().code(answer.code).stdout(answer.stdout)
    }
}

/// A mock process whose system folders, account database, and service managers live in the sandbox.
pub(super) fn process_for(
    system: &SystemBox,
    argv: &[&str],
    scenario: &mut Scenario,
) -> Arc<loomcli_testing::MockProcess> {
    system.calls.lock().unwrap().clear();
    let script = Arc::new(Script {
        answers: answers_of(system, argv, scenario),
        used: Mutex::default(),
        calls: Arc::clone(&system.calls),
    });
    let program = scenario
        .program
        .take()
        .unwrap_or_else(|| vec![system.program.clone().into()]);
    let mut fields = MockFields::new()
        .argv(std::iter::once("service").chain(argv.iter().copied()))
        .cwd(system.root.clone())
        .env("PATH", "/opt/tools")
        .home(scenario.home.take().unwrap_or_else(|| system.home.clone()))
        .platform(scenario.platform.unwrap_or(system.platform))
        .program_os(program)
        .release(ReleaseFacts::new(scenario.build))
        .uid(Some(scenario.uid))
        .waits(Waits::Instant);
    for (name, value) in scenario.env.drain(..) {
        fields = fields.env_os(name, value);
    }
    for name in PROGRAMS {
        let script = Arc::clone(&script);
        let missing = scenario.missing.contains(&name);
        fields = fields.script(name, move |call: ProgramCall| {
            let script = Arc::clone(&script);
            async move {
                if missing {
                    return Err(io::Error::new(io::ErrorKind::NotFound, "no such program"));
                }
                Ok(script.answer(&call))
            }
        });
    }
    mock_process(fields)
}

/// Runs `notes service <argv>` as root in the sandbox, and records its calls in the sandbox.
pub(super) async fn run_system(system: &SystemBox, argv: &[&str], mut scenario: Scenario) -> Ran {
    let process = process_for(system, argv, &mut scenario);
    let code = application(system, &mut scenario)
        .run(RunOptions::new().process(process.clone()))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}
