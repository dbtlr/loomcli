//! `hooks status`: each declared entry at each agent it acts on, and the recorded entries this
//! version does not write that a file still holds. It writes nothing.

use loomcli_core::{Error, Phrase, ViewContext, inputs::display_word, localized_text};

use super::survey::{ChildRun, Declared, Held, Recorded, Survey, check, prepare};
use super::types::{AgentHookAgent, AgentHookState, AgentHookStatus};
use super::wording::entry_name;
use super::{Child, messages};
use crate::aligned_rows::aligned_rows;
use crate::wording::shown;

/// What status reports: its rows, and the lines after them.
pub(super) struct Report {
    pub(super) rows: Vec<AgentHookStatus>,
    pub(super) notices: Vec<Phrase>,
}

/// What the operator can do about an entry's state, and what Codex needs before it runs the hook.
fn notes_of(
    name: &str,
    agent: AgentHookAgent,
    declared: &Declared,
    agent_option: Option<&str>,
) -> Vec<Phrase> {
    let agent_name = agent.as_str();
    let state = match declared.state {
        AgentHookState::Missing => {
            agent_option.map(|option| messages::missing_note(name, agent_name, option))
        }
        AgentHookState::Stale => {
            agent_option.map(|option| messages::stale_note(name, agent_name, option))
        }
        AgentHookState::Modified => {
            agent_option.map(|option| messages::modified_note(name, agent_name, option))
        }
        AgentHookState::Current => declared
            .recorded
            .is_none()
            .then(|| messages::unrecorded_note(name)),
    };
    let review = agent == AgentHookAgent::Codex && declared.state != AgentHookState::Missing;
    state
        .into_iter()
        .chain(review.then_some(messages::REVIEW_NOTE))
        .collect()
}

/// The row of one entry at one agent.
fn row(
    name: &str,
    survey: &Survey<'_>,
    declared: &Declared,
    agent_option: Option<&str>,
) -> AgentHookStatus {
    let notes = notes_of(name, survey.agent.name, declared, agent_option);
    AgentHookStatus {
        agent: survey.agent.name,
        event: declared.entry.event,
        matcher: declared.entry.matcher.clone(),
        commands: declared.entry.commands.clone(),
        state: declared.state,
        file: display_word(survey.agent.file.as_os_str()),
        notes: notes.iter().map(|note| note.text().to_owned()).collect(),
        phrases: notes.into_iter().collect(),
    }
}

/// The line of each recorded entry this version does not write that its file still holds.
fn notices_of<'a>(
    name: &'a str,
    survey: &'a Survey<'_>,
    agent_option: Option<&'a str>,
) -> impl Iterator<Item = Phrase> + 'a {
    survey.unwritten.iter().filter_map(move |unwritten| {
        let entry = &unwritten.entry.entry;
        let (event, matcher) = (entry.event.as_str(), entry.matcher.as_deref());
        let file = &unwritten.entry.recorded.path;
        let agent = survey.agent.name.as_str();
        match unwritten.held {
            Held::Equal => Some(match agent_option {
                Some(option) => messages::unwritten_hook(name, event, matcher, agent, file, option),
                None => messages::unwritten_hook_without_agent(name, event, matcher, file),
            }),
            Held::Changed => Some(messages::unwritten_hook_changed(name, event, matcher, file)),
            Held::Gone => None,
        }
    })
}

/// `hooks status`: the named agent, or every one found or recorded, in table order.
pub(super) async fn hooks_status(
    run: &ChildRun<'_, AgentHookStatus>,
    named: Option<AgentHookAgent>,
) -> Result<Report, Error> {
    let prepared = prepare(run, check(run, Child::Status, named)?)?;
    let (acted, skipped): (Vec<&Recorded>, Vec<&Recorded>) =
        prepared.agents.iter().partition(|recorded| {
            named.is_some() || recorded.agent.found || !recorded.recorded.is_empty()
        });
    let surveys = acted
        .into_iter()
        .map(|recorded| prepared.survey_agent(recorded))
        .collect::<Result<Vec<_>, Error>>()?;
    for Recorded { agent, .. } in skipped {
        let skipped = messages::skipped_agent(agent.name.as_str(), &agent.directory);
        run.out.info(&skipped).await?;
    }
    let agent_option = run
        .agent_option
        .cli
        .then_some(run.agent_option.spelling.as_str());
    Ok(Report {
        rows: surveys
            .iter()
            .flat_map(|survey| {
                survey
                    .declared
                    .iter()
                    .map(|declared| row(run.name, survey, declared, agent_option))
            })
            .collect(),
        notices: surveys
            .iter()
            .flat_map(|survey| notices_of(run.name, survey, agent_option))
            .collect(),
    })
}

/// The default row view: a headline and the padded rows, a blank line before each block but the
/// first.
pub(super) fn text(row: &AgentHookStatus, index: usize, context: &ViewContext) -> String {
    let mut rows = vec![(context.localize(&messages::FILE_LABEL), shown(&row.file))];
    rows.extend(
        row.commands
            .iter()
            .map(|command| (context.localize(&messages::COMMAND_LABEL), shown(command))),
    );
    rows.extend(row.notes.iter().map(|note| {
        (
            context.localize(&messages::NOTE_LABEL),
            shown(&localized_text(row, note, context)),
        )
    }));
    format!(
        "{}{} for {}: {}\n{}",
        if index == 0 { "" } else { "\n" },
        entry_name(row.event.as_str(), row.matcher.as_deref()),
        row.agent.as_str(),
        row.state.as_str(),
        aligned_rows(&rows)
    )
}
