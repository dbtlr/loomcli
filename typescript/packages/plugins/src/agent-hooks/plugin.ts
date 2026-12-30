import { Command, plugin } from '@loomcli/core';
import type { ActionContext, Plugin } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

import { packageName } from '../constants.js';
import { json } from '../json-views.js';
import { ownSpellings } from '../own-option.js';
import { agentNames } from './agents.js';
import { changeText } from './change.js';
import type { ChildRun } from './survey.js';
import type { AgentHook, AgentHookChange, AgentHooksSettings, AgentHookStatus } from './types.js';
import { agentHookStatus } from './views.js';

/** The agent names `--agent` accepts. */
const agentInput = oneOf(agentNames);

/** What every child reads from its action context. */
type ChildContext = Pick<
  ActionContext<unknown>,
  'graph' | 'host' | 'log' | 'out' | 'ownOption' | 'signal'
>;

/** The run a child acts on, read from its action context. */
function childRun(context: ChildContext, hooks: readonly AgentHook[]): ChildRun {
  const { graph, host, log, out, signal } = context;
  return {
    hooks,
    host,
    info: (message) => out.info(message),
    log,
    name: graph.name,
    signal,
    spell: ownSpellings(context),
    success: (message) => out.success(message),
  };
}

/** Adds the application's hooks to each agent. */
function installCommand(hooks: readonly AgentHook[]) {
  return new Command('install', {
    description: "Add this application's hooks to your coding agents.",
  })
    .option('agent', {
      description: 'The agent to add them to: claude or codex. Every agent found when left out.',
      type: 'string',
      validate: agentInput,
    })
    .rows<AgentHookChange>({ views: { text: { row: changeText } } })
    .views({ json: json<readonly AgentHookChange[]>() })
    .action(async (context) => {
      const { installHooks, sayAfterInstall } = await import('./install.js');
      const run = childRun(context, hooks);
      const rows = await installHooks(run, context.options.agent);
      await context.out.results(rows);
      await sayAfterInstall(run, rows);
    });
}

/** Reports each hook's state at each agent, and changes nothing. */
function statusCommand(hooks: readonly AgentHook[]) {
  return new Command('status', {
    description: "Report whether this application's hooks are in your coding agents' settings.",
  })
    .option('agent', {
      description: 'The agent to report on: claude or codex. Every agent found when left out.',
      type: 'string',
      validate: agentInput,
    })
    .rows<AgentHookStatus>({ views: { text: agentHookStatus } })
    .views({ json: json<readonly AgentHookStatus[]>() })
    .action(async (context) => {
      const { hooksStatus } = await import('./status.js');
      const { notices, rows } = await hooksStatus(childRun(context, hooks), context.options.agent);
      await context.out.results(rows);
      for (const notice of notices) {
        await context.out.info(notice);
      }
    });
}

/** Removes each hook an install added. */
function uninstallCommand(hooks: readonly AgentHook[]) {
  return new Command('uninstall', {
    description: "Remove this application's hooks from your coding agents.",
  })
    .option('agent', {
      description:
        'The agent to remove them from: claude or codex. Every agent they were added to when left out.',
      type: 'string',
      validate: agentInput,
    })
    .rows<AgentHookChange>({ views: { text: { row: changeText } } })
    .views({ json: json<readonly AgentHookChange[]>() })
    .action(async (context) => {
      const { sayAfterUninstall, uninstallHooks } = await import('./uninstall.js');
      const run = childRun(context, hooks);
      const rows = await uninstallHooks(run, context.options.agent);
      await context.out.results(rows);
      await sayAfterUninstall(run, rows, context.options.agent);
    });
}

/**
 * A plugin that adds the application's own commands to the hooks Claude Code and Codex run at
 * their events, such as the start of a session. It contributes the `hooks` group: `install` adds
 * one entry for each event and matcher to each agent's user-level file and records it, `status`
 * reports how each entry stands, and `uninstall` removes only the entries the record lists.
 *
 * @example
 * ```ts
 * import { Application, Command } from '@loomcli/core';
 * import { agentHooks } from '@loomcli/plugins/agent-hooks';
 *
 * const guide = new Command('guide').action(({ out }) => out.print('Run notes list first.'));
 *
 * export const app = new Application('notes', {
 *   plugins: [
 *     agentHooks({ hooks: [{ event: 'SessionStart', matcher: 'startup', run: ['guide'] }] }),
 *   ],
 * }).command(guide);
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/agent-hooks.md
 *
 * @public
 */
export function agentHooks({ hooks }: AgentHooksSettings): Plugin<{}, {}, 'agent'> {
  return plugin(`${packageName}/agent-hooks`, {
    commands: [
      new Command('hooks', {
        description: "Manage this application's hooks in your coding agents.",
      })
        .command(installCommand(hooks))
        .command(statusCommand(hooks))
        .command(uninstallCommand(hooks)),
    ],
    views: [agentHookStatus],
  });
}

export type {
  AgentHook,
  AgentHookAgent,
  AgentHookChange,
  AgentHookEvent,
  AgentHooksSettings,
  AgentHookState,
  AgentHookStatus,
} from './types.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
