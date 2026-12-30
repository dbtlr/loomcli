//! `hooks install`: every agent is read and checked before any file is written, and then each
//! agent's entries are written through the installed-files module and reported.

use loomcli_core::{Build, Error, FatalError};

use super::agents::LOCK_NAME;
use super::change::{changed_codex, declared_row, unwritten_row};
use super::entry::HOOKS_MEMBER;
use super::survey::{ChildRun, Prepared, Recorded, Survey, check, prepare, record_refusal};
use super::types::{AgentHookAgent, AgentHookChange, AgentHookChangeKind, AgentHookState};
use super::{Child, messages};
use crate::installation::{
    EntryChange, EntryOutcome, InstallOutcome, InstallRequest, InstalledEntry, JsonEntry,
    RefusalReason, same_entry, take_turn,
};

/// The agents install acts on, or its failure when the named one, or every one, is not there.
fn found_agents<'a>(
    prepared: &'a Prepared<'_>,
    named: Option<AgentHookAgent>,
) -> Result<Vec<&'a Recorded>, Error> {
    let found: Vec<&Recorded> = prepared
        .agents
        .iter()
        .filter(|recorded| recorded.agent.found)
        .collect();
    if !found.is_empty() {
        return Ok(found);
    }
    Err(FatalError::new(match (named, prepared.agents.as_slice()) {
        (None, [claude, codex]) => messages::no_agent(
            prepared.name,
            &claude.agent.directory,
            &codex.agent.directory,
        ),
        (_, [first, ..]) => messages::agent_missing(
            prepared.name,
            first.agent.name.as_str(),
            &first.agent.directory,
        ),
        _ => return Ok(found),
    })
    .into())
}

/// What the installed-files module is asked to do for one agent.
fn request_of(survey: &Survey<'_>) -> InstallRequest {
    InstallRequest::new()
        .entries(survey.declared.iter().map(|declared| {
            InstalledEntry::new(JsonEntry {
                path: survey.agent.file.clone(),
                pointer: vec![
                    HOOKS_MEMBER.to_owned(),
                    declared.entry.event.as_str().to_owned(),
                ],
                value: declared.entry.value.clone(),
            })
            .recorded(
                declared
                    .recorded
                    .as_ref()
                    .map(|entry| entry.recorded.clone()),
            )
            .hold(declared.state == AgentHookState::Modified)
        }))
        .release_entries(survey.released())
}

/// Whether an agent holds only entries the operator added, so there is nothing to write or record.
fn has_nothing_to_record(prepared: &Prepared<'_>, survey: &Survey<'_>) -> Result<bool, Error> {
    let theirs = survey.unwritten.is_empty()
        && survey.declared.iter().all(|declared| {
            declared.state == AgentHookState::Current && declared.recorded.is_none()
        });
    Ok(theirs && !prepared.file_of(survey.agent).has_pending()?)
}

/// Installs one agent's entries and answers what the module did to each, listed ones first.
fn outcomes_of(
    run: &ChildRun<'_, AgentHookChange>,
    prepared: &Prepared<'_>,
    survey: &Survey<'_>,
) -> Result<Vec<EntryOutcome>, Error> {
    let outcome = prepared
        .file_of(survey.agent)
        .with_log(run.log)
        .install(&request_of(survey), run.signal)?;
    match outcome {
        InstallOutcome::Installed(done) => Ok(done.entries),
        // Each file and record was judged first, so a refusal means another program changed one.
        InstallOutcome::Refused(refused) => Err(match refused.first() {
            Some(refusal)
                if !matches!(
                    refusal.reason,
                    RefusalReason::Damaged | RefusalReason::UnknownFormat
                ) =>
            {
                FatalError::new(messages::agent_file_not_file(
                    run.name,
                    &refusal.path,
                    Child::Install.word(),
                ))
            }
            _ => record_refusal(
                run.name,
                &prepared.file_of(survey.agent).path(),
                Child::Install,
            ),
        }
        .into()),
    }
}

/// What the module did to a recorded entry.
pub(super) fn change_of(outcomes: &[EntryOutcome], recorded: &JsonEntry) -> EntryChange {
    outcomes
        .iter()
        .find(|outcome| same_entry(&outcome.entry, recorded))
        .map_or(EntryChange::NotHeld, |outcome| outcome.change)
}

/// Installs one agent's entries and reports a row for each, in the order the run acted.
fn install_agent(
    run: &ChildRun<'_, AgentHookChange>,
    prepared: &Prepared<'_>,
    survey: &Survey<'_>,
) -> Result<Vec<AgentHookChange>, Error> {
    let outcomes = if has_nothing_to_record(prepared, survey)? {
        Vec::new()
    } else {
        outcomes_of(run, prepared, survey)?
    };
    let agent = survey.agent;
    let (listed, unlisted) = outcomes.split_at(survey.declared.len().min(outcomes.len()));
    let declared = survey.declared.iter().enumerate().map(|(at, declared)| {
        let change = listed
            .get(at)
            .map_or(EntryChange::Present, |outcome| outcome.change);
        declared_row(run.name, agent.name, &agent.file, declared, change)
    });
    let unwritten = survey.unwritten.iter().map(|unwritten| {
        let change = change_of(unlisted, &unwritten.entry.recorded);
        unwritten_row(run.name, agent.name, &unwritten.entry, change)
    });
    Ok(declared.chain(unwritten).collect())
}

/// `hooks install`: the checks, then each found agent in table order.
pub(super) async fn install_hooks(
    run: &ChildRun<'_, AgentHookChange>,
    named: Option<AgentHookAgent>,
) -> Result<Vec<AgentHookChange>, Error> {
    let checked = check(run, Child::Install, named)?;
    let _turn = take_turn(run.host, run.signal, run.out, &checked.record, LOCK_NAME).await?;
    let prepared = prepare(run, checked)?;
    let surveys = found_agents(&prepared, named)?
        .into_iter()
        .map(|recorded| prepared.survey_agent(recorded))
        .collect::<Result<Vec<_>, Error>>()?;
    for survey in &surveys {
        prepared
            .file_of(survey.agent)
            .check_install(&request_of(survey))?;
    }
    for Recorded { agent, .. } in &prepared.agents {
        if !agent.found {
            let skipped = messages::skipped_agent(agent.name.as_str(), &agent.directory);
            run.out.info(&skipped).await?;
        }
    }
    let mut rows = Vec::new();
    for survey in &surveys {
        rows.extend(install_agent(run, &prepared, survey)?);
    }
    Ok(rows)
}

/// The lines after the rows: what Codex asks for, a new session, and what a development build runs.
pub(super) async fn say_after_install(
    run: &ChildRun<'_, AgentHookChange>,
    rows: &[AgentHookChange],
) -> Result<(), Error> {
    const WRITTEN: [AgentHookChangeKind; 2] =
        [AgentHookChangeKind::Added, AgentHookChangeKind::Replaced];
    if changed_codex(rows, &WRITTEN) {
        run.out.info(&messages::REVIEW_NEW_HOOK).await?;
    }
    if changed_codex(rows, &[AgentHookChangeKind::Removed]) {
        run.out.info(&messages::REVIEW_AFTER_REMOVAL).await?;
    }
    if rows.iter().any(|row| WRITTEN.contains(&row.change)) {
        run.out.info(&messages::START_NEW_SESSION).await?;
    }
    let build = match run.host.release.build {
        Build::Distributed => return Ok(()),
        Build::Development => "development",
        Build::Source => "source",
    };
    run.out.info(&messages::build_note(run.name, build)).await
}
