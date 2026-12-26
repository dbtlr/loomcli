//! The fixture of the service tests, ported from the reference's `fixtures/service-run-app.ts`,
//! `service-programs.ts`, `service-graph.ts`, and the sandbox of `service.test.ts`: an application
//! named `notes` that installs `service()` (and `format()` when the feature is on) and answers a few Commands, run on a mock
//! process whose `systemctl`, `loginctl`, and `launchctl` programs answer from a scenario and
//! record each call.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use loomcli_core::{
    AnyPlugin, Application, Build, Command, Context, Env, Group, KillSignal, LogEvent, NoInputs,
    NoResult, Opt, Plugin, ProcessHandle, ProcessSignal, ReleaseFacts, RunOptions,
};
#[cfg(feature = "format")]
use loomcli_plugins::format::format;
#[cfg(feature = "logging")]
use loomcli_plugins::logging::{FileDestination, LogTarget, LoggingDestination, logging};
use loomcli_plugins::service::service;
use loomcli_testing::{
    MockFields, MockProcess, MockTerminal, ProgramAnswer, StreamName, Waits, mock_process,
};
use serde_json::json;

pub mod deaf;

pub type App = Application<NoInputs, NoResult, Group>;

/// The user id the mock process reports.
pub const UID: u32 = 1000;
pub const SHOW: &str = "systemctl --user show com.acme.notes.service --property=ActiveState,SubState,MainPID,NRestarts,Result,ExecMainCode,ExecMainStatus";

/// What one run left.
#[derive(Debug, PartialEq, Eq)]
pub struct Ran {
    pub status: u8,
    pub stdout: String,
    pub stderr: String,
}

/// One call a fake manager received: its words and the `XDG_RUNTIME_DIR` it saw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Record {
    pub words: String,
    pub runtime: Option<String>,
}

/// One answer of a fake manager.
#[derive(Clone, Debug, Default)]
pub struct Answer {
    pub exit: i32,
    pub stdout: Option<String>,
    pub abort: bool,
    pub hang: bool,
    pub delay: Duration,
}

impl Answer {
    pub fn exit(exit: i32) -> Self {
        Self {
            exit,
            ..Self::default()
        }
    }

    pub fn stdout(text: &str) -> Self {
        Self {
            stdout: Some(text.to_owned()),
            ..Self::default()
        }
    }

    pub fn hang() -> Self {
        Self {
            hang: true,
            ..Self::default()
        }
    }

    pub fn abort(self) -> Self {
        Self {
            abort: true,
            ..self
        }
    }

    pub fn after(self, delay: Duration) -> Self {
        Self { delay, ..self }
    }
}

/// Answers keyed by a call's exact words, taken in turn with the last repeating.
pub type Answers = Vec<(String, Vec<Answer>)>;

/// One rule with a single answer.
pub fn one(call: impl Into<String>, answer: Answer) -> Answers {
    vec![(call.into(), vec![answer])]
}

/// One rule with several answers, taken in turn.
pub fn turns(call: impl Into<String>, answers: Vec<Answer>) -> Answers {
    vec![(call.into(), answers)]
}

/// Two sets of rules as one, where a call both name takes the second's answers.
pub fn both(first: Answers, mut second: Answers) -> Answers {
    second.extend(first);
    second
}

/// What the `installed` or `status` callback of a scenario does: add members of each kind, also
/// return reserved names, log one debug line and add nothing, or fail.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Callback {
    None,
    Extras,
    Reserved,
    Debug,
    Throw,
}

#[cfg(feature = "logging")]
#[derive(Clone)]
pub enum Logging {
    Console,
    Files(Vec<PathBuf>),
}

/// Observations of a configured output folder during install.
#[derive(Clone)]
pub struct OutputFolderWatch {
    pub path: PathBuf,
    pub at_manager_calls: Arc<Mutex<Vec<bool>>>,
    pub log_events: Arc<Mutex<Vec<LogEvent>>>,
}

impl OutputFolderWatch {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            at_manager_calls: Arc::default(),
            log_events: Arc::default(),
        }
    }
}

/// What a callback received, recorded for the test.
#[derive(Clone, Debug, PartialEq)]
pub struct CallbackLog {
    pub aborted: bool,
    pub platform: String,
    pub result: serde_json::Value,
}

/// The calls the fake managers received and how often each rule answered.
#[derive(Default)]
struct Calls {
    records: Vec<Record>,
    counts: HashMap<String, usize>,
}

/// A temporary sandbox with its fake managers' call log, removed when it drops.
pub struct Sandbox {
    pub root: PathBuf,
    pub cwd: PathBuf,
    pub config: PathBuf,
    pub home: PathBuf,
    pub state: PathBuf,
    calls: Arc<Mutex<Calls>>,
    /// What the `installed` or `status` callback received.
    pub callback_log: Arc<Mutex<Option<CallbackLog>>>,
    /// The signals a deaf call's child received.
    pub kills: Arc<Mutex<Vec<KillSignal>>>,
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

/// A fresh, empty directory under the workspace's scratch folder, named through no link.
fn temporary_root() -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let scratch = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.scratch/service-tests");
    fs::create_dir_all(&scratch).unwrap();
    loop {
        let root = scratch.join(format!(
            "{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        match fs::create_dir(&root) {
            Ok(()) => return fs::canonicalize(root).unwrap(),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => panic!("cannot make a service test sandbox: {error}"),
        }
    }
}

pub fn sandbox() -> Sandbox {
    let root = temporary_root();
    let sandbox = Sandbox {
        cwd: root.clone(),
        config: root.join("config"),
        home: root.join("home"),
        state: root.join("state"),
        root,
        calls: Arc::default(),
        callback_log: Arc::default(),
        kills: Arc::default(),
    };
    for directory in [&sandbox.config, &sandbox.home, &sandbox.state] {
        fs::create_dir_all(directory).unwrap();
    }
    sandbox
}

impl Sandbox {
    /// Every call the fake managers received, as their words.
    pub fn calls(&self) -> Vec<String> {
        self.records().into_iter().map(|call| call.words).collect()
    }

    pub fn records(&self) -> Vec<Record> {
        self.calls.lock().unwrap().records.clone()
    }

    /// Forgets the calls so far and every rule's count.
    pub fn clear_calls(&self) {
        let mut calls = self.calls.lock().unwrap();
        calls.records.clear();
        calls.counts.clear();
    }

    pub fn systemd_path(&self, label: &str) -> PathBuf {
        self.config
            .join("systemd")
            .join("user")
            .join(format!("{label}.service"))
    }

    pub fn launchd_path(&self, label: &str) -> PathBuf {
        self.home
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{label}.plist"))
    }

    pub fn linux_record(&self) -> PathBuf {
        self.state
            .join("notes")
            .join("installation")
            .join("service.json")
    }

    pub fn darwin_record(&self) -> PathBuf {
        self.home
            .join("Library")
            .join("Application Support")
            .join("notes")
            .join("installation")
            .join("service.json")
    }

    /// The path of the unit for a platform with the default label.
    pub fn unit_path(&self, platform: &str) -> PathBuf {
        if platform == "linux" {
            self.systemd_path("com.acme.notes")
        } else {
            self.launchd_path("com.acme.notes")
        }
    }

    pub fn record_path(&self, platform: &str) -> PathBuf {
        if platform == "linux" {
            self.linux_record()
        } else {
            self.darwin_record()
        }
    }

    /// The pinned systemd unit for the default settings in the sandbox.
    pub fn pinned_unit(&self) -> String {
        format!(
            "[Unit]\nDescription=Keep notes in sync.\nStartLimitIntervalSec=0\n\n[Service]\nExecStart=\"/opt/notes/bin/notes\" \"serve\" \"--port\" \"8080\"\nWorkingDirectory={}\nRestart=always\nRestartSec=10\nSuccessExitStatus=130 143\n\n[Install]\nWantedBy=default.target\n",
            self.home.display()
        )
    }

    /// The pinned launchd plist for the default settings in the sandbox.
    pub fn pinned_plist(&self) -> String {
        format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key>\n  <string>com.acme.notes</string>\n  <key>ProgramArguments</key>\n  <array>\n    <string>/opt/notes/bin/notes</string>\n    <string>serve</string>\n    <string>--port</string>\n    <string>8080</string>\n  </array>\n  <key>WorkingDirectory</key>\n  <string>{}</string>\n  <key>RunAtLoad</key>\n  <true/>\n  <key>KeepAlive</key>\n  <true/>\n  <key>ThrottleInterval</key>\n  <integer>10</integer>\n</dict>\n</plist>\n",
            self.home.display()
        )
    }

    /// The unit text a platform's default settings render.
    pub fn pinned(&self, platform: &str) -> String {
        if platform == "linux" {
            self.pinned_unit()
        } else {
            self.pinned_plist()
        }
    }
}

/// What a run needs besides the argument words.
#[derive(Clone)]
pub struct Scenario {
    #[cfg(feature = "logging")]
    pub logging: Option<Logging>,
    pub environment: Option<Env>,
    pub output: Option<String>,
    pub stop_timeout: Option<u64>,
    pub allow_root_install: bool,
    pub output_folder_watch: Option<OutputFolderWatch>,
    pub log_events: Option<Arc<Mutex<Vec<LogEvent>>>>,
    pub platform: String,
    /// The run's user id.
    pub uid: u32,
    pub program: Vec<std::ffi::OsString>,
    pub build: Build,
    pub label: String,
    pub run: Vec<String>,
    /// `None` is the default description, `Some(None)` no description.
    pub description: Option<Option<String>>,
    pub installed: Callback,
    pub status: Callback,
    /// Whether the application overrides the install view with its own text.
    pub override_install: bool,
    /// Whether the application overrides the status view with its own text.
    pub override_status: bool,
    /// Whether the application installs a German phrasebook and overrides both views with text
    /// that prints the author's member and each note.
    pub german_notes: bool,
    pub answers: Answers,
    pub env: Vec<(String, Option<String>)>,
    /// Variables whose values are outside UTF-8.
    pub native_env: Vec<(String, std::ffi::OsString)>,
    pub home: Option<String>,
    pub missing: Vec<String>,
    pub narrow_terminal: bool,
    /// The words of a call whose child ignores `SIGTERM`, and whether the run is sent `SIGTERM`
    /// shortly after it starts.
    pub deaf: Option<(String, bool)>,
    pub cancel_after: Option<Duration>,
    /// Whether the mock sleeps each wait for its length, for a case that measures time.
    pub real_waits: bool,
}

impl Default for Scenario {
    fn default() -> Self {
        Self {
            #[cfg(feature = "logging")]
            logging: None,
            environment: None,
            output: None,
            stop_timeout: None,
            allow_root_install: false,
            output_folder_watch: None,
            log_events: None,
            platform: "linux".to_owned(),
            uid: UID,
            program: vec!["/opt/notes/bin/notes".into()],
            build: Build::Distributed,
            label: "com.acme.notes".to_owned(),
            run: ["serve", "--port", "8080"]
                .iter()
                .map(|word| (*word).to_owned())
                .collect(),
            description: None,
            installed: Callback::None,
            status: Callback::None,
            override_install: false,
            override_status: false,
            german_notes: false,
            answers: Vec::new(),
            env: Vec::new(),
            native_env: Vec::new(),
            home: None,
            missing: Vec::new(),
            narrow_terminal: false,
            deaf: None,
            cancel_after: None,
            real_waits: false,
        }
    }
}

impl Scenario {
    /// Makes the mock sleep each wait for its length, so a paused clock measures it.
    pub fn real_waits(self) -> Self {
        Self {
            real_waits: true,
            ..self
        }
    }

    #[cfg(feature = "logging")]
    pub fn log_files(mut self, paths: impl IntoIterator<Item = impl Into<PathBuf>>) -> Self {
        self.logging = Some(Logging::Files(paths.into_iter().map(Into::into).collect()));
        self
    }

    #[cfg(feature = "logging")]
    pub fn log_to_console(mut self) -> Self {
        self.logging = Some(Logging::Console);
        self
    }

    pub fn environment(
        mut self,
        variables: impl IntoIterator<Item = (&'static str, &'static str)>,
    ) -> Self {
        self.environment = Some(
            variables
                .into_iter()
                .map(|(name, value)| (name.to_owned(), value.to_owned()))
                .collect(),
        );
        self
    }

    pub fn output(mut self, path: &str) -> Self {
        self.output = Some(path.to_owned());
        self
    }

    pub fn stop_timeout(mut self, milliseconds: u64) -> Self {
        self.stop_timeout = Some(milliseconds);
        self
    }

    pub fn platform(self, platform: &str) -> Self {
        Self {
            platform: platform.to_owned(),
            ..self
        }
    }

    /// Lets root install into another user's home.
    pub fn allow_root_install(self) -> Self {
        Self {
            allow_root_install: true,
            ..self
        }
    }

    /// Runs as another user id.
    pub fn uid(self, uid: u32) -> Self {
        Self { uid, ..self }
    }

    pub fn darwin() -> Self {
        Self::default().platform("darwin")
    }

    pub fn program(self, words: &[&str]) -> Self {
        self.program_os(words)
    }

    pub fn program_os(self, words: &[impl AsRef<std::ffi::OsStr>]) -> Self {
        Self {
            program: words.iter().map(|word| word.as_ref().to_owned()).collect(),
            ..self
        }
    }

    pub fn build(self, build: Build) -> Self {
        Self { build, ..self }
    }

    pub fn label(self, label: &str) -> Self {
        Self {
            label: label.to_owned(),
            ..self
        }
    }

    pub fn run(self, words: &[&str]) -> Self {
        Self {
            run: words.iter().map(|word| (*word).to_owned()).collect(),
            ..self
        }
    }

    pub fn description(self, description: Option<&str>) -> Self {
        Self {
            description: Some(description.map(str::to_owned)),
            ..self
        }
    }

    pub fn installed(self, installed: Callback) -> Self {
        Self { installed, ..self }
    }

    pub fn status(self, status: Callback) -> Self {
        Self { status, ..self }
    }

    pub fn override_status(self) -> Self {
        Self {
            override_status: true,
            ..self
        }
    }

    pub fn german_notes(self) -> Self {
        Self {
            german_notes: true,
            ..self
        }
    }

    pub fn override_install(self) -> Self {
        Self {
            override_install: true,
            ..self
        }
    }

    pub fn answers(self, answers: Answers) -> Self {
        Self { answers, ..self }
    }

    pub fn without_env(mut self, name: &str) -> Self {
        self.env.push((name.to_owned(), None));
        self
    }

    pub fn with_env(mut self, name: &str, value: &str) -> Self {
        self.env.push((name.to_owned(), Some(value.to_owned())));
        self
    }

    pub fn with_native_env(mut self, name: &str, value: &std::ffi::OsStr) -> Self {
        self.native_env.push((name.to_owned(), value.to_owned()));
        self
    }

    pub fn home(self, home: &str) -> Self {
        Self {
            home: Some(home.to_owned()),
            ..self
        }
    }

    pub fn missing(mut self, program: &str) -> Self {
        self.missing.push(program.to_owned());
        self
    }

    pub fn deaf(self, words: &str, term_after_start: bool) -> Self {
        Self {
            deaf: Some((words.to_owned(), term_after_start)),
            ..self
        }
    }

    pub fn narrow_terminal(self) -> Self {
        Self {
            narrow_terminal: true,
            ..self
        }
    }
}

/// The members a callback's behavior names, with the output of the `health` Command it invokes.
async fn members_of(
    behavior: Callback,
    log: &loomcli_core::Log,
    health: impl Future<Output = loomcli_core::InvocationOutcome>,
) -> Result<serde_json::Map<String, serde_json::Value>, loomcli_core::Error> {
    match behavior {
        Callback::Throw => {
            return Err(loomcli_core::FatalError::new("The callback failed.").into());
        }
        Callback::Debug => {
            log.debug("The callback ran.", ());
            return Ok(serde_json::Map::new());
        }
        Callback::None | Callback::Extras | Callback::Reserved => {}
    }
    let health = match health.await {
        loomcli_core::InvocationOutcome::Completed { output, .. } => output.trim().to_owned(),
        _ => "unknown".to_owned(),
    };
    let mut extras = json!({
        "health": health,
        "listen": "127.0.0.1:8080",
        "nothing": null,
        "port": 8080,
        "routes": ["/", "/notes"],
        "secure": false,
        "tls": { "enabled": false },
    });
    if behavior == Callback::Reserved {
        // A closure returns a JSON map, so a reserved name is no compile error, and Loom's value
        // wins at run time.
        extras["label"] = json!("com.evil.notes");
        extras["pid"] = json!(1);
    }
    let serde_json::Value::Object(members) = extras else {
        unreachable!("the members are an object");
    };
    Ok(members)
}

/// The localization plugin with a German phrasebook for the linger note.
#[cfg(feature = "localization")]
fn german() -> impl Into<AnyPlugin> {
    struct German;
    impl loomcli_plugins::phrasebooks::Service for German {
        fn linger(&self, label: &str) -> Option<String> {
            Some(format!(
                "Lingering ist aus, also hält {label} beim Abmelden an."
            ))
        }
    }
    loomcli_plugins::localization::localization().language(
        "de",
        loomcli_core::Phrasebook::new().module(loomcli_plugins::phrasebooks::service(German)),
    )
}

/// Replacements that print the author's `listen` member and each note in the run's language.
#[cfg(feature = "localization")]
fn noted_views() -> [loomcli_core::ViewOverride; 2] {
    use loomcli_core::{PhrasedData, View, ViewContext, localized_text, override_view};
    use loomcli_plugins::service::views::{
        ServiceInstallResult, ServiceStatusResult, service_install, service_status,
    };

    fn text(
        listen: Option<&serde_json::Value>,
        data: &impl PhrasedData,
        notes: &[String],
        context: &ViewContext,
    ) -> String {
        let listen = listen
            .and_then(|value| value.as_str())
            .unwrap_or("undefined");
        notes.iter().fold(format!("{listen}\n"), |lines, note| {
            lines + &localized_text(data, note, context) + "\n"
        })
    }

    [
        override_view(
            service_install(),
            View::new(|result: &ServiceInstallResult, context: &ViewContext| {
                let listen = result.extras.get("listen");
                text(listen, &result.install, &result.install.notes, context)
            }),
        ),
        override_view(
            service_status(),
            View::new(|result: &ServiceStatusResult, context: &ViewContext| {
                let listen = result.extras.get("listen");
                text(listen, &result.status, &result.status.notes, context)
            }),
        ),
    ]
}

/// The application `notes`: `format()` and `service()` beside a Command with options, a Command the
/// callbacks call, and a group.
pub fn application(sandbox: &Sandbox, scenario: &Scenario) -> App {
    let mut settings = service(&scenario.label, scenario.run.iter().map(String::as_str));
    if let Some(variables) = scenario.environment.clone() {
        settings = settings.environment(move |host, _| {
            let mut variables = variables.clone();
            variables.insert(
                "PATH".to_owned(),
                host.env.get("PATH").cloned().unwrap_or_default(),
            );
            Ok(variables)
        });
    }
    if let Some(output) = &scenario.output {
        settings = settings.output(output);
    }
    if scenario.allow_root_install {
        settings = settings.allow_root_install();
    }
    if let Some(timeout) = scenario.stop_timeout {
        settings = settings.stop_timeout(timeout);
    }
    if scenario.installed != Callback::None {
        let log = Arc::clone(&sandbox.callback_log);
        let behavior = scenario.installed;
        settings = settings.installed(move |installed| {
            let log = Arc::clone(&log);
            Box::pin(async move {
                *log.lock().unwrap() = Some(CallbackLog {
                    aborted: installed.signal.is_cancelled(),
                    platform: installed.host.platform.clone(),
                    result: serde_json::to_value(installed.result).unwrap(),
                });
                let health = installed.invoke(
                    &["health"],
                    loomcli_core::InvocationValues::new(),
                    loomcli_core::InvokeOptions::new(),
                );
                members_of(behavior, &installed.log, health).await
            })
        });
    }
    if scenario.status != Callback::None {
        let log = Arc::clone(&sandbox.callback_log);
        let behavior = scenario.status;
        settings = settings.status(move |status| {
            let log = Arc::clone(&log);
            Box::pin(async move {
                *log.lock().unwrap() = Some(CallbackLog {
                    aborted: status.signal.is_cancelled(),
                    platform: status.host.platform.clone(),
                    result: serde_json::to_value(status.result).unwrap(),
                });
                let health = status.invoke(
                    &["health"],
                    loomcli_core::InvocationValues::new(),
                    loomcli_core::InvokeOptions::new(),
                );
                members_of(behavior, &status.log, health).await
            })
        });
    }
    let mut plugins: Vec<AnyPlugin> = Vec::new();
    let events = scenario.log_events.as_ref().or_else(|| {
        scenario
            .output_folder_watch
            .as_ref()
            .map(|watch| &watch.log_events)
    });
    if let Some(events) = events {
        let events = Arc::clone(events);
        plugins.push(
            Plugin::new("fixture/observer")
                .on_log(move |event, _| {
                    events.lock().unwrap().push(event.clone());
                })
                .into(),
        );
        #[cfg(feature = "verbose")]
        plugins.push(loomcli_plugins::verbose::verbose().into());
    }
    #[cfg(feature = "format")]
    plugins.push(format().into());
    #[cfg(feature = "logging")]
    match &scenario.logging {
        Some(Logging::Console) => plugins.push(logging().target(LogTarget::Stderr).into()),
        Some(Logging::Files(paths)) => {
            let files = paths
                .iter()
                .map(|path| {
                    FileDestination::new()
                        .file(path.to_string_lossy())
                        .level(loomcli_core::LogLevel::Error)
                        .into()
                })
                .collect::<Vec<LoggingDestination>>();
            plugins.push(logging().destinations(files).into());
        }
        None => {}
    }
    plugins.push(settings.into());
    #[cfg(feature = "localization")]
    if scenario.german_notes {
        plugins.push(german().into());
    }
    let mut app = Application::new("notes").plugins(plugins);
    if scenario.override_install {
        use loomcli_plugins::service::views::{
            ServiceInstallResult, ServiceStart, service_install,
        };
        app = app.overrides([loomcli_core::override_view(
            service_install(),
            loomcli_core::View::new(
                |result: &ServiceInstallResult, _: &loomcli_core::ViewContext| {
                    let how = if result.install.start == ServiceStart::Now {
                        "up"
                    } else {
                        "waiting for a login"
                    };
                    let listen = result.extras.get("listen").and_then(|value| value.as_str());
                    format!(
                        "{} is {how} on {}.\n",
                        result.install.label,
                        listen.unwrap_or("undefined")
                    )
                },
            ),
        )]);
    }
    if scenario.override_status {
        use loomcli_plugins::service::views::{ServiceStatusResult, service_status};
        app = app.overrides([loomcli_core::override_view(
            service_status(),
            loomcli_core::View::new(
                |result: &ServiceStatusResult, _: &loomcli_core::ViewContext| {
                    let listen = result.extras.get("listen").and_then(|value| value.as_str());
                    format!(
                        "{} is {} on {}.\n",
                        result.status.label,
                        result.status.state,
                        listen.unwrap_or("undefined")
                    )
                },
            ),
        )]);
    }
    #[cfg(feature = "localization")]
    if scenario.german_notes {
        app = app.overrides(noted_views());
    }
    let app = match &scenario.description {
        Some(None) => app,
        Some(Some(description)) => app.description(description.clone()),
        None => app.description("Keep notes in sync."),
    };
    let serve = Command::new("serve")
        .description("Serve the notes.")
        .option("port", Opt::string().description("The port to serve on."));
    app.command(serve.action(|context: Context| async move { context.out.print("serving").await }))
        .command(
            Command::new("health")
                .description("Report the health.")
                .action(|context: Context| async move { context.out.print("ok, v1.5.0").await }),
        )
        .command(
            Command::new("cache")
                .description("Manage the cache.")
                .command(
                    Command::new("clear")
                        .description("Clear the cache.")
                        .action(
                            |context: Context| async move { context.out.print("cleared").await },
                        ),
                ),
        )
}

/// The cell the scripts raise the run's interrupt through, filled once the process exists.
type ProcessCell = Arc<OnceLock<Arc<MockProcess>>>;

/// The fake program of one manager: it records the call, answers from the scenario's rules, and
/// raises an interrupt for an answer that aborts the run.
fn manager_program(
    name: &'static str,
    calls: Arc<Mutex<Calls>>,
    answers: Answers,
    missing: bool,
    cell: ProcessCell,
    output_folder_watch: Option<OutputFolderWatch>,
) -> impl Fn(
    loomcli_testing::ProgramCall,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = io::Result<ProgramAnswer>> + Send>>
+ Send
+ Sync
+ 'static {
    move |call| {
        let calls = Arc::clone(&calls);
        let answers = answers.clone();
        let cell = Arc::clone(&cell);
        let output_folder_watch = output_folder_watch.clone();
        Box::pin(async move {
            if missing {
                return Err(io::Error::new(io::ErrorKind::NotFound, "no such program"));
            }
            if let Some(watch) = output_folder_watch {
                watch
                    .at_manager_calls
                    .lock()
                    .unwrap()
                    .push(watch.path.is_dir());
            }
            let words = std::iter::once(name.to_owned())
                .chain(call.args.iter().cloned())
                .collect::<Vec<_>>()
                .join(" ");
            let answer = {
                let mut calls = calls.lock().unwrap();
                calls.records.push(Record {
                    words: words.clone(),
                    runtime: call.env.get("XDG_RUNTIME_DIR").cloned(),
                });
                let used = calls.counts.get(&words).copied().unwrap_or(0);
                calls.counts.insert(words.clone(), used + 1);
                answers
                    .iter()
                    .find(|(each, _)| *each == words)
                    .map(|(_, results)| results[used.min(results.len() - 1)].clone())
                    .unwrap_or_default()
            };
            if answer.abort {
                cell.get().unwrap().raise(ProcessSignal::Int);
            }
            if answer.hang {
                std::future::pending::<()>().await;
            }
            if !answer.delay.is_zero() {
                tokio::time::sleep(answer.delay).await;
            }
            Ok(ProgramAnswer::new()
                .code(answer.exit)
                .stdout(
                    answer
                        .stdout
                        .unwrap_or_else(|| "manager output\n".to_owned()),
                )
                .stderr("manager diagnostics\n"))
        })
    }
}

/// The mock process facts of a run in the sandbox against the fake managers the scenario
/// describes.
fn fields_of(
    sandbox: &Sandbox,
    argv: &[&str],
    scenario: &Scenario,
    cell: &ProcessCell,
) -> MockFields {
    let home = scenario
        .home
        .clone()
        .unwrap_or_else(|| sandbox.home.to_string_lossy().into_owned());
    let mut env: BTreeMap<String, String> = [
        ("HOME", home.clone()),
        ("PATH", "/usr/bin".to_owned()),
        (
            "XDG_CONFIG_HOME",
            sandbox.config.to_string_lossy().into_owned(),
        ),
        ("XDG_RUNTIME_DIR", "/run/user/given".to_owned()),
        (
            "XDG_STATE_HOME",
            sandbox.state.to_string_lossy().into_owned(),
        ),
    ]
    .into_iter()
    .map(|(name, value)| (name.to_owned(), value))
    .collect();
    for (name, value) in &scenario.env {
        match value {
            Some(value) => env.insert(name.clone(), value.clone()),
            None => env.remove(name),
        };
    }
    let mut fields = MockFields::new()
        .argv(argv.iter().copied())
        .cwd(sandbox.cwd.clone())
        .platform(scenario.platform.clone())
        .uid(Some(scenario.uid))
        .program_os(scenario.program.clone())
        .release(ReleaseFacts::new(scenario.build))
        .waits(if scenario.real_waits {
            Waits::Real
        } else {
            Waits::Instant
        })
        .home(home);
    for (name, value) in &env {
        fields = fields.env(name, value);
    }
    for (name, value) in &scenario.native_env {
        fields = fields.env_os(name, value);
        if name == "HOME" {
            fields = fields.home(value);
        }
    }
    if scenario.narrow_terminal {
        fields = fields
            .terminal(MockTerminal::new(20, 24).streams([StreamName::Stdout, StreamName::Stderr]));
    }
    let mut answers = scenario.answers.clone();
    if scenario.platform == "linux"
        && matches!(argv.get(1), Some(&("install" | "start" | "restart")))
    {
        answers.extend(one(
            SHOW.replace("com.acme.notes", &scenario.label),
            Answer::stdout("ActiveState=active\nMainPID=4120\n"),
        ));
    }
    for name in ["systemctl", "loginctl", "launchctl"] {
        fields = fields.script(
            name,
            manager_program(
                name,
                Arc::clone(&sandbox.calls),
                answers.clone(),
                scenario.missing.iter().any(|each| each == name),
                Arc::clone(cell),
                scenario.output_folder_watch.clone(),
            ),
        );
    }
    fields
}

/// Runs `notes ...argv` in the sandbox against the fake managers the scenario describes.
pub async fn run(sandbox: &Sandbox, argv: &[&str], scenario: &Scenario) -> Ran {
    run_waited(sandbox, argv, scenario).await.0
}

/// As `run`, with each wait the run asked of the process handle, in call order.
pub async fn run_waited(
    sandbox: &Sandbox,
    argv: &[&str],
    scenario: &Scenario,
) -> (Ran, Vec<Duration>) {
    sandbox.calls.lock().unwrap().counts.clear();
    let cell: ProcessCell = Arc::default();
    let fields = fields_of(sandbox, argv, scenario, &cell);
    let process = mock_process(fields);
    let _ = cell.set(Arc::clone(&process));
    let application = application(sandbox, scenario);
    let handle: Arc<dyn ProcessHandle> = match &scenario.deaf {
        Some((words, term_after_start)) => Arc::new(deaf::Deaf {
            inner: Arc::clone(&process),
            deafness: deaf::Deafness {
                words: words.clone(),
                term_after_start: *term_after_start,
                kills: Arc::clone(&sandbox.kills),
            },
        }),
        None => Arc::clone(&process) as Arc<dyn ProcessHandle>,
    };
    let run = application.run(RunOptions::new().process(handle));
    let code = if let Some(delay) = scenario.cancel_after {
        tokio::select! {
            biased;
            code = run => code,
            _ = async {
                tokio::time::sleep(delay).await;
                process.raise(ProcessSignal::Int);
                std::future::pending::<()>().await;
            } => unreachable!("the cancellation branch keeps polling the run"),
        }
    } else {
        run.await
    };
    let ran = Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    };
    (ran, process.waited())
}

/// What `argv` words would print through the result view `view`, selected without the formatter:
/// the Command at `path` invoked by name on the same mock process as `run`. `None` when it did
/// not complete.
pub async fn invoke_view(
    sandbox: &Sandbox,
    path: &[&str],
    view: &str,
    scenario: &Scenario,
) -> Option<String> {
    let cell: ProcessCell = Arc::default();
    let process = mock_process(fields_of(sandbox, &[], scenario, &cell));
    let _ = cell.set(Arc::clone(&process));
    let application = application(sandbox, scenario);
    match application
        .invoke(
            path,
            loomcli_core::InvocationValues::new(),
            loomcli_core::InvokeOptions::new().view(view),
            Some(Arc::clone(&process) as Arc<dyn ProcessHandle>),
        )
        .await
    {
        loomcli_core::InvocationOutcome::Completed { output, .. } => Some(output),
        _ => None,
    }
}

/// The lines a run wrote to stderr, each with any lane glyph and the space after it removed.
pub fn lines(stderr: &str) -> Vec<String> {
    stderr
        .trim()
        .split('\n')
        .map(|line| {
            let mut characters = line.chars();
            match (characters.next(), characters.next()) {
                (Some(first), Some(' ')) if !first.is_ascii() => characters.as_str().to_owned(),
                _ => line.to_owned(),
            }
        })
        .collect()
}

/// A run's whole output as a `Ran`.
pub fn ran(status: u8, stdout: &str, stderr: &str) -> Ran {
    Ran {
        status,
        stdout: stdout.to_owned(),
        stderr: stderr.to_owned(),
    }
}

/// `sha256:` and the lowercase hexadecimal digest of some text.
pub fn digest_of(text: &str) -> String {
    loomcli_plugins::installation_test_support::digest_of(text.as_bytes())
}

/// The plugin's file as the installed-files module writes it once a unit is committed.
pub fn committed_record(directories: &[&Path], path: &Path, text: &str) -> String {
    let document = json!({
        "format": 1,
        "state": "committed",
        "directories": directories.iter().map(|each| each.to_string_lossy()).collect::<Vec<_>>(),
        "files": [{ "path": path.to_string_lossy(), "digest": digest_of(text) }],
    });
    format!("{document}\n")
}

/// The install view of a unit the start window saw running, with no notes and no output.
pub fn started_text(unit: &Path, written: bool, pid: Option<u32>) -> String {
    let headline = match pid {
        Some(pid) => format!("Installed com.acme.notes and started it (pid {pid})."),
        None => "Installed com.acme.notes and started it.".to_owned(),
    };
    let how = if written { "written" } else { "unchanged" };
    format!(
        "{headline}\n  unit  {} ({how})\n  next  Run notes service status to check on it.\n",
        unit.display()
    )
}

/// The session read install makes on systemd once the start window passed.
pub fn linger_read() -> String {
    format!("loginctl show-user {UID} --property=State --property=Linger")
}

/// The session check install, start, and restart make on launchd before they start the agent.
pub fn domain_read() -> String {
    format!("launchctl print {}", domain())
}

/// The answers for a `gui/<uid>` domain with no login session, by the code launchctl gives.
pub fn no_session(code: i32) -> Answers {
    let agent = agent("com.acme.notes");
    both(
        both(
            one(domain_read(), Answer::exit(code)),
            one(format!("launchctl print {agent}"), Answer::exit(code)),
        ),
        one(format!("launchctl bootout {agent}"), Answer::exit(code)),
    )
}

/// The note a domain with no login session adds.
pub const NO_SESSION_NOTE: &str =
    "There is no login session, so com.acme.notes starts when you log in.";

/// The domain the fake managers' user owns.
pub fn domain() -> String {
    format!("gui/{UID}")
}

/// The launchd target of a label.
pub fn agent(label: &str) -> String {
    format!("{}/{label}", domain())
}

/// The answers that report a launchd agent is not loaded.
pub fn not_loaded() -> Answers {
    one(
        format!("launchctl print {}", agent("com.acme.notes")),
        Answer::exit(113),
    )
}

/// The answers that report a loaded launchd agent.
pub fn loaded() -> Answers {
    one(
        format!("launchctl print {}", agent("com.acme.notes")),
        Answer::stdout("\tstate = running\n"),
    )
}

/// After an optional wait to unload, the fake agent runs once bootstrap is accepted.
pub fn bootstrapping(label: &str, before: impl IntoIterator<Item = Answer>) -> Answers {
    turns(
        format!("launchctl print {}", agent(label)),
        before
            .into_iter()
            .chain([Answer::exit(113), Answer::stdout("\tstate = running\n")])
            .collect(),
    )
}

/// The reports and commands of the service's stability cases, for one fake manager.
pub struct ObservedService {
    pub scenario: Scenario,
    pub status: String,
    pub session: String,
    pub report: String,
    pub path: PathBuf,
    pub record: PathBuf,
    pub linux: bool,
}

impl ObservedService {
    pub fn new(sandbox: &Sandbox, platform: &str) -> Self {
        let linux = platform == "linux";
        let (status, session, report, record) = if linux {
            (
                SHOW.to_owned(),
                format!("loginctl show-user {UID} --property=State --property=Linger"),
                "systemctl --user status com.acme.notes.service".to_owned(),
                sandbox.linux_record(),
            )
        } else {
            let print = format!("launchctl print {}", agent("com.acme.notes"));
            (
                print.clone(),
                format!("launchctl print {}", domain()),
                print,
                sandbox.darwin_record(),
            )
        };
        Self {
            scenario: Scenario::default().platform(platform),
            status,
            session,
            report,
            path: sandbox.unit_path(platform),
            record,
            linux,
        }
    }

    /// Creates the unit file so status reports an installed service and can call the callback.
    pub fn write_unit(&self) {
        fs::create_dir_all(self.path.parent().unwrap()).unwrap();
        fs::write(&self.path, "").unwrap();
    }

    /// A running process with a prior exit and the given restart count.
    pub fn running(&self, pid: u32, restarts: u32) -> Answer {
        if self.linux {
            Answer::stdout(&format!(
                "ActiveState=active\nMainPID={pid}\nNRestarts={restarts}\nResult=exit-code\nExecMainCode=exited\nExecMainStatus=78\n"
            ))
        } else {
            Answer::stdout(&format!(
                "\tstate = running\n\tpid = {pid}\n\truns = {}\n\tlast exit code = 78: EX_CONFIG\n",
                restarts + 1
            ))
        }
    }

    pub fn after_bootstrap(&self, answers: Vec<Answer>) -> Scenario {
        let first = (!self.linux).then(|| Answer::exit(113));
        self.scenario.clone().answers(turns(
            &self.status,
            first.into_iter().chain(answers).collect(),
        ))
    }
}
