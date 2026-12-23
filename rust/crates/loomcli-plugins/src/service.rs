//! The service plugin: runs one of the application's own Commands as a per-user service the
//! platform supervises, a systemd user unit on Linux and a launchd user agent on macOS, and starts,
//! stops, restarts, reports on, and removes it.
//!
//! [`service()`] contributes the `service` Command group, a graph check, and the declared views
//! [`views::service_install`] and [`views::service_status`]. Its six children are `install`, which writes the unit, records it in
//! the installation record's file `service.json`, loads it, and starts it, or on launchd with no
//! login session leaves it to start at the next login, and sends a [`ServiceInstallResult`] with
//! the views `text` and `json`; `uninstall`; `start`; `stop`; `restart`; and `status`, whose result
//! is a [`ServiceStatusResult`] with the views `text` and `json`. Every call to `systemctl --user`, `loginctl`,
//! and `launchctl` goes through `host.spawn`, so a test scripts the programs on the mock process.
//! Start confirmation and `status --check` compare manager readings three seconds apart. A failed
//! check exits 1 and leaves the unit file and its installation record in place.
//!
//! `install` is refused for a build that is not distributed. The plugin never touches a file it did
//! not record: a file at the unit's path that the record does not list refuses the install and the
//! uninstall.
//!
//! The required settings are the unit's reverse-DNS `label` and the `run` words the unit runs the
//! application with. The builder can also set the unit's environment, output file, and stop
//! timeout. A label outside the grammar panics at the [`service()`] call with the
//! `@loomcli/plugins/service/settings` diagnostic. On every graph build the plugin checks that the
//! `run` words route to a Command that has an action; words that do not fail the build with
//! `@loomcli/plugins/service/run-unrouted`.
//!
//! Install it once. A root with an action may declare arguments beside the plugin's Commands: an
//! exact Command name routes to the plugin's Command, and the root handles other plain words
//! itself.
//!
//! ```
//! use loomcli_core::{Application, Command, Context};
//! use loomcli_plugins::service::service;
//! use serde_json::json;
//!
//! let serve = Command::new("serve").action(|context: Context| async move {
//!     context.out.print("serving").await
//! });
//! let application = Application::new("notes")
//!     .description("Keep notes in sync.")
//!     .plugins((service("com.acme.notes", ["serve"])
//!         // Members status adds to its result once the unit is installed.
//!         .status(|status| {
//!             Box::pin(async move {
//!                 let health = if status.result.running { "ok" } else { "down" };
//!                 Ok(serde_json::Map::from_iter([("health".to_owned(), json!(health))]))
//!             })
//!         }),))
//!     .command(serve);
//! # let _ = application;
//! ```

mod backend;
mod children;
mod install;
mod launchd;
mod manager;
mod members;
pub(crate) mod messages;

/// The children whose record refusal a sentence names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Child {
    Install,
    Uninstall,
}

impl Child {
    pub(super) fn word(self) -> &'static str {
        match self {
            Child::Install => "install",
            Child::Uninstall => "uninstall",
        }
    }
}

mod route;
mod settings;
mod stability;
mod status;
mod systemd;
#[cfg(test)]
mod tests;
mod unit;
pub mod views;

use std::num::NonZeroU64;
use std::sync::Arc;

use loomcli_core::{
    AnyPlugin, BoxFuture, Command, Context, Env, Error, Group, Host, Inputs, InvocationOutcome,
    InvocationValues, InvokeOptions, Log, NoInputs, NoResult, Plugin, Registration, ResultViews,
    RunSignal, ShutdownEvent, ValueResult, ViewContribution,
};
use serde_json::{Map, Value};

use self::backend::SessionReading;
use self::children::{ChildRun, Control, control, install_child, prepare, uninstall_child};
use self::manager::OnShutdown;
use self::stability::{check_failure, compare};
use self::status::{Subject, logs_of, output_of};
use crate::PACKAGE_NAME;
use crate::format::json;
use crate::installation::exists;

pub use self::install::{ServiceInstall, ServiceInstallResult, ServiceManager, ServiceStart};
pub use self::status::{
    ServiceConsoleCapture, ServiceFile, ServiceLogs, ServiceSession, ServiceStatus,
    ServiceStatusResult,
};

/// The members a `status` callback adds to the status result, or the error that fails `status` on
/// the ordinary failure path.
pub type StatusMembers = Result<Map<String, Value>, Error>;

/// The `status` callback an application sets: called once by `status` for an installed unit.
type StatusCallback =
    Box<dyn for<'a> Fn(StatusContext<'a>) -> BoxFuture<'a, StatusMembers> + Send + Sync>;

type Environment = Box<dyn Fn(&Host) -> Result<Env, Error> + Send + Sync>;

/// The members an `installed` callback adds to the install result, or the error that fails
/// `install` on the ordinary failure path.
pub type InstalledMembers = Result<Map<String, Value>, Error>;

/// The `installed` callback an application sets: called once by `install` with its result.
type InstalledCallback =
    Box<dyn for<'a> Fn(InstalledContext<'a>) -> BoxFuture<'a, InstalledMembers> + Send + Sync>;

/// What the `installed` callback receives from `install`.
#[non_exhaustive]
pub struct InstalledContext<'a> {
    /// What Loom installed and how it starts.
    pub result: &'a ServiceInstall,
    /// The run's host.
    pub host: Arc<Host>,
    /// The run signal.
    pub signal: RunSignal,
    /// The run's log.
    pub log: Log,
    context: &'a Context<NoInputs, ValueResult<ServiceInstallResult>>,
}

impl InstalledContext<'_> {
    /// Runs another Command of this run's graph by name, as the `install` action's own `invoke`
    /// does.
    pub async fn invoke<M: Send + 'static>(
        &self,
        path: &[&str],
        values: InvocationValues,
        options: InvokeOptions<M>,
    ) -> InvocationOutcome<M> {
        self.context.invoke(path, values, options).await
    }
}

/// What the `status` callback receives from `status`.
#[non_exhaustive]
pub struct StatusContext<'a> {
    /// What `status` read.
    pub result: &'a ServiceStatus,
    /// The run's host.
    pub host: Arc<Host>,
    /// The run signal.
    pub signal: RunSignal,
    /// The run's log.
    pub log: Log,
    context: &'a Context<StatusInputs, ValueResult<ServiceStatusResult>>,
}

impl StatusContext<'_> {
    /// Runs another Command of this run's graph by name, as the `status` action's own `invoke`
    /// does.
    pub async fn invoke<M: Send + 'static>(
        &self,
        path: &[&str],
        values: InvocationValues,
        options: InvokeOptions<M>,
    ) -> InvocationOutcome<M> {
        self.context.invoke(path, values, options).await
    }
}

/// The service plugin's settings builder.
#[must_use]
pub struct Service {
    label: String,
    run: Vec<String>,
    environment: Option<Environment>,
    output: Option<String>,
    stop_timeout: Option<NonZeroU64>,
    installed: Option<InstalledCallback>,
    status: Option<StatusCallback>,
}

/// The service plugin. `label` is the unit's reverse-DNS name, such as `com.acme.notes`, and `run`
/// the argument words the unit runs the application with, such as `["serve"]`.
///
/// # Panics
///
/// At this call, with the `@loomcli/plugins/service/settings` diagnostic, for a label outside the
/// grammar: two or more segments joined by `.`, each a letter or digit followed by letters, digits,
/// and `-`, and 247 characters at most.
#[track_caller]
pub fn service(label: &str, run: impl IntoIterator<Item = impl Into<String>>) -> Service {
    settings::judge_label(label);
    Service {
        label: label.to_owned(),
        run: run.into_iter().map(Into::into).collect(),
        environment: None,
        output: None,
        stop_timeout: None,
        installed: None,
        status: None,
    }
}

impl Service {
    /// Sets the unit's environment from the host running `service install`. The values are
    /// written into the unit file, which has mode `600`, so only the account that installs the
    /// service, and root, can read them. A callback error fails install through the ordinary
    /// failure path.
    pub fn environment<F>(mut self, environment: F) -> Self
    where
        F: Fn(&Host) -> Result<Env, Error> + Send + Sync + 'static,
    {
        self.environment = Some(Box::new(environment));
        self
    }

    /// Sends the unit's stdout and stderr to the same file. A relative path resolves from the
    /// host's home. Install creates the file's parent folder, and the manager opens the file.
    ///
    /// # Panics
    ///
    /// An empty path raises the `@loomcli/plugins/service/settings` diagnostic at this call.
    #[track_caller]
    pub fn output(mut self, path: impl Into<String>) -> Self {
        let path = path.into();
        settings::judge_output(&path);
        self.output = Some(path);
        self
    }

    /// Sets the manager's stop timeout in milliseconds. Set it above the Application's shutdown
    /// timeout. Loom writes launchd's `ExitTimeOut` in whole seconds rounded up. On macOS 26.4
    /// and later, launchd caps the effective timeout at 60 seconds.
    ///
    /// # Panics
    ///
    /// Zero raises the `@loomcli/plugins/service/settings` diagnostic at this call.
    #[track_caller]
    pub fn stop_timeout(mut self, milliseconds: u64) -> Self {
        self.stop_timeout = Some(settings::judge_stop_timeout(milliseconds));
        self
    }

    /// Members `install` adds to its result after Loom's own, under either start. The
    /// callback is called once, after Loom builds the result and before it sends it, and returns a
    /// JSON map, written `|installed| Box::pin(async move { … })`. Its members follow Loom's in the
    /// map's order; a string, number, or boolean prints as a row of the text view, and any other
    /// value appears in JSON alone. A name a member of [`ServiceInstall`] takes is reserved, even
    /// where Loom omits the member, and is dropped at run time. A callback that returns an error
    /// takes the ordinary failure path, with the unit left installed and no result sent.
    ///
    /// ```
    /// use loomcli_plugins::service::service;
    /// use serde_json::json;
    ///
    /// let settings = service("com.acme.notes", ["serve"]).installed(|_installed| {
    ///     Box::pin(async move {
    ///         Ok(serde_json::Map::from_iter([(
    ///             "listen".to_owned(),
    ///             json!("127.0.0.1:8080"),
    ///         )]))
    ///     })
    /// });
    /// # let _ = settings;
    /// ```
    pub fn installed<F>(mut self, installed: F) -> Self
    where
        F: for<'a> Fn(InstalledContext<'a>) -> BoxFuture<'a, InstalledMembers>
            + Send
            + Sync
            + 'static,
    {
        self.installed = Some(Box::new(installed));
        self
    }

    /// Members `status` adds to its result after Loom's own, once the unit is installed. The
    /// callback is called once with the result `status` built from its final reading, whatever state
    /// that is, and returns a JSON map, written `|status| Box::pin(async move { … })`. Its members
    /// follow Loom's in the map's order; a string, number, or boolean prints as a row of the text
    /// view, and any other value appears in JSON alone. A name a member of [`ServiceStatus`] takes
    /// is reserved, even where Loom omits the member, and is dropped at run time. A callback that
    /// returns an error takes the ordinary failure path, with no report sent.
    ///
    /// ```
    /// use loomcli_plugins::service::service;
    /// use serde_json::json;
    ///
    /// let settings = service("com.acme.notes", ["serve"]).status(|status| {
    ///     Box::pin(async move {
    ///         let health = if status.result.running { "ok" } else { "down" };
    ///         Ok(serde_json::Map::from_iter([("health".to_owned(), json!(health))]))
    ///     })
    /// });
    /// # let _ = settings;
    /// ```
    pub fn status<F>(mut self, status: F) -> Self
    where
        F: for<'a> Fn(StatusContext<'a>) -> BoxFuture<'a, StatusMembers> + Send + Sync + 'static,
    {
        self.status = Some(Box::new(status));
        self
    }

    /// The plugin: the `service` group, the graph check of the `run` words, and the declared
    /// install and status views. Its identity is `@loomcli/plugins/service`.
    pub fn plugin(self) -> Plugin {
        let run = self.run.clone();
        Plugin::new(format!("{PACKAGE_NAME}/service"))
            .commands([service_command(self)])
            .views([
                ViewContribution::from(views::service_install()),
                ViewContribution::from(views::service_status()),
            ])
            .on_graph_built(move |graph| route::judge_run(graph, &run))
    }
}

impl From<Service> for AnyPlugin {
    fn from(settings: Service) -> Self {
        settings.plugin().into()
    }
}

/// The run a child acts on, read from its action context.
fn child_run<'a, I, R>(
    context: &'a Context<I, R>,
    label: &'a str,
    on_shutdown: OnShutdown<'a>,
) -> ChildRun<'a> {
    ChildRun {
        log: &context.log,
        name: &context.graph.name,
        description: context.graph.description.as_deref(),
        label,
        host: &context.host,
        signal: &context.signal,
        on_shutdown,
    }
}

/// The shutdown registration of a context, as the manager calls take it.
fn shutdown_of<I: Sync, R: Sync>(
    context: &Context<I, R>,
) -> impl Fn(Box<dyn FnOnce(ShutdownEvent) + Send>) -> Registration + Send + Sync + '_ {
    move |handler| context.on_shutdown(handler)
}

/// What a child with no result does.
#[derive(Clone, Copy)]
enum Verb {
    Uninstall,
    Control(Control),
}

/// One child with no arguments and no options, its action reading the run.
fn child(settings: &Arc<Service>, name: &str, description: &str, verb: Verb) -> Command {
    let settings = Arc::clone(settings);
    Command::new(name)
        .description(description)
        .action(move |context: Context| {
            let settings = Arc::clone(&settings);
            async move {
                let on_shutdown = shutdown_of(&context);
                let run = child_run(&context, &settings.label, &on_shutdown);
                match verb {
                    Verb::Uninstall => uninstall_child(&run, &context.out).await,
                    Verb::Control(each) => control(&run, &context.out, each).await,
                }
            }
        })
}

#[derive(Inputs)]
struct StatusInputs {
    /// Exit with 1 unless the service stays running for three seconds.
    #[option]
    check: bool,
}

/// `install`: the checks, the unit written, recorded, and started, then one result: Loom's
/// members read once the unit is in place, with the author's members merged after them.
fn install_command(
    settings: &Arc<Service>,
) -> Command<NoInputs, ValueResult<ServiceInstallResult>> {
    let settings = Arc::clone(settings);
    let views = ResultViews::new()
        .declared("text", views::service_install())
        .view("json", json::<ServiceInstallResult>())
        .default_view("text");
    Command::new("install")
        .description("Install the service and start it.")
        .result(views)
        .action(
            move |context: Context<NoInputs, ValueResult<ServiceInstallResult>>| {
                let settings = Arc::clone(&settings);
                async move {
                    let on_shutdown = shutdown_of(&context);
                    let run = child_run(&context, &settings.label, &on_shutdown);
                    let installed = install_child(&run, &context.out, &settings).await?;
                    let output = installed.prepared.output_path(&settings).map(output_of);
                    let logs = logs_of(&context.graph, &context.host, output.is_some())?;
                    let status_command = format!("{} service status", context.graph.name);
                    let result = ServiceInstall::of(&installed, output, logs, status_command);
                    let extras = match &settings.installed {
                        Some(installed) => {
                            installed(InstalledContext {
                                result: &result,
                                host: Arc::clone(&context.host),
                                signal: context.signal.clone(),
                                log: context.log.clone(),
                                context: &context,
                            })
                            .await?
                        }
                        None => Map::new(),
                    };
                    context
                        .out
                        .results(ServiceInstallResult::merged(result, extras))
                        .await
                }
            },
        )
}

/// `status`: one result, what `status` read with the author's members merged after it for an
/// installed unit.
/// With `--check`, the report precedes any failure of the stability check.
fn status_command(
    settings: &Arc<Service>,
) -> Command<StatusInputs, ValueResult<ServiceStatusResult>> {
    let settings = Arc::clone(settings);
    let views = ResultViews::new()
        .declared("text", views::service_status())
        .view("json", json::<ServiceStatusResult>())
        .default_view("text");
    Command::new("status")
        .description("Report whether the service is running.")
        .inputs::<StatusInputs>()
        .result(views)
        .action(
            move |context: Context<StatusInputs, ValueResult<ServiceStatusResult>>| {
                let settings = Arc::clone(&settings);
                async move {
                    let on_shutdown = shutdown_of(&context);
                    let run = child_run(&context, &settings.label, &on_shutdown);
                    let prepared = prepare(&run)?;
                    // Snapshot the destinations before the manager calls can log to them.
                    let output = prepared.output_path(&settings).map(output_of);
                    let logs = logs_of(&context.graph, &context.host, output.is_some())?;
                    let installed = exists(&prepared.unit.path)?;
                    let (backend, unit) = (prepared.backend, &prepared.unit);
                    let first = backend.read(unit, installed).await?;
                    let check = context.inputs.check;
                    let (reading, replaced) = if check && first.running {
                        compare(backend, unit, installed, &first).await?
                    } else {
                        (first, false)
                    };
                    let mut session = if installed {
                        backend.read_session(unit).await?
                    } else {
                        SessionReading::default()
                    };
                    if let Some(unreadable) = &reading.unreadable {
                        session.notes.insert(0, unreadable.note(unit).into());
                    }
                    let subject = Subject {
                        label: &settings.label,
                        unit: &prepared.unit.path,
                        installed,
                    };
                    let result = ServiceStatus::of(&subject, &reading, &session, output, logs);
                    let login = result.session;
                    let extras = match (&settings.status, installed) {
                        (Some(status), true) => {
                            status(StatusContext {
                                result: &result,
                                host: Arc::clone(&context.host),
                                signal: context.signal.clone(),
                                log: context.log.clone(),
                                context: &context,
                            })
                            .await?
                        }
                        _ => Map::new(),
                    };
                    context
                        .out
                        .results(ServiceStatusResult::merged(result, extras))
                        .await?;
                    if check && (!reading.running || replaced) {
                        let failure =
                            check_failure(backend, unit, &reading, replaced, login.as_ref());
                        return Err(failure);
                    }
                    Ok(())
                }
            },
        )
}

/// The `service` group and its six children.
fn service_command(settings: Service) -> Command<NoInputs, NoResult, Group> {
    let settings = Arc::new(settings);
    Command::new("service")
        .description("Run this application as a background service.")
        .command(install_command(&settings))
        .command(child(
            &settings,
            "uninstall",
            "Stop the service and remove it.",
            Verb::Uninstall,
        ))
        .command(child(
            &settings,
            "start",
            "Start the service.",
            Verb::Control(Control::Start),
        ))
        .command(child(
            &settings,
            "stop",
            "Stop the service.",
            Verb::Control(Control::Stop),
        ))
        .command(child(
            &settings,
            "restart",
            "Restart the service.",
            Verb::Control(Control::Restart),
        ))
        .command(status_command(&settings))
}
