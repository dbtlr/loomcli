//! The rows the children report, and the closed sets their members hold.

use loomcli_core::{Phrase, PhrasedData, TextPhrases};
use serde::Serialize;

/// Defines an enum whose variants the agents, the operator, and the rows spell one way.
macro_rules! spelled {
    ($(#[$doc:meta])* $name:ident { $($(#[$variant_doc:meta])* $variant:ident => $spelling:literal,)+ }) => {
        $(#[$doc])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
        #[non_exhaustive]
        pub enum $name {
            $($(#[$variant_doc])* #[serde(rename = $spelling)] $variant,)+
        }

        impl $name {
            /// The value as a row spells it.
            #[must_use]
            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $spelling,)+
                }
            }

            /// The value a row spells `text`.
            pub(super) fn named(text: &str) -> Option<Self> {
                match text {
                    $($spelling => Some(Self::$variant),)+
                    _ => None,
                }
            }
        }
    };
}

spelled! {
    /// An event both Claude Code and Codex run a hook at, spelled as the agents spell it.
    AgentHookEvent {
        /// A session starts.
        SessionStart => "SessionStart",
        /// A session ends.
        SessionEnd => "SessionEnd",
        /// The operator submits a prompt.
        UserPromptSubmit => "UserPromptSubmit",
        /// A tool is about to run.
        PreToolUse => "PreToolUse",
        /// A tool ran.
        PostToolUse => "PostToolUse",
        /// The agent asks for a permission.
        PermissionRequest => "PermissionRequest",
        /// The session is about to be compacted.
        PreCompact => "PreCompact",
        /// The session was compacted.
        PostCompact => "PostCompact",
        /// A subagent starts.
        SubagentStart => "SubagentStart",
        /// A subagent stops.
        SubagentStop => "SubagentStop",
        /// The agent finishes its turn.
        Stop => "Stop",
        /// The agent is interrupted.
        Interrupt => "Interrupt",
    }
}

/// An event the agents filter with a matcher: every [`AgentHookEvent`] but `UserPromptSubmit` and
/// `Stop`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum AgentHookFilteredEvent {
    /// Filtered by how the session started, such as `startup` or `resume`.
    SessionStart,
    /// Filtered by why the session ended.
    SessionEnd,
    /// Filtered by the tool's name.
    PreToolUse,
    /// Filtered by the tool's name.
    PostToolUse,
    /// Filtered by the tool's name.
    PermissionRequest,
    /// Filtered by what triggered compaction: `manual` or `auto`.
    PreCompact,
    /// Filtered by what triggered compaction: `manual` or `auto`.
    PostCompact,
    /// Filtered by the agent's type.
    SubagentStart,
    /// Filtered by the agent's type.
    SubagentStop,
    /// Filtered by its source in Claude Code; Codex ignores the matcher.
    Interrupt,
}

impl From<AgentHookFilteredEvent> for AgentHookEvent {
    fn from(event: AgentHookFilteredEvent) -> Self {
        match event {
            AgentHookFilteredEvent::SessionStart => Self::SessionStart,
            AgentHookFilteredEvent::SessionEnd => Self::SessionEnd,
            AgentHookFilteredEvent::PreToolUse => Self::PreToolUse,
            AgentHookFilteredEvent::PostToolUse => Self::PostToolUse,
            AgentHookFilteredEvent::PermissionRequest => Self::PermissionRequest,
            AgentHookFilteredEvent::PreCompact => Self::PreCompact,
            AgentHookFilteredEvent::PostCompact => Self::PostCompact,
            AgentHookFilteredEvent::SubagentStart => Self::SubagentStart,
            AgentHookFilteredEvent::SubagentStop => Self::SubagentStop,
            AgentHookFilteredEvent::Interrupt => Self::Interrupt,
        }
    }
}

spelled! {
    /// A coding agent the plugin adds hooks to.
    AgentHookAgent {
        /// Claude Code.
        Claude => "claude",
        /// Codex.
        Codex => "codex",
    }
}

/// How an entry stands at one agent.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum AgentHookState {
    /// Not there.
    Missing,
    /// As this version writes it.
    Current,
    /// As an earlier install wrote it, and this version writes it otherwise.
    Stale,
    /// Changed by the operator since an install added it.
    Modified,
}

impl AgentHookState {
    /// The state as a row spells it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::Current => "current",
            Self::Stale => "stale",
            Self::Modified => "modified",
        }
    }
}

/// What a run did to one entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum AgentHookChangeKind {
    /// Added to the file.
    Added,
    /// Written in place of the one an earlier install added.
    Replaced,
    /// Already there as this version writes it.
    Unchanged,
    /// Already there, and the operator's own.
    Found,
    /// Left as the operator changed it.
    Kept,
    /// Removed from the file.
    Removed,
    /// No longer in the file.
    Gone,
}

/// One row of `hooks status`: one entry at one agent.
#[derive(Clone, Debug, Serialize)]
#[non_exhaustive]
pub struct AgentHookStatus {
    /// The agent the row reports on.
    pub agent: AgentHookAgent,
    /// The entry's event.
    pub event: AgentHookEvent,
    /// The entry's matcher, absent when it has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matcher: Option<String>,
    /// Each command of the entry, as this version writes it.
    pub commands: Vec<String>,
    /// How the entry stands in the agent's file.
    pub state: AgentHookState,
    /// The agent's file, as configured, before any link is resolved.
    pub file: String,
    /// What the operator can do about the state, and what the agent needs before it runs the hook,
    /// in English. A view prints each through [`localized_text`](loomcli_core::localized_text).
    pub notes: Vec<String>,
    #[serde(skip)]
    pub(super) phrases: TextPhrases,
}

impl PhrasedData for AgentHookStatus {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
}

/// One row of `hooks install` or `hooks uninstall`: what the run did to one entry at one agent.
#[derive(Clone, Debug, Serialize)]
#[non_exhaustive]
pub struct AgentHookChange {
    /// The agent whose file the run read or changed.
    pub agent: AgentHookAgent,
    /// The entry's event.
    pub event: AgentHookEvent,
    /// The entry's matcher, absent when it has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matcher: Option<String>,
    /// This version's commands, or the recorded entry's for `kept`, `removed`, and `gone`.
    pub commands: Vec<String>,
    /// The file the run read or changed for the entry.
    pub file: String,
    /// What the run did to the entry.
    pub change: AgentHookChangeKind,
    /// The line the text view prints, which names the application as the row does not.
    #[serde(skip)]
    pub(super) line: Phrase,
}
