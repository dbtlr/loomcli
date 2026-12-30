//! The service plugin: runs one of the application's own Commands as a service the platform
//! supervises, and starts, stops, restarts, reports on, and removes it. The service is the user's, a
//! systemd user unit on Linux and a launchd user agent on macOS. When the application allows it with
//! [`Service::system`] or [`Service::system_with`] and the operator names `--system`, it is the
//! system's, a systemd system unit or a launchd daemon that starts at boot and runs as the account
//! `--account` names.
//!
//! [`service()`] contributes the `service` Command group, a graph check, and the declared views
//! [`views::service_install`] and [`views::service_status`]. Its six children are `install`, which writes the unit, records it in
//! the installation record's file `service.json`, loads it, and starts it, or on launchd with no
//! login session leaves it to start at the next login, and sends a [`ServiceInstallResult`] with
//! the views `text` and `json`; `uninstall`; `start`; `stop`; `restart`; and `status`, whose result
//! is a [`ServiceStatusResult`] with the views `text` and `json`. Every call to `systemctl`, `loginctl`,
//! `launchctl`, and the programs that read and ask about an account goes through `host.spawn`, so a test scripts the programs on the mock process.
//! Start confirmation and `status --check` compare manager readings three seconds apart. A failed
//! check exits 1 and leaves the unit file and its installation record in place.
//!
//! `install` is refused for a build that is not distributed. The plugin never touches a file it did
//! not record: a file at the unit's path that the record does not list refuses the install and the
//! uninstall.
//!
//! The required settings are the unit's reverse-DNS `label` and the `run` words the unit runs the
//! application with. The builder can also set the unit's environment, output file, and stop
//! timeout, and allow a system service. A label outside the grammar panics at the [`service()`] call with the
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

mod account;
mod backend;
mod children;
mod command_phrases;
mod commands;
mod decision;
mod install;
mod installed_unit;
mod launchd;
mod manager;
mod members;
pub(crate) mod messages;

/// The children of the `service` group.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Child {
    Install,
    Uninstall,
    Start,
    Stop,
    Restart,
    Status,
}

impl Child {
    const ALL: [Child; 6] = [
        Child::Install,
        Child::Uninstall,
        Child::Start,
        Child::Stop,
        Child::Restart,
        Child::Status,
    ];

    fn word(self) -> &'static str {
        match self {
            Child::Install => "install",
            Child::Uninstall => "uninstall",
            Child::Start => "start",
            Child::Stop => "stop",
            Child::Restart => "restart",
            Child::Status => "status",
        }
    }
}

mod output_file;
mod path_walk;
mod places;
mod plan;
mod prepare;
mod route;
mod settings;
mod stability;
mod status;
mod system;
mod system_logs;
#[cfg(all(test, feature = "format", feature = "logging", feature = "verbose"))]
mod system_tests;
mod systemd;
#[cfg(test)]
mod tests;
mod unit;
pub mod views;

use std::num::NonZeroU64;
use std::sync::Arc;

use loomcli_core::{
    AnyPlugin, BoxFuture, Context, Env, Error, Host, InvocationOutcome, InvocationValues,
    InvokeOptions, Log, NoInputs, Plugin, RunSignal, ValueResult, ViewContribution,
};
use serde_json::{Map, Value};

use self::commands::{StatusInputs, service_command};
use self::places::{PlacesByManager, system_places};
use crate::PACKAGE_NAME;

pub use self::install::{ServiceInstall, ServiceInstallResult, ServiceManager, ServiceStart};
pub use self::status::{
    ServiceConsoleCapture, ServiceFile, ServiceLogs, ServiceSession, ServiceStatus,
    ServiceStatusResult,
};
pub use self::system::{
    EnvironmentContext, InstallOptions, ServiceAccount, SystemChoices, SystemContext, SystemProgram,
};

/// The members a `status` callback adds to the status result, or the error that fails `status` on
/// the ordinary failure path.
pub type StatusMembers = Result<Map<String, Value>, Error>;

/// The `status` callback an application sets: called once by `status` for an installed unit.
type StatusCallback =
    Box<dyn for<'a> Fn(StatusContext<'a>) -> BoxFuture<'a, StatusMembers> + Send + Sync>;

type Environment = Box<dyn Fn(&Host, &EnvironmentContext<'_>) -> Result<Env, Error> + Send + Sync>;

/// The `system` callback an application sets: called once by each `install --system`.
type SystemCallback = Box<
    dyn for<'a> Fn(SystemContext<'a>) -> BoxFuture<'a, Result<SystemChoices, Error>> + Send + Sync,
>;

/// How the application allows a system service.
enum System {
    /// With Loom's own choices.
    Defaults,
    /// With a callback that decides each install.
    Decided(SystemCallback),
}

/// The context of the `install` action, which the author's callbacks read through.
type InstallContext = Context<NoInputs, ValueResult<ServiceInstallResult>>;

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
    context: &'a InstallContext,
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
    system: Option<System>,
    allow_root_install: bool,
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
        system: None,
        allow_root_install: false,
        installed: None,
        status: None,
    }
}

impl Service {
    /// Sets the unit's environment, computed from the host running `service install` and the
    /// install's options. A user service's values are written into a unit file with mode `600`, so
    /// only the account that installs the service, and root, can read them. Every account can read
    /// those of a system service, so give it no secret here. `sudo` drops most variables, so a
    /// system service reads its values from [`EnvironmentContext::options`]. A callback error fails
    /// install through the ordinary failure path.
    ///
    /// ```
    /// use loomcli_core::Env;
    /// use loomcli_plugins::service::service;
    ///
    /// let settings = service("com.acme.notes", ["serve"]).environment(|host, _| {
    ///     let path = host.env.get("PATH").cloned().unwrap_or_default();
    ///     Ok(Env::from([("PATH".to_owned(), path)]))
    /// });
    /// # let _ = settings;
    /// ```
    pub fn environment<F>(mut self, environment: F) -> Self
    where
        F: Fn(&Host, &EnvironmentContext<'_>) -> Result<Env, Error> + Send + Sync + 'static,
    {
        self.environment = Some(Box::new(environment));
        self
    }

    /// Sends the unit's stdout and stderr to the same file. For a user service, a relative path
    /// resolves from the host's home, and install creates the file's parent folder for the manager
    /// to open the file in. A system service keeps a relative path's file name in the platform's log
    /// folder, and install creates the file for the account.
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

    /// Allows a system service with Loom's own choices: one that starts at boot and runs as the
    /// account the operator names with `service install --system --account <account>`. The later of
    /// this call and [`Service::system_with`] stands.
    pub fn system(mut self) -> Self {
        self.system = Some(System::Defaults);
        self
    }

    /// Allows a system service, as [`Service::system`] does, with a callback that decides each
    /// install. `install --system` calls it once, after it reads the account and before it writes
    /// anything, and no other child does. It returns the paths to use in place of Loom's, written
    /// `|system| Box::pin(async move { … })`, and [`SystemChoices::default`] keeps them all. An error
    /// stops the install through the ordinary failure path, with nothing written.
    ///
    /// ```
    /// use loomcli_core::FatalError;
    /// use loomcli_plugins::service::{SystemChoices, service};
    ///
    /// let settings = service("com.acme.notes", ["serve"]).system_with(|system| {
    ///     Box::pin(async move {
    ///         if system.account.name == "root" && system.program.changeable.is_some() {
    ///             return Err(FatalError::new("Install notes in /usr/local/bin.").into());
    ///         }
    ///         Ok(SystemChoices::new().output("/srv/notes/notes.log"))
    ///     })
    /// });
    /// # let _ = settings;
    /// ```
    pub fn system_with<F>(mut self, system: F) -> Self
    where
        F: for<'a> Fn(SystemContext<'a>) -> BoxFuture<'a, Result<SystemChoices, Error>>
            + Send
            + Sync
            + 'static,
    {
        self.system = Some(System::Decided(Box::new(system)));
        self
    }

    /// Lets `service install` as root write a user service into another user's home, as under `sudo`
    /// on macOS. Loom refuses it by default, because the unit then belongs to root, and its user
    /// needs root to change or remove it.
    pub fn allow_root_install(mut self) -> Self {
        self.allow_root_install = true;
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
        self.plugin_in(system_places())
    }

    /// The plugin, with the places its system service lives in.
    fn plugin_in(self, places: PlacesByManager) -> Plugin {
        let run = self.run.clone();
        Plugin::new(format!("{PACKAGE_NAME}/service"))
            .commands([service_command(self, places)])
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
