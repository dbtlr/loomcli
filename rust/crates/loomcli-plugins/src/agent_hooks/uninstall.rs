//! `hooks uninstall`: removes each recorded entry from the file the record names, whatever the
//! agent's file is now, leaves a copy the operator changed, and deletes each agent's plugin's file.

use loomcli_core::Error;

use super::agents::LOCK_NAME;
use super::change::{changed_codex, unwritten_row};
use super::install::change_of;
use super::survey::{ChildRun, Prepared, Survey, check, prepare, record_refusal};
use super::types::{AgentHookAgent, AgentHookChange, AgentHookChangeKind};
use super::{Child, messages};
use crate::installation::{UninstallOutcome, UninstallRequest, take_turn};

/// What the installed-files module is asked to do for one agent.
fn request_of(survey: &Survey<'_>) -> UninstallRequest {
    UninstallRequest::new().release_entries(survey.released())
}

/// Uninstalls one agent's entries and reports a row for each, in the record's order.
fn uninstall_agent(
    run: &ChildRun<'_, AgentHookChange>,
    prepared: &Prepared<'_>,
    survey: &Survey<'_>,
) -> Result<Vec<AgentHookChange>, Error> {
    let file = prepared.file_of(survey.agent).with_log(run.log);
    let done = match file.uninstall(&request_of(survey), run.signal)? {
        UninstallOutcome::Uninstalled(done) => done,
        // The record was judged first, so a refusal means another program changed it since.
        UninstallOutcome::Refused(_) => {
            return Err(record_refusal(run.name, &file.path(), Child::Uninstall).into());
        }
    };
    Ok(survey
        .unwritten
        .iter()
        .map(|unwritten| {
            let change = change_of(&done.entries, &unwritten.entry.recorded);
            unwritten_row(run.name, survey.agent.name, &unwritten.entry, change)
        })
        .collect())
}

/// `hooks uninstall`: the checks, then each agent whose plugin's file records an entry.
pub(super) async fn uninstall_hooks(
    run: &ChildRun<'_, AgentHookChange>,
    named: Option<AgentHookAgent>,
) -> Result<Vec<AgentHookChange>, Error> {
    let checked = check(run, Child::Uninstall, named)?;
    let _turn = take_turn(run.host, run.signal, run.out, &checked.record, LOCK_NAME).await?;
    let prepared = prepare(run, checked)?;
    let mut surveys = Vec::new();
    for recorded in &prepared.agents {
        if !recorded.recorded.is_empty() || prepared.file_of(&recorded.agent).has_pending()? {
            surveys.push(prepared.survey_recorded(recorded)?);
        }
    }
    for survey in &surveys {
        prepared
            .file_of(survey.agent)
            .check_uninstall(&request_of(survey))?;
    }
    let mut rows = Vec::new();
    for survey in &surveys {
        rows.extend(uninstall_agent(run, &prepared, survey)?);
    }
    Ok(rows)
}

/// The line after the rows: what a removal does to Codex's approvals, or that there was none.
pub(super) async fn say_after_uninstall(
    run: &ChildRun<'_, AgentHookChange>,
    rows: &[AgentHookChange],
    named: Option<AgentHookAgent>,
) -> Result<(), Error> {
    if rows.is_empty() {
        let nothing = messages::nothing_to_remove(run.name, named.map(AgentHookAgent::as_str));
        run.out.success(&nothing).await?;
    }
    if changed_codex(rows, &[AgentHookChangeKind::Removed]) {
        run.out.info(&messages::REVIEW_AFTER_REMOVAL).await?;
    }
    Ok(())
}
