//! The `service` Command group. Without a `system` setting, no child declares an option about a
//! system service. The places a system service lives in are an argument, which the plugin fills with
//! the real ones and a test with folders of its own.

use std::path::Path;
use std::sync::Arc;

use loomcli_core::{
    Command, Context, Error, FatalError, Fresh, Group, Inputs, NoInputs, NoResult, Opt,
    Registration, ResultViews, ShutdownEvent, ValueResult, read_extension,
};
use serde_json::Map;

use super::account::AccountName;
use super::backend::{Flags, Reading, Scope, SessionReading};
use super::children::{control, install_child, uninstall_child};
use super::command_phrases::{command_of, system_command};
use super::installed_unit::installed_names;
use super::manager::OnShutdown;
use super::places::PlacesByManager;
use super::prepare::{ChildRun, Prepared};
use super::stability::{check_failure, compare};
use super::status::{ServiceFile, ServiceLogs, Subject, logs_of, output_of, system_logs_of};
use super::system_logs::SystemLog;
use super::unit::UnitNames;
use super::{
    Child, InstallContext, InstalledContext, Service, ServiceInstall, ServiceInstallResult,
    ServiceStatus, ServiceStatusResult, StatusContext, messages, views,
};
use crate::format::json;
use crate::logging::extension::LOGGING_FILES;
use crate::own_spelling::OwnSpelling;

/// What the children act with: the author's settings, and where a system service lives.
struct Declared {
    settings: Service,
    places: PlacesByManager,
}

/// The options that name a system service.
const SYSTEM: &str = "system";
const ACCOUNT: &str = "account";

#[derive(Inputs)]
pub(super) struct StatusInputs {
    /// Exit with 1 unless the service stays running for three seconds.
    #[option]
    check: bool,
}

impl Declared {
    /// The Command with `--system`, when the author allows a system service.
    fn with_system<I, R>(&self, command: Command<I, R, Fresh>) -> Command<I, R, Fresh> {
        if self.settings.system.is_none() {
            return command;
        }
        command.option(
            SYSTEM,
            Opt::boolean().description(
                "Act on the system service, which starts at boot and runs as a named account.",
            ),
        )
    }

    /// `install` with `--system` and `--account`, which an install names together.
    fn with_account<I, R>(&self, command: Command<I, R, Fresh>) -> Command<I, R, Fresh> {
        if self.settings.system.is_none() {
            return command;
        }
        self.with_system(command)
            .option(
                ACCOUNT,
                Opt::string()
                    .description("The account the system service runs as.")
                    .validate(AccountName),
            )
            .required_together(&[SYSTEM, ACCOUNT])
    }

    /// Whose service the run names.
    fn scope<I, R>(&self, child: Child, context: &Context<I, R>) -> Result<Scope, Error> {
        if self.settings.system.is_none() || !context.option::<bool>(SYSTEM)? {
            return Ok(Scope::User);
        }
        let account = if child == Child::Install {
            context.option(ACCOUNT)?
        } else {
            None
        };
        Ok(Scope::System { account })
    }

    /// How this run's suggested Commands spell each child's options.
    fn flags<I, R>(&self, context: &Context<I, R>) -> Flags {
        let on = |child: Child, declared| {
            OwnSpelling::on_command(context, &["service", child.word()], declared)
        };
        // The same edit applies to every child that declares the system option.
        let system = on(Child::Install, SYSTEM);
        let account = on(Child::Install, ACCOUNT);
        Flags {
            system_cli: system.cli,
            system: Child::ALL
                .into_iter()
                .map(|child| (child, on(child, SYSTEM).spelling))
                .collect(),
            account_cli: account.cli,
            account: account.spelling,
        }
    }

    /// The run a child acts on, read from its action context.
    fn child_run<'a, I, R>(
        &'a self,
        child: Child,
        context: &'a Context<I, R>,
        on_shutdown: OnShutdown<'a>,
    ) -> Result<ChildRun<'a>, Error> {
        Ok(ChildRun {
            child,
            log: &context.log,
            name: &context.graph.name,
            description: context.graph.description.as_deref(),
            label: &self.settings.label,
            log_files: read_extension(&context.graph.root, &LOGGING_FILES)?,
            scope: self.scope(child, context)?,
            system: self.settings.system.as_ref().map(|_| &self.places),
            host: &context.host,
            signal: &context.signal,
            on_shutdown,
            flags: self.flags(context),
        })
    }

    /// Where the service's logs go: as the logging plugin says, or as a system unit's variables and
    /// output say, when the run read it. `files` are the ones those variables give.
    fn logs<I, R>(
        &self,
        context: &Context<I, R>,
        prepared: &Prepared<'_>,
        output: Option<&ServiceFile>,
        files: Option<&[SystemLog]>,
        is_unit_read: bool,
    ) -> Result<Option<ServiceLogs>, Error> {
        let (graph, host) = (&context.graph, &context.host);
        if prepared.unit.scope.is_user() {
            logs_of(graph, host, output.is_some())
        } else {
            system_logs_of(graph, host, files, is_unit_read, output.is_some())
        }
    }
}

/// The shutdown registration of a context, as the manager calls take it.
fn shutdown_of<I: Sync, R: Sync>(
    context: &Context<I, R>,
) -> impl Fn(Box<dyn FnOnce(ShutdownEvent) + Send>) -> Registration + Send + Sync + '_ {
    move |handler| context.on_shutdown(handler)
}

/// One child that sends no result, its action reading the run.
fn child_command(declared: &Arc<Declared>, child: Child, description: &str) -> Command {
    let command = Command::new(child.word()).description(description);
    let command = declared.with_system(command);
    let declared = Arc::clone(declared);
    command.action(move |context: Context| {
        let declared = Arc::clone(&declared);
        async move {
            let on_shutdown = shutdown_of(&context);
            let run = declared.child_run(child, &context, &on_shutdown)?;
            match child {
                Child::Uninstall => uninstall_child(&run, &context.out).await,
                _ => control(&run, &context.out).await,
            }
        }
    })
}

/// `install`: the checks, the unit written, recorded, and started, then one result: Loom's
/// members read once the unit is in place, with the author's members merged after them.
async fn act_install(declared: &Declared, context: &InstallContext) -> Result<(), Error> {
    let settings = &declared.settings;
    let on_shutdown = shutdown_of(context);
    let run = declared.child_run(Child::Install, context, &on_shutdown)?;
    let installed = install_child(&run, &context.out, settings, context).await?;
    let plan = &installed.plan;
    let output = plan.output.as_ref().map(|path| output_of(path.into()));
    let logs = declared.logs(
        context,
        &plan.prepared,
        output.as_ref(),
        installed.logs.as_deref(),
        true,
    )?;
    let unit = &plan.prepared.unit;
    // A direct call can install a system service with no CLI route to its status.
    let status_command = if !unit.scope.is_user() && !unit.flags.system_cli {
        plan.prepared.backend.state_call(unit).report().to_owned()
    } else {
        command_of(unit.name, &unit.scope, Child::Status, &unit.flags)
    };
    let result = ServiceInstall::of(&installed, output, logs, status_command);
    let extras = match &settings.installed {
        Some(installed) => {
            installed(InstalledContext {
                result: &result,
                host: Arc::clone(&context.host),
                signal: context.signal.clone(),
                log: context.log.clone(),
                context,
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

fn install_command(
    declared: &Arc<Declared>,
) -> Command<NoInputs, ValueResult<ServiceInstallResult>> {
    let views = ResultViews::new()
        .declared("text", views::service_install())
        .view("json", json::<ServiceInstallResult>())
        .default_view("text");
    let command = Command::new(Child::Install.word())
        .description("Install the service and start it.")
        .result(views);
    let command = declared.with_account(command);
    let declared = Arc::clone(declared);
    command.action(move |context: InstallContext| {
        let declared = Arc::clone(&declared);
        async move { act_install(&declared, &context).await }
    })
}

/// What `status` read of the unit: the final reading and whether the process was replaced, the
/// session, and the output and logs, read before any manager call can log to them.
struct Read {
    reading: Reading,
    replaced: bool,
    session: SessionReading,
    output: Option<ServiceFile>,
    logs: Option<ServiceLogs>,
}

/// Reads the unit and any session note, comparing two states only for a running status check.
async fn read_status(
    declared: &Declared,
    context: &Context<StatusInputs, ValueResult<ServiceStatusResult>>,
    prepared: &Prepared<'_>,
    output: Option<&Path>,
    files: Option<&[SystemLog]>,
    is_unit_read: bool,
) -> Result<Read, Error> {
    // Snapshot the destinations before the manager calls can log to them.
    let output = output.map(|path| output_of(path.to_path_buf()));
    let logs = declared.logs(context, prepared, output.as_ref(), files, is_unit_read)?;
    let installed = prepared.is_installed()?;
    let (backend, unit) = (prepared.backend, &prepared.unit);
    let first = backend.read(unit, installed).await?;
    let (reading, replaced) = if context.inputs.check && first.running {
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
    Ok(Read {
        reading,
        replaced,
        session,
        output,
        logs,
    })
}

/// `status`: one result, what `status` read with the author's members merged after it for an
/// installed unit.
/// With `--check`, the report precedes any failure: the note's, when the system service is the one
/// installed, whatever the user's manager answered, or the stability check's.
async fn act_status(
    declared: &Declared,
    context: &Context<StatusInputs, ValueResult<ServiceStatusResult>>,
) -> Result<(), Error> {
    let settings = &declared.settings;
    let on_shutdown = shutdown_of(context);
    let run = declared.child_run(Child::Status, context, &on_shutdown)?;
    let prepared = run.prepare()?;
    let names = installed_names(&prepared);
    let is_unit_read = names.is_some();
    let files = names
        .as_ref()
        .and_then(|names| prepared.system_logs(run.log_files.as_ref(), &names.environment));
    let UnitNames {
        account, output, ..
    } = names.unwrap_or_default();
    let output = prepared
        .user_output(settings)
        .or_else(|| output.map(Into::into));
    let system_note = prepared.is_system_instead()?.then(|| {
        if run.flags.system_cli {
            let command = system_command(run.name, Child::Status, &run.flags);
            messages::installed_as_system_note(run.label, command)
        } else {
            messages::system_service_only(run.label)
        }
    });
    let mut read = read_status(
        declared,
        context,
        &prepared,
        output.as_deref(),
        files.as_deref(),
        is_unit_read,
    )
    .await?;
    let notes = &mut read.session.notes;
    notes.extend(system_note.clone().map(Into::into));
    let installed = prepared.is_installed()?;
    let subject = Subject {
        label: run.label,
        unit: &prepared.unit.path,
        account,
        installed,
    };
    let result = ServiceStatus::of(
        subject,
        &read.reading,
        &read.session,
        read.output,
        read.logs,
    );
    let login = result.session;
    let extras = match (&settings.status, installed) {
        (Some(status), true) => {
            status(StatusContext {
                result: &result,
                host: Arc::clone(&context.host),
                signal: context.signal.clone(),
                log: context.log.clone(),
                context,
            })
            .await?
        }
        _ => Map::new(),
    };
    context
        .out
        .results(ServiceStatusResult::merged(result, extras))
        .await?;
    if !context.inputs.check {
        return Ok(());
    }
    if let Some(note) = system_note {
        return Err(FatalError::new(note).into());
    }
    if !read.reading.running || read.replaced {
        return Err(check_failure(
            prepared.backend,
            &prepared.unit,
            &read.reading,
            read.replaced,
            login.as_ref(),
        ));
    }
    Ok(())
}

fn status_command(
    declared: &Arc<Declared>,
) -> Command<StatusInputs, ValueResult<ServiceStatusResult>> {
    let views = ResultViews::new()
        .declared("text", views::service_status())
        .view("json", json::<ServiceStatusResult>())
        .default_view("text");
    let command = Command::new(Child::Status.word())
        .description("Report whether the service is running.")
        .inputs::<StatusInputs>()
        .result(views);
    let command = declared.with_system(command);
    let declared = Arc::clone(declared);
    command.action(
        move |context: Context<StatusInputs, ValueResult<ServiceStatusResult>>| {
            let declared = Arc::clone(&declared);
            async move { act_status(&declared, &context).await }
        },
    )
}

/// The `service` group and its six children.
pub(super) fn service_command(
    settings: Service,
    places: PlacesByManager,
) -> Command<NoInputs, NoResult, Group> {
    let declared = Arc::new(Declared { settings, places });
    let child = |child, description| child_command(&declared, child, description);
    Command::new("service")
        .description("Run this application as a background service.")
        .command(install_command(&declared))
        .command(child(Child::Uninstall, "Stop the service and remove it."))
        .command(child(Child::Start, "Start the service."))
        .command(child(Child::Stop, "Stop the service."))
        .command(child(Child::Restart, "Restart the service."))
        .command(status_command(&declared))
}
