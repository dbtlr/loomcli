//! The five children that act on the unit: `install`, `uninstall`, `start`, `stop`, and
//! `restart`. Each makes the same checks first, then acts through the backend and the installed-files
//! module, with the unit recorded in the plugin's file `service.json`.

use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};

use loomcli_core::{Build, Env, Error, FatalError, Host, Log, Out, RunSignal};

use super::Service;
use super::backend::{Backend, InstallStart, Reading, SessionReading, Unit, normalized};
use super::manager::{Manager, OnShutdown};
use super::stability::{StartVerb, confirm_start, start_line};
use super::unit::UnitValues;
use super::{Child, messages};
use crate::installation::{
    CommittedFile, InstallOutcome, InstallRequest, InstallationError, InstalledFile, Observed,
    PluginRecord, RecordedRead, Refusal, RefusalReason, UninstallOutcome, UninstallRequest,
    digest_of, exists, home_of, observe, record_directory, required_program, required_text,
    target_refusals, write_failure,
};

/// The unit file's mode whatever the umask: the file holds the unit's environment values, and
/// launchd refuses a plist its group or others can write.
const UNIT_MODE: u32 = 0o600;

/// The plugin's file in the installation record, `service.json`.
const RECORD_NAME: &str = "service";

/// What every child reads from its action context.
pub(super) struct ChildRun<'a> {
    pub(super) name: &'a str,
    pub(super) description: Option<&'a str>,
    pub(super) label: &'a str,
    pub(super) host: &'a Host,
    pub(super) signal: &'a RunSignal,
    pub(super) on_shutdown: OnShutdown<'a>,
    pub(super) log: &'a Log,
}

/// What the checks found: the run's unit, its backend, its home, and its record directory.
pub(super) struct Prepared<'a> {
    pub(super) unit: Unit<'a>,
    pub(super) backend: Backend,
    home: &'a Path,
    record: PathBuf,
}

impl Prepared<'_> {
    /// Resolves the output path against the unit's home without looking at the file system.
    pub(super) fn output_path(&self, settings: &Service) -> Option<PathBuf> {
        Some(normalized(&self.home.join(settings.output.as_deref()?)))
    }
}

/// The managers' environment: the host's, which on Linux gains `/run/user/<uid>` for an absent
/// `XDG_RUNTIME_DIR`, because `sudo -u` drops it and `systemctl --user` needs it.
fn manager_env(host: &Host, uid: u32) -> Env {
    let mut env = host.env.clone();
    if host.platform == "linux" && !env.contains_key("XDG_RUNTIME_DIR") {
        env.insert("XDG_RUNTIME_DIR".to_owned(), format!("/run/user/{uid}"));
    }
    env
}

/// The checks every child makes, in order, before it reads or writes anything else: the platform,
/// which selects the backend, and an absolute home.
pub(super) fn prepare<'a>(run: &'a ChildRun<'a>) -> Result<Prepared<'a>, FatalError> {
    let host = run.host;
    let backend = Backend::of(&host.platform)
        .ok_or_else(|| FatalError::new(messages::platform(run.name, &host.platform)))?;
    let home = home_of(&host.home).ok_or_else(|| FatalError::new(messages::home(run.name)))?;
    let uid = host
        .uid
        .ok_or_else(|| FatalError::new(messages::platform(run.name, &host.platform)))?;
    let manager = Manager {
        name: run.name,
        env: manager_env(host, uid),
        host,
        signal: run.signal,
        on_shutdown: run.on_shutdown,
        log: run.log,
    };
    let path = backend.unit_path(run.label, home, host);
    let record =
        record_directory(run.name, host).map_err(|_| FatalError::new(messages::home(run.name)))?;
    Ok(Prepared {
        unit: Unit {
            name: run.name,
            label: run.label,
            uid,
            path,
            manager,
        },
        backend,
        home,
        record,
    })
}

/// The refusal of a build that is not distributed, which `install` alone makes.
fn require_distributed(run: &ChildRun<'_>) -> Result<(), FatalError> {
    match run.host.release.build {
        Build::Distributed => Ok(()),
        build => Err(FatalError::new(messages::build(
            run.name,
            build == Build::Development,
        ))),
    }
}

/// The files the plugin's file records, or the refusal of a damaged or unknown-format file.
fn recorded_files(prepared: &Prepared<'_>, child: Child) -> Result<Vec<CommittedFile>, Error> {
    let file = PluginRecord::new(&prepared.record, RECORD_NAME);
    match file.read()? {
        RecordedRead::Refused(refused) => Err(FatalError::new(messages::record(
            prepared.unit.name,
            &refused.path,
            child.word(),
        ))
        .into()),
        RecordedRead::Read { files, .. } => Ok(files),
    }
}

/// The sentence one refusal of the unit's path states.
fn refusal_of(name: &str, refusal: &Refusal) -> FatalError {
    match refusal.reason {
        RefusalReason::Unrecorded => FatalError::new(messages::unrecorded(name, &refusal.path)),
        RefusalReason::Changed => FatalError::new(messages::changed(name, &refusal.path)),
        RefusalReason::Damaged | RefusalReason::UnknownFormat => {
            FatalError::new(messages::record(name, &refusal.path, Child::Install.word()))
        }
        _ => FatalError::new(messages::irregular(name, &refusal.path)),
    }
}

/// Fails with the first refusal, when there is one.
fn refuse(name: &str, refused: &[Refusal]) -> Result<(), FatalError> {
    match refused.first() {
        Some(refusal) => Err(refusal_of(name, refusal)),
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

/// Renders the unit after checking that its paths, description, and environment can be stored.
fn render_unit(
    prepared: &Prepared<'_>,
    run: &ChildRun<'_>,
    settings: &Service,
    output: Option<&Path>,
) -> Result<String, Error> {
    let description = run
        .description
        .map_or_else(|| run.name.to_owned(), single_line);
    let program = required_program(run.name, run.host)?;
    let home = required_text(run.name, prepared.home)?;
    let output = output
        .map(|path| required_text(run.name, path))
        .transpose()?;
    let holds = program
        .iter()
        .map(String::as_str)
        .chain([description.as_str(), home])
        .chain(output)
        .any(|text| text.chars().any(char::is_control));
    if holds {
        return Err(FatalError::new(messages::control_character(run.name)).into());
    }

    let environment = match &settings.environment {
        Some(environment) => environment(run.host)?,
        None => Env::new(),
    };
    let mut environment: Vec<_> = environment.into_iter().collect();
    if environment.iter().any(|(name, value)| {
        name.chars()
            .chain(value.chars())
            .any(|character| character.is_control() && !matches!(character, '\t' | '\n' | '\r'))
    }) {
        return Err(FatalError::new(messages::control_character(run.name)).into());
    }
    environment
        .sort_unstable_by(|(left, _), (right, _)| left.encode_utf16().cmp(right.encode_utf16()));
    if let Some(variable) = environment
        .iter()
        .find_map(|(name, value)| repeated_outside_utf8(run.host, name, value))
    {
        return Err(FatalError::new(messages::variable_not_utf8(run.name, variable)).into());
    }
    let words: Vec<String> = program.iter().chain(&settings.run).cloned().collect();
    Ok(prepared.backend.render(&UnitValues {
        label: run.label,
        words: &words,
        home,
        description: &description,
        environment: &environment,
        output,
        stop_timeout: settings.stop_timeout,
    }))
}

/// Creates the parent folder without opening the output file.
fn create_output_folder(name: &str, output: &Path) -> Result<(), Error> {
    let folder = output.parent().unwrap_or(output);
    fs::create_dir_all(folder).map_err(|error| {
        let sentence = match error.kind() {
            ErrorKind::NotADirectory | ErrorKind::AlreadyExists => {
                messages::output_folder_blocked(name, folder)
            }
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
                messages::output_folder_unwritable(
                    name,
                    folder,
                    error.kind() == ErrorKind::ReadOnlyFilesystem,
                )
            }
            _ => return error.into(),
        };
        FatalError::new(sentence).into()
    })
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
    Ok(listed && matches!(observe(unit)?, Observed::File { digest: held, .. } if held == digest))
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
    record: &PluginRecord,
    request: &InstallRequest,
) -> Result<(), Error> {
    let unit = &prepared.unit;
    for file in files.iter().filter(|file| file.path != unit.path) {
        prepared.backend.retire(unit, &file.path).await?;
    }
    match record.install(request, unit.manager.signal)? {
        InstallOutcome::Refused(refused) => refuse(unit.name, &refused).map_err(Error::from),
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
    if matches!(observe(path)?, Observed::File { mode, .. } if mode != UNIT_MODE) {
        fs::set_permissions(path, fs::Permissions::from_mode(UNIT_MODE)).map_err(|error| {
            let another = owned_by_another(path, unit.uid);
            unit_mode_failure(path, unit.name, another, error)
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
/// user who does not own the unit, and also for a file marked immutable, so the ownership
/// sentence is said only when another user owns the unit. `ErrorKind::PermissionDenied` covers
/// EPERM and EACCES, so the raw OS error decides. Any other failure goes through the
/// installed-files module's write mapping.
fn unit_mode_failure(unit: &Path, name: &str, another: bool, error: std::io::Error) -> Error {
    if another && error.raw_os_error() == Some(nix::libc::EPERM) {
        FatalError::new(messages::unit_owned_by_another(name, unit)).into()
    } else {
        InstallationError::from(write_failure(unit, error)).into()
    }
}

/// What `install` did: the checks' findings, whether it wrote the unit, and how it starts.
pub(super) struct Installed<'a> {
    pub(super) prepared: Prepared<'a>,
    pub(super) written: bool,
    /// The start window's final reading, which is running, or none for a unit left for the next
    /// login.
    pub(super) reading: Option<Reading>,
    pub(super) session: SessionReading,
}

/// `install`: the checks and refusals, then the unit written unless unchanged, given its mode,
/// loaded, and started, or on launchd with no login session left for the next login.
///
/// Checks writes before creating the output folder. A pending record takes the install path even
/// when the unit matches, so the record is committed and the manager reloads. Setting the mode
/// also tightens an unchanged unit an earlier release wrote with a wider mode. The session is the
/// one the manager read before it started the unit, or, on systemd, the one read once the start
/// window passed.
pub(super) async fn install_child<'a, R>(
    run: &'a ChildRun<'a>,
    out: &Out<R>,
    settings: &Service,
) -> Result<Installed<'a>, Error> {
    let prepared = prepare(run)?;
    require_distributed(run)?;
    let output = prepared.output_path(settings);
    let text = render_unit(&prepared, run, settings, output.as_deref())?;
    let unit = &prepared.unit;
    let files = recorded_files(&prepared, Child::Install)?;
    refuse(run.name, &target_refusals(&[unit.path.as_path()], &files)?)?;
    let record = PluginRecord::new(&prepared.record, RECORD_NAME).with_log(run.log);
    let unchanged = !record.has_pending()? && is_unchanged(&unit.path, &text, &files)?;
    let request =
        InstallRequest::new().files([InstalledFile::new(&unit.path, text).mode(UNIT_MODE)]);
    if !unchanged {
        record.check_install(&request)?;
    }
    if let Some(output) = output {
        create_output_folder(run.name, &output)?;
    }
    if unchanged {
        out.info(&messages::unchanged(&unit.path)).await?;
    } else {
        write_unit(&prepared, out, &files, &record, &request).await?;
    }
    give_unit_mode(unit)?;
    let (reading, session) = start_unit(&prepared, !unchanged).await?;
    Ok(Installed {
        prepared,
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
    let unit = &prepared.unit;
    let record = PluginRecord::new(&prepared.record, RECORD_NAME).with_log(run.log);
    record.check_uninstall(&UninstallRequest::new())?;
    for file in files {
        prepared.backend.retire(unit, &file.path).await?;
    }
    let done = match record.uninstall(&UninstallRequest::new(), run.signal)? {
        UninstallOutcome::Refused(refused) => {
            let path = refused
                .first()
                .map_or_else(|| prepared.record.clone(), |refusal| refusal.path.clone());
            return Err(FatalError::new(messages::record(
                run.name,
                &path,
                Child::Uninstall.word(),
            ))
            .into());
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
    let prepared = prepare(run)?;
    let files = recorded_files(&prepared, Child::Uninstall)?;
    let path = &prepared.unit.path;
    if exists(path)? && !files.iter().any(|file| &file.path == path) {
        return Err(FatalError::new(messages::unrecorded_uninstall(run.name, path)).into());
    }
    if files.is_empty() {
        return out.success(&messages::nothing_to_remove(run.label)).await;
    }
    remove_units(&prepared, run, out, &files).await
}

/// The children that call the manager for an installed unit.
#[derive(Clone, Copy)]
pub(super) enum Control {
    Start,
    Stop,
    Restart,
}

/// `start`, `stop`, and `restart`: the manager's call for an installed unit, then its line.
pub(super) async fn control(run: &ChildRun<'_>, out: &Out, verb: Control) -> Result<(), Error> {
    let prepared = prepare(run)?;
    if !exists(&prepared.unit.path)? {
        return Err(FatalError::new(messages::not_installed(run.name, run.label)).into());
    }
    let (unit, backend) = (&prepared.unit, prepared.backend);
    let line = match verb {
        Control::Start => {
            let method = backend.start(unit).await?;
            let last = confirm_start(backend, unit, StartVerb::Start, method).await?;
            start_line(run.label, StartVerb::Start, last.pid)
        }
        Control::Stop => {
            backend.stop(unit).await?;
            messages::stopped(run.label)
        }
        Control::Restart => {
            let method = backend.restart(unit).await?;
            let last = confirm_start(backend, unit, StartVerb::Restart, method).await?;
            start_line(run.label, StartVerb::Restart, last.pid)
        }
    };
    out.success(&line).await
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
            "notes",
            another,
            io::Error::from_raw_os_error(raw),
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
