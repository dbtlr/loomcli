/** Every event both agents run a hook at. */
const agentHookEvents: readonly AgentHookEvent[] = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PermissionRequest',
  'PreCompact',
  'PostCompact',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'Interrupt',
];

/** Whether a name is one of the events both agents run a hook at. */
function isAgentHookEvent(name: unknown): name is AgentHookEvent {
  return agentHookEvents.some((event) => event === name);
}

/**
 * An event both Claude Code and Codex run a hook at, spelled as the agents spell it.
 *
 * @public
 */
type AgentHookEvent =
  | 'SessionStart'
  | 'SessionEnd'
  | 'UserPromptSubmit'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PermissionRequest'
  | 'PreCompact'
  | 'PostCompact'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'Stop'
  | 'Interrupt';

/** What every agent hook declares, whatever its event. */
interface AgentHookFacts {
  /** The argument words the agent runs the application with, such as `['guide', '--hook']`. */
  readonly run: readonly string[];
  /** How long the agent lets the command run, in seconds; the agent's own default when left out. */
  readonly timeoutSeconds?: number | undefined;
  /** What the agent shows while the command runs. */
  readonly statusMessage?: string | undefined;
}

/** A hook at an event the agents filter with a matcher. */
interface MatchedAgentHook extends AgentHookFacts {
  /** The event the agent runs the hook at. */
  readonly event: Exclude<AgentHookEvent, 'Stop' | 'UserPromptSubmit'>;
  /** What the agent filters the event by, in the agent's own values; every occurrence when left out. */
  readonly matcher?: string | undefined;
}

/** A hook at an event neither agent filters. */
interface UnmatchedAgentHook extends AgentHookFacts {
  /** The event the agent runs the hook at. */
  readonly event: 'Stop' | 'UserPromptSubmit';
  /** Never given: neither agent filters this event. */
  readonly matcher?: undefined;
}

/**
 * One command a coding agent runs at one of its own events: the event, the application's argument
 * words, and optionally a matcher, a time limit, and a status message.
 *
 * @public
 */
type AgentHook = MatchedAgentHook | UnmatchedAgentHook;

/**
 * What the application tells the agent hooks plugin.
 *
 * @public
 */
interface AgentHooksSettings {
  /** The hooks `hooks install` adds to each agent, in the order it writes them. */
  readonly hooks: readonly AgentHook[];
}

/**
 * A coding agent the plugin adds hooks to: Claude Code or Codex.
 *
 * @public
 */
type AgentHookAgent = 'claude' | 'codex';

/**
 * How an entry stands at one agent: not there, as this version writes it, as an earlier install
 * wrote it, or changed by the operator.
 *
 * @public
 */
type AgentHookState = 'missing' | 'current' | 'stale' | 'modified';

/**
 * One row of `hooks status`: one entry at one agent.
 *
 * @public
 * @sealed
 */
interface AgentHookStatus {
  /** The agent the row reports on. */
  readonly agent: AgentHookAgent;
  /** The entry's event. */
  readonly event: AgentHookEvent;
  /** The entry's matcher, absent when it has none. */
  readonly matcher?: string;
  /** Each command of the entry, as this version writes it. */
  readonly commands: readonly string[];
  /** How the entry stands in the agent's file. */
  readonly state: AgentHookState;
  /** The agent's file, as configured, before any link is resolved. */
  readonly file: string;
  /** What the operator can do about the state, and what the agent needs before it runs the hook. */
  readonly notes: readonly string[];
}

/**
 * One row of `hooks install` or `hooks uninstall`: what the run did to one entry at one agent.
 *
 * @public
 * @sealed
 */
interface AgentHookChange {
  /** The agent whose file the run read or changed. */
  readonly agent: AgentHookAgent;
  /** The entry's event. */
  readonly event: AgentHookEvent;
  /** The entry's matcher, absent when it has none. */
  readonly matcher?: string;
  /** This version's commands, or the recorded entry's for `kept`, `removed`, and `gone`. */
  readonly commands: readonly string[];
  /** The file the run read or changed for the entry. */
  readonly file: string;
  /** What the run did to the entry. */
  readonly change: 'added' | 'replaced' | 'unchanged' | 'found' | 'kept' | 'removed' | 'gone';
}

export { isAgentHookEvent };
export type {
  AgentHook,
  AgentHookAgent,
  AgentHookChange,
  AgentHookEvent,
  AgentHookFacts,
  AgentHooksSettings,
  AgentHookState,
  AgentHookStatus,
  MatchedAgentHook,
  UnmatchedAgentHook,
};
