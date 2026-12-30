//! What every child of `hooks` reads before it acts, in the order the contract states its checks:
//! the platform, the home, the record's directory, each agent's record, the agents, and each file.

use crate::own_spelling::OwnSpelling;
use std::path::PathBuf;

use loomcli_core::{Error, FatalError, Host, Log, Out, RowsResult, RunSignal};

use super::agents::{Agent, selected_agents};
use super::entry::{HookEntry, RecordedEntry, declared_entries, holds_changed_copy, holds_equal};
use super::file::{EventFiles, Reader};
use super::hook::AgentHook;
use super::types::{AgentHookAgent, AgentHookState};
use super::{Child, messages};
use crate::installation::{
    InstallationError, JsonEntry, PluginRecord, RecordedRead, Turn, real_path, record_directory,
    required_program, take_turn,
};

/// What a child reads from its action: the application, the run, and the lanes it writes.
pub(super) struct ChildRun<'a, Row> {
    pub(super) name: &'a str,
    pub(super) host: &'a Host,
    pub(super) signal: &'a RunSignal,
    pub(super) log: &'a Log,
    pub(super) out: &'a Out<RowsResult<Row>>,
    pub(super) hooks: &'a [AgentHook],
    /// `install`'s agent option, as the sentences name it.
    pub(super) agent_option: OwnSpelling,
}

/// One agent with what its plugin's file records, before any agent's file is read.
pub(super) struct Recorded {
    pub(super) agent: Agent,
    pub(super) recorded: Vec<RecordedEntry>,
}

/// One child's run after the checks no agent's file decides.
pub(super) struct Prepared<'a> {
    pub(super) name: &'a str,
    pub(super) child: Child,
    host: &'a Host,
    hooks: &'a [AgentHook],
    pub(super) agent_option: String,
    pub(super) record: PathBuf,
    pub(super) agents: Vec<Recorded>,
}

/// An entry this version writes, at one agent: its state, and the recorded entry it stands for.
pub(super) struct Declared {
    pub(super) entry: HookEntry,
    pub(super) state: AgentHookState,
    pub(super) recorded: Option<RecordedEntry>,
}

/// What the file a record names holds of an entry this version does not write.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Held {
    Equal,
    Changed,
    Gone,
}

/// A recorded entry this version does not write, and what its file holds of it.
pub(super) struct Unwritten {
    pub(super) entry: RecordedEntry,
    pub(super) held: Held,
}

/// One agent's entries, read from its file and from each other file its record names.
pub(super) struct Survey<'a> {
    pub(super) agent: &'a Agent,
    pub(super) declared: Vec<Declared>,
    pub(super) unwritten: Vec<Unwritten>,
}

impl Survey<'_> {
    /// The recorded entries the module drops with their files unread, because the operator changed
    /// each one's copy.
    pub(super) fn released(&self) -> impl Iterator<Item = JsonEntry> {
        self.unwritten
            .iter()
            .filter(|unwritten| unwritten.held == Held::Changed)
            .map(|unwritten| unwritten.entry.recorded.clone())
    }
}

/// The refusal of a plugin's file the child cannot read.
pub(super) fn record_refusal(name: &str, record: &std::path::Path, child: Child) -> FatalError {
    FatalError::new(if child == Child::Status {
        messages::status_record_unreadable(name, record)
    } else {
        messages::record_unreadable(name, record, child.word())
    })
}

/// What a child knows before it reads the record.
pub(super) struct Checked {
    child: Child,
    places: Vec<(AgentHookAgent, PathBuf)>,
    record: PathBuf,
}

/// The checks before the record: the platform, the program's path for an install, the home, and
/// the record's directory.
pub(super) fn check<Row>(
    run: &ChildRun<'_, Row>,
    child: Child,
    named: Option<AgentHookAgent>,
) -> Result<Checked, Error> {
    let ChildRun { name, host, .. } = *run;
    if host.platform == "win32" {
        return Err(FatalError::new(messages::not_on_windows(name, child.word())).into());
    }
    if child == Child::Install {
        required_program(name, host)?;
    }
    let places = selected_agents(named)
        .into_iter()
        .map(|agent| Ok((agent, agent.directory(name, host)?)))
        .collect::<Result<Vec<_>, FatalError>>()?;
    Ok(Checked {
        child,
        places,
        record: record_directory(name, host)?,
    })
}

/// The run's turn at every agent's plugin's file, until it drops.
pub(super) async fn turn<Row>(run: &ChildRun<'_, Row>, checked: &Checked) -> Result<Turn, Error> {
    take_turn(
        run.host,
        run.signal,
        run.out,
        &checked.record,
        "agent-hooks",
    )
    .await
}

/// Reads what each agent's plugin's file records, before any agent's file.
pub(super) fn prepare<'a, Row>(
    run: &ChildRun<'a, Row>,
    Checked {
        child,
        places,
        record,
    }: Checked,
) -> Result<Prepared<'a>, Error> {
    let ChildRun { name, host, .. } = *run;
    let mut read = Vec::new();
    for (agent, directory) in places {
        match PluginRecord::new(&record, agent.record_name()).read()? {
            RecordedRead::Refused(refused) => {
                return Err(record_refusal(name, &refused.path, child).into());
            }
            RecordedRead::Read { entries, .. } => read.push((agent, directory, entries)),
        }
    }
    let agents = read
        .into_iter()
        .map(|(agent, directory, entries)| {
            Ok(Recorded {
                agent: Agent::at(agent, directory)?,
                recorded: entries.into_iter().filter_map(RecordedEntry::of).collect(),
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    Ok(Prepared {
        name,
        child,
        host,
        hooks: run.hooks,
        agent_option: run.agent_option.spelling.clone(),
        record,
        agents,
    })
}

impl Prepared<'_> {
    fn reader(&self) -> Reader<'_> {
        Reader {
            name: self.name,
            child: self.child,
        }
    }

    /// The plugin's file of an agent.
    pub(super) fn file_of(&self, agent: &Agent) -> PluginRecord {
        PluginRecord::new(&self.record, agent.name.record_name())
    }

    /// The state of an entry this version writes, the first the contract's table names.
    fn state_of(
        &self,
        entry: &HookEntry,
        recorded: Option<&RecordedEntry>,
        items: &[serde_json::Value],
    ) -> AgentHookState {
        if let Some(RecordedEntry {
            entry: recorded, ..
        }) = recorded
        {
            if holds_changed_copy(items, recorded, Some(entry), self.host) {
                return AgentHookState::Modified;
            }
            if holds_equal(items, recorded) && !is_same(entry, recorded) {
                return AgentHookState::Stale;
            }
        }
        if holds_equal(items, entry) {
            AgentHookState::Current
        } else {
            AgentHookState::Missing
        }
    }

    /// A recorded entry this version does not write, with what the file the record names holds.
    fn unwritten(&self, entry: &RecordedEntry, files: &EventFiles) -> Unwritten {
        let items = files.items(&entry.recorded.path, entry.entry.event);
        let held = if holds_equal(items, &entry.entry) {
            Held::Equal
        } else if holds_changed_copy(items, &entry.entry, None, self.host) {
            Held::Changed
        } else {
            Held::Gone
        };
        Unwritten {
            entry: entry.clone(),
            held,
        }
    }

    /// One agent's entries: each this version writes with its state in the agent's file, and each
    /// recorded one it does not write, read in the file the record names. A recorded file is the
    /// agent's own when both resolve to one real path.
    pub(super) fn survey_agent<'a>(
        &self,
        Recorded { agent, recorded }: &'a Recorded,
    ) -> Result<Survey<'a>, Error> {
        let real = |path: &std::path::Path| real_path(path).map_err(InstallationError::from);
        let own = real(&agent.file)?;
        let mut here = Vec::new();
        for (at, entry) in recorded.iter().enumerate() {
            if real(&entry.recorded.path)? == own {
                here.push(at);
            }
        }
        let entries = declared_entries(self.host, self.hooks);
        let mut files = EventFiles::default();
        files.add_file(&agent.file);
        for entry in &entries {
            files.add_event(&agent.file, entry.event);
        }
        for entry in recorded {
            files.add_event(&entry.recorded.path, entry.entry.event);
        }
        let files = files.read(self.reader(), Some(&agent.file))?;
        let mut paired = Vec::new();
        let declared = entries
            .into_iter()
            .map(|entry| {
                let items = files.items(&agent.file, entry.event);
                let stands_for = here
                    .iter()
                    .copied()
                    .find(|&at| is_named_alike(&recorded[at].entry, &entry))
                    .filter(|&at| !is_theirs(&entry, &recorded[at].entry, items));
                paired.extend(stands_for);
                let recorded = stands_for.map(|at| recorded[at].clone());
                Declared {
                    state: self.state_of(&entry, recorded.as_ref(), items),
                    entry,
                    recorded,
                }
            })
            .collect();
        Ok(Survey {
            agent,
            declared,
            unwritten: recorded
                .iter()
                .enumerate()
                .filter(|(at, _)| !paired.contains(at))
                .map(|(_, entry)| self.unwritten(entry, &files))
                .collect(),
        })
    }

    /// Every recorded entry of an agent, each read in the file the record names, as `uninstall`
    /// treats it.
    pub(super) fn survey_recorded<'a>(
        &self,
        Recorded { agent, recorded }: &'a Recorded,
    ) -> Result<Survey<'a>, Error> {
        let mut files = EventFiles::default();
        for entry in recorded {
            files.add_event(&entry.recorded.path, entry.entry.event);
        }
        let files = files.read(self.reader(), None)?;
        Ok(Survey {
            agent,
            declared: Vec::new(),
            unwritten: recorded
                .iter()
                .map(|entry| self.unwritten(entry, &files))
                .collect(),
        })
    }
}

/// Whether two entries hold one value.
fn is_same(first: &HookEntry, second: &HookEntry) -> bool {
    holds_equal(std::slice::from_ref(&first.value), second)
}

/// Whether two entries are named alike: the same event and matcher, or likewise no matcher.
fn is_named_alike(first: &HookEntry, second: &HookEntry) -> bool {
    first.event == second.event && first.matcher == second.matcher
}

/// Whether the operator added this version's entry beside the recorded one it differs from. The
/// entry then stands for none, and the recorded one is an entry this version does not write.
fn is_theirs(entry: &HookEntry, recorded: &HookEntry, items: &[serde_json::Value]) -> bool {
    !is_same(entry, recorded) && holds_equal(items, recorded) && holds_equal(items, entry)
}
