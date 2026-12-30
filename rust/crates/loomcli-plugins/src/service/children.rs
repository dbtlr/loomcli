//! The five children that act on the unit: `install`, `uninstall`, `start`, `stop`, and
//! `restart`. Each makes the same checks first, then acts through the backend and the installed-files
//! module, with the unit recorded in the plugin's file `service.json`.

use std::fs;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};

use loomcli_core::{Build, Env, Error, FatalError, Host, Out, Phrase};

use super::backend::{Backend, InstallStart, Reading, Scope, SessionReading, Unit};
use super::installed_unit::require_output;
use super::output_file::FOLDER_MODE;
use super::plan::{InstallPlan, plan_install};
use super::prepare::{ChildRun, Place, Prepared};
use super::stability::{StartVerb, confirm_start, start_line};
use super::system_logs::{Preparing, SystemLog};
use super::unit::UnitValues;
use super::{
    Child, EnvironmentContext, InstallContext, InstallOptions, Service, ServiceAccount,
    command_phrases, messages,
};
use crate::installation::{
    CommittedFile, InstallOutcome, InstallRequest, InstallationError, InstalledFile, Observed,
    RecordedRead, Refusal, RefusalReason, UninstallOutcome, UninstallRequest, digest_of, observe,
    required_text, target_refusals, write_failure,
};
use crate::logging::extension::LoggingFilesFacts;
use crate::logging::{system_service_value, system_service_variable};

/// The unit file's mode whatever the umask. A user's file holds the unit's environment values, which
/// a system's manager shows to every account, and launchd refuses a plist its group or others can
/// write.
fn unit_mode(scope: &Scope) -> u32 {
    match scope {
        Scope::User => 0o600,
        Scope::System { .. } => 0o644,
    }
}

/// The refusal of a build that is not distributed, which `install` alone makes.
fn require_distributed(host: &Host, unit: &Unit<'_>) -> Result<(), FatalError> {
    match host.release.build {
        Build::Distributed => Ok(()),
        build => Err(FatalError::new(command_phrases::build(
            unit,
            build == Build::Development,
        ))),
    }
}

/// The files the plugin's file records, or the refusal of a damaged or unknown-format file.
fn recorded_files(prepared: &Prepared<'_>, child: Child) -> Result<Vec<CommittedFile>, Error> {
    match prepared.record.read()? {
        RecordedRead::Refused(refused) => Err(FatalError::new(command_phrases::record(
            &prepared.unit,
            &refused.path,
            child,
        ))
        .into()),
        RecordedRead::Read { files, .. } => Ok(files),
    }
}

/// The sentence one refusal of the unit's path states.
fn refusal_of(unit: &Unit<'_>, refusal: &Refusal) -> FatalError {
    let path = &refusal.path;
    FatalError::new(match refusal.reason {
        RefusalReason::Unrecorded => command_phrases::unrecorded(unit, path),
        RefusalReason::Changed => command_phrases::changed(unit, path),
        RefusalReason::Damaged | RefusalReason::UnknownFormat => {
            command_phrases::record(unit, path, Child::Install)
        }
        _ => command_phrases::irregular(unit, path),
    })
}

/// Fails with the first refusal, when there is one.
fn refuse(unit: &Unit<'_>, refused: &[Refusal]) -> Result<(), FatalError> {
    match refused.first() {
        Some(refusal) => Err(refusal_of(unit, refusal)),
        None => Ok(()),
    }
}

/// The variable of `host.env` outside UTF-8 whose replaced text a value of the unit repeats, alone
/// or joined to other text. One such variable can hold the text of another, as `PATH` holds `HOME`,
/// so the variable the entry is named after comes first, and then the one with the longest text. A
/// value equal to the variable the entry is named after, when that one is UTF-8, is exact.
fn repeated_outside_utf8<'a>(host: &'a Host, entry: &str, value: &str) -> Option<&'a str> {
    if host.env_os(entry).and_then(std::ffi::OsStr::to_str) == Some(value) {
        return None;
    }
    let repeated: Vec<_> = host
        .env
        .iter()
        .filter(|(name, text)| {
            value.contains(text.as_str())
                && host
                    .env_os(name)
                    .is_some_and(|held| held.to_str().is_none())
        })
        .collect();
    repeated
        .iter()
        .find(|(name, _)| *name == entry)
        .or_else(|| {
            repeated
                .iter()
                .min_by_key(|(_, text)| std::cmp::Reverse(text.encode_utf16().count()))
        })
        .map(|(name, _)| name.as_str())
}

/// The variables a system service's plist holds unless the author returns others: launchd sets the
/// three from `UserName`, except for root. systemd sets them from `User=` for every account.
fn login_variables(plan: &InstallPlan<'_>) -> Result<Env, Error> {
    let Prepared { unit, backend, .. } = &plan.prepared;
    let (Some(account), Backend::Launchd) = (&plan.account, backend) else {
        return Ok(Env::new());
    };
    let ServiceAccount { name, home } = &account.facts;
    let home = required_text(unit.name, home)?;
    Ok(Env::from([
        ("HOME".to_owned(), home.to_owned()),
        ("LOGNAME".to_owned(), name.clone()),
        ("USER".to_owned(), name.clone()),
    ]))
}

/// The variable that tells a system service where its log goes, for an application that keeps one.
fn system_service_entry(
    plan: &InstallPlan<'_>,
    log_files: Option<&LoggingFilesFacts>,
) -> Result<Option<(String, String)>, Error> {
    let name = plan.prepared.unit.name;
    let Some(account) = plan
        .account
        .as_ref()
        .filter(|_| log_files.is_some_and(|facts| !facts.files.is_empty()))
    else {
        return Ok(None);
    };
    let home = required_text(name, &account.facts.home)?;
    let value = system_service_value(&account.facts.name, home, account.uid);
    Ok(Some((system_service_variable(name), value)))
}

/// The variables the unit sets, sorted by name, or the refusal of one the file cannot hold.
fn environment_of(
    plan: &InstallPlan<'_>,
    log_files: Option<&LoggingFilesFacts>,
    settings: &Service,
    context: &InstallContext,
) -> Result<Vec<(String, String)>, Error> {
    let (host, unit) = (&context.host, &plan.prepared.unit);
    let mut environment = login_variables(plan)?;
    if let Some(returned) = &settings.environment {
        environment.extend(returned(
            host,
            &EnvironmentContext {
                options: InstallOptions::of(context),
                account: plan.account.as_ref().map(|account| &account.facts),
            },
        )?);
    }
    environment.extend(system_service_entry(plan, log_files)?);
    let mut environment: Vec<_> = environment.into_iter().collect();
    if environment.iter().any(|(name, value)| {
        name.chars()
            .chain(value.chars())
            .any(|character| character.is_control() && !matches!(character, '\t' | '\n' | '\r'))
    }) {
        return Err(FatalError::new(command_phrases::control_character(unit)).into());
    }
    environment
        .sort_unstable_by(|(left, _), (right, _)| left.encode_utf16().cmp(right.encode_utf16()));
    if let Some(variable) = environment
        .iter()
        .find_map(|(name, value)| repeated_outside_utf8(host, name, value))
    {
        return Err(FatalError::new(command_phrases::variable_not_utf8(unit, variable)).into());
    }
    Ok(environment)
}

/// Renders the unit after checking that its paths, description, and environment can be stored, and
/// answers it with the variables it sets.
fn render_unit(
    plan: &InstallPlan<'_>,
    run: &ChildRun<'_>,
    settings: &Service,
    context: &InstallContext,
) -> Result<(String, Vec<(String, String)>), Error> {
    let description = run
        .description
        .map_or_else(|| run.name.to_owned(), single_line);
    let holds = plan
        .program
        .iter()
        .chain([&description, &plan.working_directory])
        .chain(&plan.output)
        .any(|text| text.chars().any(char::is_control));
    let Prepared { unit, backend, .. } = &plan.prepared;
    if holds {
        return Err(FatalError::new(command_phrases::control_character(unit)).into());
    }
    let environment = environment_of(plan, run.log_files.as_ref(), settings, context)?;
    let words: Vec<String> = plan.program.iter().chain(&settings.run).cloned().collect();
    let text = backend.render(&UnitValues {
        label: run.label,
        words: &words,
        working_directory: &plan.working_directory,
        account: plan
            .account
            .as_ref()
            .map(|account| account.facts.name.as_str()),
        description: &description,
        environment: &environment,
        output: plan.output.as_deref(),
        stop_timeout: settings.stop_timeout,
    });
    Ok((text, environment))
}

/// Prepares the folders and the files of a system service's logs for the account, and answers the
/// notes about them.
async fn prepare_logs(
    plan: &InstallPlan<'_>,
    logs: Option<&[SystemLog]>,
) -> Result<Vec<Phrase>, Error> {
    let Prepared {
        unit,
        backend,
        place,
        ..
    } = &plan.prepared;
    let (Some(account), Some(logs), Place::System { places }) = (&plan.account, logs, place) else {
        return Ok(Vec::new());
    };
    let preparing = Preparing {
        unit,
        backend: *backend,
        places,
        account,
        logs,
        output: plan.output.as_deref().map(Path::new),
    };
    preparing.prepare().await
}

/// A text with each line break, CRLF or one terminator, read as one space.
fn single_line(text: &str) -> String {
    let mut line = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '\r' if characters.peek() == Some(&'\n') => {
                characters.next();
                line.push(' ');
            }
            '\n' | '\u{b}' | '\u{c}' | '\r' | '\u{85}' | '\u{2028}' | '\u{2029}' => line.push(' '),
            other => line.push(other),
        }
    }
    line
}

/// Whether the unit at its path holds the rendered text and the record lists it alone with that
/// digest.
fn is_unchanged(unit: &Path, text: &str, files: &[CommittedFile]) -> Result<bool, Error> {
    let digest = digest_of(text.as_bytes());
    let listed = matches!(files, [only] if only.path == unit && only.digest == digest);
    Ok(listed
        && matches!(observe(unit).map_err(InstallationError::from)?, Observed::File { digest: held, .. } if held == digest))
}

/// States the recorded files the module removed, and those it kept because they changed.
async fn report_removals<R>(
    name: &str,
    out: &Out<R>,
    removed: &[PathBuf],
    kept: &[PathBuf],
) -> Result<(), Error> {
    for path in removed {
        out.info(&messages::removed(path)).await?;
    }
    for path in kept {
        out.info(&messages::kept(name, path)).await?;
    }
    Ok(())
}

/// Writes the unit through the installed-files module after stopping each earlier unit the record
/// lists, and states what the module did.
async fn write_unit<R>(
    prepared: &Prepared<'_>,
    out: &Out<R>,
    files: &[CommittedFile],
    request: &InstallRequest,
) -> Result<(), Error> {
    let unit = &prepared.unit;
    for file in files.iter().filter(|file| file.path != unit.path) {
        prepared.backend.retire(unit, &file.path).await?;
    }
    match prepared.record.install(request, unit.manager.signal)? {
        InstallOutcome::Refused(refused) => refuse(unit, &refused).map_err(Error::from),
        InstallOutcome::Installed(done) => {
            out.info(&messages::wrote(&unit.path)).await?;
            report_removals(unit.name, out, &done.removed, &done.kept).await
        }
    }
}

/// Gives the unit file its mode when it holds another. A mode the run may not change fails with
/// the ownership sentence when another user owns the unit, and else with the installed-files
/// module's write sentence for the unit.
fn give_unit_mode(unit: &Unit<'_>) -> Result<(), Error> {
    let path = &unit.path;
    let wanted = unit_mode(&unit.scope);
    if matches!(observe(path).map_err(InstallationError::from)?, Observed::File { mode, .. } if mode != wanted)
    {
        fs::set_permissions(path, fs::Permissions::from_mode(wanted)).map_err(|error| {
            let another = owned_by_another(path, unit.uid);
            unit_mode_failure(path, another, error, || {
                command_phrases::unit_owned_by_another(unit)
            })
        })?;
    }
    Ok(())
}

/// Whether a user other than `uid` owns the file at `path`. A file that cannot be read has no
/// known owner.
fn owned_by_another(path: &Path, uid: u32) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.uid() != uid)
}

/// The failure for a unit mode change that failed with `error`. The system answers EPERM to a
/// user who does not own the unit, and also for a file marked immutable, so the `owned` sentence is
/// said only when another user owns the unit. `ErrorKind::PermissionDenied` covers
/// EPERM and EACCES, so the raw OS error decides. Any other failure goes through the
/// installed-files module's write mapping.
fn unit_mode_failure(
    unit: &Path,
    another: bool,
    error: std::io::Error,
    owned: impl FnOnce() -> Phrase,
) -> Error {
    if another && error.raw_os_error() == Some(nix::libc::EPERM) {
        FatalError::new(owned()).into()
    } else {
        InstallationError::from(write_failure(unit, error)).into()
    }
}

/// What `install` did: its plan, whether it wrote the unit, and how it starts.
pub(super) struct Installed<'a> {
    pub(super) plan: InstallPlan<'a>,
    /// The log files a system service writes, `None` when it is told of none.
    pub(super) logs: Option<Vec<SystemLog>>,
    pub(super) written: bool,
    /// The start window's final reading, which is running, or none for a unit left for the next
    /// login.
    pub(super) reading: Option<Reading>,
    pub(super) session: SessionReading,
}

/// `install`: the checks and refusals, then the unit written unless unchanged, given its mode,
/// loaded, and started, or on launchd with no login session left for the next login.
///
/// Checks writes before creating the output folder, or a system service's log folders and output file. A pending
/// record takes the install path even when the unit matches, so the record is committed and the
/// manager reloads. Setting the mode also tightens an unchanged unit an earlier release wrote with a
/// wider mode. The session is the one the manager read before it started the unit, or, on systemd,
/// the one read once the start window passed.
pub(super) async fn install_child<'a, R>(
    run: &'a ChildRun<'a>,
    out: &Out<R>,
    settings: &Service,
    context: &InstallContext,
) -> Result<Installed<'a>, Error> {
    let prepared = run.prepare()?;
    require_distributed(run.host, &prepared.unit)?;
    let mut plan = plan_install(prepared, settings, context).await?;
    let (text, environment) = render_unit(&plan, run, settings, context)?;
    let environment = environment.into_iter().collect();
    let logs = plan
        .prepared
        .system_logs(run.log_files.as_ref(), &environment);
    let prepared = &plan.prepared;
    let (unit, record) = (&prepared.unit, &prepared.record);
    let files = recorded_files(prepared, Child::Install)?;
    refuse(unit, &target_refusals(&[unit.path.as_path()], &files)?)?;
    let unchanged = !record.has_pending()? && is_unchanged(&unit.path, &text, &files)?;
    let file = InstalledFile::new(&unit.path, text).mode(unit_mode(&unit.scope));
    let mut request = InstallRequest::new().files([file]);
    if !unit.scope.is_user() {
        request = request.directory_mode(FOLDER_MODE);
    }
    if !unchanged {
        record.check_install(&request)?;
    }
    // The folders come first, because the output's own log event can be written to one of them.
    let notes = prepare_logs(&plan, logs.as_deref()).await?;
    plan.make_output(run.log)?;
    if unchanged {
        out.info(&messages::unchanged(&unit.path)).await?;
    } else {
        write_unit(prepared, out, &files, &request).await?;
    }
    give_unit_mode(unit)?;
    let (reading, session) = start_unit(prepared, !unchanged).await?;
    plan.notes.extend(notes);
    Ok(Installed {
        plan,
        logs,
        written: !unchanged,
        reading,
        session,
    })
}

/// Starts an installed unit, or leaves it for the next login, and reads the session: the one the
/// manager read before it started the unit, or, on systemd, the one read once the start window
/// passed.
async fn start_unit(
    prepared: &Prepared<'_>,
    written: bool,
) -> Result<(Option<Reading>, SessionReading), Error> {
    let (backend, unit) = (prepared.backend, &prepared.unit);
    match backend.install(unit, written).await? {
        InstallStart::AtLogin { session } => Ok((None, session)),
        InstallStart::Now { method, session } => {
            let reading = confirm_start(backend, unit, StartVerb::Install, method).await?;
            let session = match session {
                Some(session) => session,
                None => backend.read_session(unit).await?,
            };
            Ok((Some(reading), session))
        }
    }
}

/// Stops every recorded unit, removes the recorded files, and states each one. The module's reads
/// and checks come first, so a unit it cannot remove fails the run before any unit is stopped.
async fn remove_units(
    prepared: &Prepared<'_>,
    run: &ChildRun<'_>,
    out: &Out,
    files: &[CommittedFile],
) -> Result<(), Error> {
    let (unit, record) = (&prepared.unit, &prepared.record);
    record.check_uninstall(&UninstallRequest::new())?;
    for file in files {
        prepared.backend.retire(unit, &file.path).await?;
    }
    let done = match record.uninstall(&UninstallRequest::new(), run.signal)? {
        UninstallOutcome::Refused(refused) => {
            let path = refused
                .first()
                .map_or_else(|| record.path(), |refusal| refusal.path.clone());
            let sentence = command_phrases::record(unit, &path, Child::Uninstall);
            return Err(FatalError::new(sentence).into());
        }
        UninstallOutcome::Uninstalled(done) => done,
    };
    prepared.backend.after_removal(unit).await?;
    for file in files {
        let line = if done.removed.contains(&file.path) {
            messages::removed(&file.path)
        } else if done.kept.contains(&file.path) {
            messages::kept(run.name, &file.path)
        } else {
            messages::gone(&file.path)
        };
        out.info(&line).await?;
    }
    Ok(())
}

/// `uninstall`: the checks and refusals, then every recorded unit stopped and its file removed.
pub(super) async fn uninstall_child(run: &ChildRun<'_>, out: &Out) -> Result<(), Error> {
    let prepared = run.prepare()?;
    let files = recorded_files(&prepared, Child::Uninstall)?;
    let path = &prepared.unit.path;
    if prepared.is_installed()? && !files.iter().any(|file| &file.path == path) {
        return Err(FatalError::new(messages::unrecorded_uninstall(run.name, path)).into());
    }
    if files.is_empty() {
        prepared.refuse_system_instead(Child::Uninstall)?;
        return out.success(&messages::nothing_to_remove(run.label)).await;
    }
    remove_units(&prepared, run, out, &files).await
}

/// `start`, `stop`, and `restart`: the manager's call for an installed unit, then its line.
pub(super) async fn control(run: &ChildRun<'_>, out: &Out) -> Result<(), Error> {
    let prepared = run.prepare()?;
    let (unit, backend) = (&prepared.unit, prepared.backend);
    if !prepared.is_installed()? {
        prepared.refuse_system_instead(run.child)?;
        return Err(FatalError::new(command_phrases::not_installed(unit)).into());
    }
    if run.child == Child::Stop {
        backend.stop(unit).await?;
        return out.success(&messages::stopped(run.label)).await;
    }
    require_output(&prepared)?;
    let (verb, method) = if run.child == Child::Restart {
        (StartVerb::Restart, backend.restart(unit).await?)
    } else {
        (StartVerb::Start, backend.start(unit).await?)
    };
    let last = confirm_start(backend, unit, verb, method).await?;
    out.success(&start_line(run.label, verb, last.pid)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use loomcli_core::{FailureFacts, nowrap};
    use std::io;

    fn failure_text(error: Error) -> String {
        let Some(failure) = error.downcast_failure::<FatalError>() else {
            panic!("expected a fatal failure, got {error:?}");
        };
        failure.message().to_owned()
    }

    fn mode_failure(raw: i32, another: bool) -> String {
        let error = unit_mode_failure(
            Path::new("/sandbox/units/notes.service"),
            another,
            io::Error::from_raw_os_error(raw),
            || messages::unit_owned_by_another("notes", Path::new("/sandbox/units/notes.service")),
        );
        failure_text(error)
    }

    #[test]
    fn a_unit_another_account_owns_gets_the_ownership_sentence() {
        let shown = nowrap("/sandbox/units/notes.service");
        assert_eq!(
            mode_failure(nix::libc::EPERM, true),
            format!(
                "Cannot set the mode of {shown} because another account owns the file. Remove it or change its owner, then run notes service install again."
            )
        );
    }

    #[test]
    fn a_mode_change_denied_by_permission_keeps_the_write_sentence() {
        let shown = nowrap("/sandbox/units/notes.service");
        assert_eq!(
            mode_failure(nix::libc::EACCES, true),
            format!(
                "Cannot write {shown} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again."
            )
        );
    }

    #[test]
    fn a_mode_change_refused_on_the_users_own_unit_keeps_the_write_sentence() {
        let shown = nowrap("/sandbox/units/notes.service");
        assert_eq!(
            mode_failure(nix::libc::EPERM, false),
            format!(
                "Cannot write {shown} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again."
            )
        );
    }

    #[test]
    fn a_file_with_no_readable_owner_is_not_owned_by_another() {
        assert!(!owned_by_another(Path::new("/loom-test/no-such-unit"), 501));
    }

    #[test]
    fn a_mode_change_on_a_read_only_file_system_keeps_the_read_only_sentence() {
        let shown = nowrap("/sandbox/units/notes.service");
        assert_eq!(
            mode_failure(nix::libc::EROFS, true),
            format!(
                "Cannot write {shown} because the file system is read-only. Make the location writable, then run the command again."
            )
        );
    }
}
