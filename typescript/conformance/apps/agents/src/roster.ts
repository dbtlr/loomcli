import { escapeControlCharacters, EX_DATAERR, FatalError, style } from '@loomcli/core';

/** One agent on the roster. */
export interface Agent {
  readonly name: string;
  readonly role: string;
  readonly tasks: number;
}

/** The fixed roster every Command reads, so each case's output depends on its inputs alone. */
export const roster: readonly Agent[] = [
  { name: 'ada', role: 'reviewer', tasks: 2 },
  { name: 'lin', role: 'builder', tasks: 3 },
  { name: 'kai', role: 'builder', tasks: 0 },
];

/** A name the roster does not hold, a declared failure with its own code and exit code. */
export class UnknownAgentError extends FatalError {
  static override readonly code = 'unknown-agent';
  static override readonly exitCode = EX_DATAERR;

  constructor(name: string) {
    super(
      `No agent is named "${style.escape(escapeControlCharacters(name))}". Run agents list to see the roster.`,
    );
    this.name = 'UnknownAgentError';
  }
}

/** The failures a Command that looks up an agent declares to the manifest. */
export const lookupFailures = [
  { failure: UnknownAgentError, meaning: 'The roster holds no agent by that name.' },
];

/** The agent with this name, or `UnknownAgentError`. */
export function findAgent(name: string): Agent {
  const agent = roster.find((candidate) => candidate.name === name);
  if (agent === undefined) {
    throw new UnknownAgentError(name);
  }
  return agent;
}

/** The agents in one role, or every agent when the role is omitted. */
export function inRole(role: string | undefined): Agent[] {
  return roster.filter((agent) => role === undefined || agent.role === role);
}
