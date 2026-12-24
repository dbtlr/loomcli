//! What an author declares: a hook at any event, or at one the agents filter with a matcher.

use super::types::{AgentHookEvent, AgentHookFilteredEvent};

/// One command a coding agent runs at one of its own events: the event, the application's argument
/// words, and optionally a matcher, a time limit, and a status message.
///
/// ```
/// use loomcli_plugins::agent_hooks::{AgentHook, AgentHookEvent, AgentHookFilteredEvent};
///
/// let hooks = [
///     AgentHook::matching(
///         AgentHookFilteredEvent::SessionStart,
///         "startup",
///         ["guide", "--hook"],
///     ),
///     AgentHook::new(AgentHookEvent::Stop, ["save"])
///         .timeout_seconds(10)
///         .status_message("Saving your notes"),
/// ];
/// # let _ = hooks;
/// ```
///
/// Neither agent filters `UserPromptSubmit` or `Stop`, so a hook with a matcher there does not
/// compile:
///
/// ```compile_fail,E0599
/// use loomcli_plugins::agent_hooks::{AgentHook, AgentHookFilteredEvent};
///
/// let save = AgentHook::matching(AgentHookFilteredEvent::Stop, "startup", ["save"]);
/// ```
///
/// ```compile_fail,E0599
/// use loomcli_plugins::agent_hooks::{AgentHook, AgentHookFilteredEvent};
///
/// let check = AgentHook::matching(AgentHookFilteredEvent::UserPromptSubmit, "x", ["check"]);
/// ```
#[derive(Clone, Debug, PartialEq, Eq)]
#[must_use]
pub struct AgentHook {
    pub(super) event: AgentHookEvent,
    pub(super) run: Vec<String>,
    pub(super) matcher: Option<String>,
    pub(super) timeout_seconds: Option<u64>,
    pub(super) status_message: Option<String>,
}

impl AgentHook {
    /// A hook at every occurrence of `event`. `run` is the argument words the agent runs the
    /// application with, such as `["guide", "--hook"]`.
    pub fn new(event: AgentHookEvent, run: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Self {
            event,
            run: run.into_iter().map(Into::into).collect(),
            matcher: None,
            timeout_seconds: None,
            status_message: None,
        }
    }

    /// A hook at the occurrences of `event` that `matcher` selects. The plugin writes the matcher
    /// to both agents as given, and its values are each agent's own, such as `startup` for a
    /// session's start or a tool's name for a tool's use.
    pub fn matching(
        event: AgentHookFilteredEvent,
        matcher: impl Into<String>,
        run: impl IntoIterator<Item = impl Into<String>>,
    ) -> Self {
        Self {
            matcher: Some(matcher.into()),
            ..Self::new(event.into(), run)
        }
    }

    /// How long the agent lets the command run, in seconds. The agent's own default when left out.
    pub fn timeout_seconds(self, seconds: u64) -> Self {
        Self {
            timeout_seconds: Some(seconds),
            ..self
        }
    }

    /// What the agent shows while the command runs.
    pub fn status_message(self, message: impl Into<String>) -> Self {
        Self {
            status_message: Some(message.into()),
            ..self
        }
    }
}
