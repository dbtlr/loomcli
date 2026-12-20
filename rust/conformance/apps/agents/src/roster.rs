//! The fixed roster every Command reads, and the failure a lookup raises.

use loomcli_core::{EX_DATAERR, Failure, FatalError, escape, escape_control_characters};
use loomcli_plugins::manifest::extension::DeclaredFailure;
use serde::Serialize;

/// One agent on the roster.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct Agent {
    /// The agent's name.
    pub(crate) name: &'static str,
    /// What the agent does.
    pub(crate) role: &'static str,
    /// How many tasks the agent holds.
    pub(crate) tasks: u32,
}

/// The fixed roster, so each case's output depends on its inputs alone.
pub(crate) const ROSTER: [Agent; 3] = [
    Agent {
        name: "ada",
        role: "reviewer",
        tasks: 2,
    },
    Agent {
        name: "lin",
        role: "builder",
        tasks: 3,
    },
    Agent {
        name: "kai",
        role: "builder",
        tasks: 0,
    },
];

/// A name the roster does not hold, a declared failure with its own code and exit code.
#[derive(Debug, Failure)]
#[failure(code = "unknown-agent", exit_code = EX_DATAERR)]
pub(crate) struct UnknownAgentError {
    #[failure(base)]
    base: FatalError,
}

impl UnknownAgentError {
    /// The failure for `name`, quoted with its control characters and style delimiters escaped.
    #[must_use]
    pub(crate) fn new(name: &str) -> Self {
        Self {
            base: FatalError::new(format!(
                "No agent is named \"{}\". Run agents list to see the roster.",
                escape(&escape_control_characters(name))
            )),
        }
    }
}

/// The failures a Command that looks up an agent declares to the manifest.
#[must_use]
pub(crate) fn lookup_failures() -> Vec<DeclaredFailure> {
    vec![DeclaredFailure::of::<UnknownAgentError>(
        "The roster holds no agent by that name.",
    )]
}

/// The agent with this name, or `UnknownAgentError`.
pub(crate) fn find_agent(name: &str) -> Result<Agent, UnknownAgentError> {
    ROSTER
        .iter()
        .find(|agent| agent.name == name)
        .cloned()
        .ok_or_else(|| UnknownAgentError::new(name))
}

/// The agents in one role, or every agent when the role is omitted.
#[must_use]
pub(crate) fn in_role(role: Option<&str>) -> Vec<Agent> {
    ROSTER
        .iter()
        .filter(|agent| role.is_none_or(|role| agent.role == role))
        .cloned()
        .collect()
}
