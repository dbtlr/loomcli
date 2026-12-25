import { Application, Command, processHandle } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { dotenv } from '@loomcli/plugins/dotenv';
import { mcp } from '@loomcli/plugins/mcp';
import { service } from '@loomcli/plugins/service';
import { mockProcess } from '@loomcli/testing';

/**
 * One run on a mock process that takes only these facts from this process: its program's path, the
 * variables `COPIED` names, and what the runtime could not decode of them. Every file goes under
 * `ROOT`, and the agents and managers are scripts of the mock, so no real one starts. The service
 * copies `WORKSPACE`, and `PATH` with `PREFIX` before it.
 */
const { COPIED = '', PREFIX = '', ROOT } = process.env;
const calls = [];
const answer = (name) => (call) => {
  calls.push(`${name} ${call.args.join(' ')}`);
  if (call.args.includes('show')) {
    return { stdout: 'ActiveState=active\nMainPID=4120\n' };
  }
  // `codex mcp get` exits 1 for a name it does not hold.
  return { code: call.args.includes('get') ? 1 : 0 };
};
const mock = mockProcess({
  argv: process.argv.slice(2),
  cwd: ROOT,
  env: Object.fromEntries(
    COPIED.split(' ')
      .filter((name) => name !== '')
      .map((name) => [name, process.env[name]]),
  ),
  home: ROOT,
  program: [process.execPath],
  programs: Object.fromEntries(
    ['claude', 'codex', 'loginctl', 'systemctl'].map((name) => [name, answer(name)]),
  ),
  release: { build: 'distributed' },
  undecoded: processHandle().undecoded,
});

await new Application('notes', {
  plugins: [
    agentHooks({ hooks: [{ event: 'Stop', run: ['save'] }] }),
    dotenv({ except: ['UNLISTED'] }),
    mcp(),
    service({
      environment: ({ env }) => ({
        PATH: `${PREFIX}${env.PATH ?? ''}`,
        ...(env.WORKSPACE === undefined ? {} : { WORKSPACE: env.WORKSPACE }),
      }),
      label: 'com.acme.notes',
      run: ['serve'],
    }),
  ],
})
  .command(new Command('serve').action(() => {}))
  .command(
    new Command('show').action(async ({ host, out }) => {
      await out.print(JSON.stringify(host.env.CONFIG ?? null));
    }),
  )
  .run({ process: mock });

process.stdout.write(
  JSON.stringify({
    calls,
    status: mock.exitCode,
    stderr: mock.stderr.text,
    stdout: mock.stdout.text,
  }),
);
