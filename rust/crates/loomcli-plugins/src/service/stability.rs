//! The start window shared by start confirmation and `status --check`.

use std::time::Duration;

use loomcli_core::{Error, FatalError, Phrase};

use super::backend::{Backend, Reading, StartMethod, Unit, Unreadable};
use super::manager::{Answer, READ_LIMIT_SECONDS, Read};
use super::status::ServiceSession;
use super::{command_phrases, messages};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum StartVerb {
    Install,
    Start,
    Restart,
}

impl StartVerb {
    pub(super) fn word(self) -> &'static str {
        match self {
            Self::Install => "install",
            Self::Start => "start",
            Self::Restart => "restart",
        }
    }
}

/// The interval begins when the first state read returns.
const START_WINDOW: Duration = Duration::from_secs(3);

fn changed(before: Option<u64>, after: Option<u64>) -> bool {
    before.zip(after).is_some_and(|(first, last)| first != last)
}

/// Waits after a running reading or a launchd agent awaiting its first process after bootstrap.
pub(super) async fn compare(
    backend: Backend,
    unit: &Unit<'_>,
    installed: bool,
    first: &Reading,
) -> Result<(Reading, bool), Error> {
    unit.manager.pause(START_WINDOW).await?;
    let last = backend.read(unit, installed).await?;
    let was_replaced = last.running
        && if first.running {
            changed(first.pid, last.pid) || changed(first.restarts, last.restarts)
        } else {
            last.restarts.unwrap_or(0) > 0 || last.last_exit_code.is_some()
        };
    Ok((last, was_replaced))
}

impl Unreadable {
    /// The note from a state read the manager could not supply.
    pub(super) fn note(&self, unit: &Unit<'_>) -> Phrase {
        let call = &self.call;
        match &self.answer {
            Read::Answered(Answer::Missing(_)) => {
                messages::missing_sentence(unit.name, call.command.program)
            }
            Read::TimedOut => messages::timed_out(
                call.manager,
                &call.target,
                call.report(),
                READ_LIMIT_SECONDS,
            ),
            Read::Answered(Answer::Exited { code, .. }) => {
                messages::unreadable(call.manager, &call.target, call.report(), *code)
            }
        }
    }

    /// The state read failed after the manager accepted a start, or the session check before one.
    pub(super) fn start_failure(&self, unit: &Unit<'_>, verb: StartVerb) -> FatalError {
        let call = &self.call;
        match &self.answer {
            Read::Answered(Answer::Missing(error)) => {
                FatalError::with_cause(self.note(unit), Error::from(error.clone()))
            }
            Read::TimedOut => FatalError::new(messages::start_read_timed_out(
                call.manager,
                &call.target,
                call.report(),
                READ_LIMIT_SECONDS,
                verb.word(),
            )),
            Read::Answered(Answer::Exited { code, .. }) => {
                FatalError::new(messages::exited(call.command.text(), *code, call.report()))
            }
        }
    }
}

fn start_failure(backend: Backend, unit: &Unit<'_>, reading: &Reading, verb: StartVerb) -> Error {
    if let Some(unreadable) = &reading.unreadable {
        return unreadable.start_failure(unit, verb).into();
    }
    let state_call = backend.state_call(unit);
    let report = state_call.report();
    FatalError::new(if reading.state == "restarting" {
        command_phrases::start_keeps_restarting(
            unit,
            backend.name(),
            report,
            reading.last_exit_code,
        )
    } else {
        messages::start_not_running(unit.label, &reading.state, report, reading.last_exit_code)
    })
    .into()
}

/// Confirms an accepted start without reading the session or probing the application, and answers
/// the final reading, which is running.
pub(super) async fn confirm_start(
    backend: Backend,
    unit: &Unit<'_>,
    verb: StartVerb,
    method: StartMethod,
) -> Result<Reading, Error> {
    let first = backend.read(unit, true).await?;
    let first_launch = method == StartMethod::Bootstrap && first.first_launch_pending;
    if !first.running && !first_launch {
        return Err(start_failure(backend, unit, &first, verb));
    }
    let (last, was_replaced) = compare(backend, unit, true, &first).await?;
    if !last.running {
        return Err(start_failure(backend, unit, &last, verb));
    }
    if was_replaced {
        let state_call = backend.state_call(unit);
        let report = state_call.report();
        return Err(FatalError::new(messages::replaced_during_check(
            unit.label,
            report,
            last.last_exit_code,
        ))
        .into());
    }
    Ok(last)
}

/// The line `start` or `restart` prints once the start window passed.
pub(super) fn start_line(label: &str, verb: StartVerb, pid: Option<u64>) -> Phrase {
    match (verb, pid) {
        (StartVerb::Restart, Some(pid)) => messages::restarted_with_pid(label, pid),
        (StartVerb::Restart, None) => messages::restarted(label),
        (_, Some(pid)) => messages::started_with_pid(label, pid),
        (_, None) => messages::started(label),
    }
}

/// A failed status check explains the final reading after the ordinary status report. A launchd
/// agent that is not loaded with no login session names the missing session, and a user service that
/// is not installed names the system service that is, which `system_note` says.
pub(super) fn check_failure(
    backend: Backend,
    unit: &Unit<'_>,
    reading: &Reading,
    was_replaced: bool,
    session: Option<&ServiceSession>,
    system_note: Option<Phrase>,
) -> Error {
    let state_call = backend.state_call(unit);
    let report = state_call.report();
    let waits_for_login = session.is_some_and(|session| !session.logged_in);
    let phrase = if was_replaced {
        messages::replaced_during_check(unit.label, report, reading.last_exit_code)
    } else {
        match (reading.state.as_str(), &reading.unreadable) {
            ("not installed", _) => {
                system_note.unwrap_or_else(|| command_phrases::not_installed(unit))
            }
            ("not loaded", _) if waits_for_login => messages::check_no_session(unit.label),
            ("inactive" | "not loaded", _) => {
                command_phrases::check_service_stopped(unit, &reading.state)
            }
            (_, Some(unreadable))
                if matches!(&unreadable.answer, Read::Answered(Answer::Missing(_))) =>
            {
                unreadable.note(unit)
            }
            _ => messages::check_service_state(unit.label, &reading.state, report),
        }
    };
    FatalError::new(phrase).into()
}
