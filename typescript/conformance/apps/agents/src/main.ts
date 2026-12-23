import { Application, Command, escapeControlCharacters, optionSet } from '@loomcli/core';
import { color } from '@loomcli/plugins/color';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { helpCommand } from '@loomcli/plugins/help/extension';
import { manifest } from '@loomcli/plugins/manifest';
import { manifestCommand } from '@loomcli/plugins/manifest/extension';
import { mcp } from '@loomcli/plugins/mcp';
import { mcpCommand, mcpInput } from '@loomcli/plugins/mcp/extension';
import { verbose } from '@loomcli/plugins/verbose';
import { integer, text } from '@loomcli/validators';

import Package from '../package.json' with { type: 'json' };
import type { Agent } from './roster.js';
import { findAgent, inRole, lookupFailures, roster } from './roster.js';

const readOnly = { openWorld: false, readOnly: true };

const agentRow = { row: (agent: Agent) => `${agent.name}  ${agent.role}\n` };

// A value result whose tool renders the formatter's `json` view, so a call carries the object as
// Structured content.
const show = new Command('show', {
  description: 'Show one agent.',
  extensions: [
    manifestCommand({ details: 'Names are lowercase.', failures: lookupFailures }),
    helpCommand({
      details: 'Prints the agent, its role, and its open tasks.',
      examples: [{ command: 'show ada' }],
    }),
    mcpCommand({ annotations: readOnly, view: 'json' }),
  ],
})
  .argument('name', { description: 'The agent to show.', required: true })
  .result<Agent>({
    views: {
      text: { render: (agent) => `${agent.name}  ${agent.role}  ${agent.tasks} tasks\n` },
    },
  })
  .action(async ({ args, log, out }) => {
    log.debug('Looking up {name}.', { name: args.name });
    await out.results(findAgent(args.name));
  });

// A rows result whose tool renders `json`, so a call's structured content is an array. A pipe
// Reads `jsonl`, and `ls` routes here while no projection advertises it.
const list = new Command('list', {
  description: 'List the agents, or those in one role.',
  extensions: [mcpCommand({ annotations: readOnly, view: 'json' })],
})
  .alias('ls')
  .argument('role', { description: 'The role to keep. Omit it for every agent.' })
  .rows<Agent>({ views: { text: agentRow } })
  .views({}, { piped: 'jsonl' })
  .action(({ args, out }) => out.results(inRole(args.role)));

// The former spelling of `list`, which opts in to no tool.
const rosterCommand = new Command('roster', {
  deprecated: 'Use list instead.',
  description: 'List the agents.',
})
  .rows<Agent>({ views: { text: agentRow } })
  .action(({ out }) => out.results(roster));

const priority = optionSet({
  priority: {
    default: '2',
    description: 'Set the priority, from 0 to 8.',
    type: 'string',
    validate: integer({ max: 8, min: 0 }),
  },
  urgent: { description: 'Mark the tasks urgent.', type: 'boolean' },
}).exclusive('urgent', 'priority');

const assign = new Command('assign', {
  description: 'Assign tasks to an agent.',
  extensions: [
    manifestCommand({ failures: lookupFailures }),
    mcpCommand({ annotations: { destructive: false, openWorld: false } }),
  ],
})
  .option('agent', {
    description: 'The agent who takes the tasks.',
    required: true,
    type: 'string',
  })
  .option('task', {
    description: 'A task to assign. Repeat it for several.',
    multiple: true,
    required: true,
    type: 'string',
    // A task names work, so the empty string never names one.
    validate: text(),
  })
  .options(priority)
  .option('level', {
    // Described for `--no-level`, so the tool's listing says to send false for it.
    description: 'Leave the level out of the answer.',
    polarity: 'negative',
    type: 'boolean',
  })
  .option('notify', {
    description: 'Announce the assignment on stderr.',
    // An announcement is for a person at the command line, so no tool call can ask for one.
    extensions: [mcpInput({ exclude: true })],
    type: 'boolean',
  })
  .action(async ({ options, out, style }) => {
    const agent = findAgent(options.agent);
    const tasks = style.escape(escapeControlCharacters(options.task.join(', ')));
    const level = options.urgent ? ' as urgent' : ` at priority ${options.priority}`;
    await out.print(`Assigned ${tasks} to ${agent.name}${options.level ? level : ''}.`);
    if (options.notify) {
      await out.info(`Told ${agent.name} about the tasks.`);
    }
  });

// A content option an agent names by path, and that a tool call cannot read from stdin.
const brief = new Command('brief', {
  description: 'Print a brief for the team.',
  extensions: [mcpCommand({ annotations: readOnly })],
})
  .option('file', {
    description: 'The brief to print. Omit it to read piped text.',
    required: true,
    short: 'f',
    stdin: true,
    type: 'content',
  })
  .action(async ({ options, out, style }) => {
    const contents = await options.file.text();
    await out.print(style.escape(contents.replace(/\n$/u, '')));
  });

// `team role count` sits three levels below the root, so its tool name joins the path.
const count = new Command('count', {
  description: 'Count the agents in one role, or every agent.',
  extensions: [mcpCommand({ annotations: readOnly })],
})
  .argument('role', { description: 'The role to count. Omit it for every agent.' })
  .action(({ args, out }) => out.print(String(inRole(args.role).length)));

const team = new Command('team', { description: 'Report on the team.' }).command(
  new Command('role', { description: 'Report on roles.' }).command(count),
);

// A hidden Command routes and prints its own manifest, and opts in to no tool.
const dump = new Command('dump', {
  description: 'Print the roster as one JSON line.',
  hidden: true,
}).action(({ out }) => out.print(JSON.stringify(roster)));

await new Application('agents', {
  description: 'Assign work to a small roster of agents.',
  extensions: [
    manifestCommand({ examples: [{ command: 'show ada' }, { command: 'list builder' }] }),
    mcpCommand({ annotations: readOnly }),
  ],
  plugins: [help(), format(), manifest({ short: 'M' }), color(), verbose(), mcp()],
  version: Package.version,
})
  .command(show)
  .command(list)
  .command(rosterCommand)
  .command(assign)
  .command(brief)
  .command(team)
  .command(dump)
  .action(async ({ out }) => {
    await out.print(roster.map((agent) => agent.name).join('\n'));
    await out.info(`${roster.length} agents.`);
  })
  .run();
