/*
 * The agents the plugin adds hooks to, in the order every child follows: each one's directory, the
 * variable that moves it, and the user-level file in it that holds the hooks.
 */
import { statSync } from 'node:fs';
import { join } from 'node:path';

import type { Host } from '@loomcli/core';

import { absoluteVariable, requiredHome } from '../application-folders.js';
import { reading } from '../installation/reach.js';
import type { AgentHookAgent } from './types.js';

/** The agent names `--agent` accepts, in table order. */
const agentNames = ['claude', 'codex'] as const;

/** One agent: the variable that names its directory, that directory under the home, and its file. */
interface Layout {
  readonly variable: string;
  readonly folder: string;
  readonly file: string;
}

const layouts: Readonly<Record<AgentHookAgent, Layout>> = {
  claude: { variable: 'CLAUDE_CONFIG_DIR', folder: '.claude', file: 'settings.json' },
  codex: { variable: 'CODEX_HOME', folder: '.codex', file: 'hooks.json' },
};

/** One agent as this run finds it: its directory, whether that exists, and its file's path. */
interface Agent {
  readonly name: AgentHookAgent;
  readonly directory: string;
  readonly found: boolean;
  readonly file: string;
}

/** The agents a child may act on: the one `--agent` names, or every agent. */
function selectedAgents(named: AgentHookAgent | undefined): readonly AgentHookAgent[] {
  return named === undefined ? agentNames : [named];
}

/** The directory an agent keeps its settings in, or the refusal of a home the run cannot name. */
function directoryOf(application: string, host: Host, agent: AgentHookAgent): string {
  const { folder, variable } = layouts[agent];
  return absoluteVariable(host, variable) ?? join(requiredHome(application, host), folder);
}

/** The agent in its directory. */
function agentIn(name: AgentHookAgent, directory: string): Agent {
  const stats = reading(directory, () => statSync(directory, { throwIfNoEntry: false }));
  return {
    name,
    directory,
    found: stats?.isDirectory() === true,
    file: join(directory, layouts[name].file),
  };
}

/** The plugin's file in the installation record for an agent, `agent-hooks.<agent>.json`. */
function recordName(agent: AgentHookAgent): string {
  return `agent-hooks.${agent}`;
}

/** The plugin's lock in the installation record, which covers every agent's file. */
const lockName = 'agent-hooks';

export { agentIn, agentNames, directoryOf, lockName, recordName, selectedAgents };
export type { Agent };
