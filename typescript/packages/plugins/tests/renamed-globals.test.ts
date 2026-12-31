/*
 * Acceptance plan for first-party plugins whose options an application renamed
 * (docs/core/plugin-contract.md#a-plugins-own-names and docs/core/providers.md#a-plugins-provider).
 *
 * - The configuration plugin. Its provider reads the renamed options beside the application's own
 *   `--config`, and each failure names the option as the application does, from argv and by name.
 * - The update notices. The refresh child starts with the option's new spelling and accepts it.
 * - The other Commands. Each failure, note, and step of skills, MCP, the agent hooks, the service,
 *   and self-update names an option, or runs a Command, by the application's spellings.
 * - Every factory. Each option a factory's type names is one its plugin contributes.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Application, Command, InputError } from '@loomcli/core';
import type { Plugin } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { configuration } from '@loomcli/plugins/config';
import { help } from '@loomcli/plugins/help';
import { manpage } from '@loomcli/plugins/manpage';
import { mcp } from '@loomcli/plugins/mcp';
import { selfUpdate } from '@loomcli/plugins/self-update';
import { service } from '@loomcli/plugins/service';
import { skills } from '@loomcli/plugins/skills';
import { mockProcess } from '@loomcli/testing';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { z } from 'zod';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

function folder(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'loom-renamed-'));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), text);
  }
  return root;
}

describe('the configuration plugin', () => {
  const config = configuration({
    directory: { name: 'project' },
    file: '.kit.json',
    schema: z.object({ size: z.number().optional() }),
    strict: true,
  });
  const renamed = config.plugin.withOptions({
    config: { name: 'settings' },
    'no-config': { name: 'bare' },
    project: { name: 'root' },
  });
  const kit = () =>
    new Application('kit', { plugins: [renamed] })
      .globalOption('config', { type: 'string' })
      .command(
        new Command('show', { uses: [config.values] }).action(({ options, out, provided }) =>
          out.print(JSON.stringify({ options, provided: provided.config })),
        ),
      );
  const run = async (argv: string[], files: Record<string, string>) => {
    const root = folder(files);
    const mock = mockProcess({ argv, cwd: root, env: { HOME: root } });
    const status = await kit().run({ process: mock });
    return { status, stderr: mock.stderr.text, stdout: mock.stdout.text };
  };

  it("its provider reads the file the renamed option names, beside the application's --config", async () => {
    const outcome = await run(['show', '--config', 'release', '--settings', 'other.json'], {
      '.kit.json': '{"size":1}',
      'other.json': '{"size":2}',
    });
    expect(outcome.status).toBe(0);
    expect(JSON.parse(outcome.stdout)).toEqual({
      options: { bare: false, config: 'release', settings: 'other.json' },
      provided: { size: 2 },
    });
    const skipped = await run(['show', '--bare'], { '.kit.json': '{"size":1}' });
    expect(JSON.parse(skipped.stdout).provided).toEqual({});
  });

  it('its directory option keeps its meaning under a new name', async () => {
    const root = folder();
    mkdirSync(join(root, 'inner'));
    writeFileSync(join(root, 'inner', '.kit.json'), '{"size":3}');
    const mock = mockProcess({
      argv: ['show', '--root', 'inner'],
      cwd: root,
      env: { HOME: root },
    });
    await kit().run({ process: mock });
    expect(JSON.parse(mock.stdout.text).provided).toEqual({ size: 3 });
  });

  it('each failure names the option as the application spells it', async () => {
    const missing = await run(['show', '--settings', 'nope.json'], {});
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('--settings');
    expect(missing.stderr).not.toContain('--config');
    const both = await run(['show', '--settings', 'a.json', '--bare'], {});
    expect(both).toMatchObject({
      status: 2,
      stderr:
        'kit: Options "--settings" and "--bare" cannot be used together. Supply only one of them.\n',
    });
  });

  it('a failure by name holds the public names', async () => {
    const root = folder({ '.kit.json': '{"size":"big"}' });
    const outer = new Application('kit', { plugins: [renamed] })
      .command(new Command('show', { uses: [config.values] }).action(() => undefined))
      .command(
        new Command('ask').action(async ({ invoke, out }) => {
          const path: readonly string[] = ['show'];
          const both = await invoke(path, { options: { bare: true, settings: 'a.json' } });
          const strict = await invoke(path, {});
          for (const outcome of [both, strict]) {
            const failure = outcome.status === 'failed' ? outcome.failure : undefined;
            await out.print(JSON.stringify(failure instanceof InputError && failure.problems));
          }
        }),
      );
    const mock = mockProcess({ argv: ['ask'], cwd: root, env: { HOME: root } });
    await outer.run({ process: mock });
    const [both, strict] = mock.stdout.text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(both).toEqual([
      {
        inputs: [
          { global: true, kind: 'option', name: 'settings' },
          { global: true, kind: 'option', name: 'bare' },
        ],
        reason: 'exclusive',
        spellings: ['settings', 'bare'],
        supplied: ['settings', 'bare'],
      },
    ]);
    expect(strict).toMatchObject([
      { input: { global: true, kind: 'option', name: 'settings' }, spelling: 'settings' },
    ]);
  });
});

const skill = '---\nname: pack\ndescription: Pack a kit.\n---\n\nRun kit pack.\n';
const packSkill = { files: () => [{ content: skill, path: 'SKILL.md' }], name: 'pack' };

/** Runs `kit` with one plugin on a sealed home, and answers its status and both streams. */
async function runKit(
  plugin: Plugin,
  argv: string[],
  fields: Parameters<typeof mockProcess>[0] = {},
) {
  const root = folder();
  // Keep the project install's repository search inside this mock home.
  mkdirSync(join(root, '.git'));
  mkdirSync(join(root, '.claude'));
  const mock = mockProcess({ argv, cwd: root, env: {}, home: root, ...fields });
  await new Application('kit', { plugins: [plugin] })
    .command(new Command('pack').action(() => undefined))
    .run({ process: mock });
  return { root, status: mock.exitCode, text: `${mock.stdout.text}${mock.stderr.text}` };
}

const packing = () =>
  skills({ skills: [packSkill] }).withOptions({
    agent: { name: 'x-agent' },
    directory: { name: 'x-directory' },
    force: { name: 'x-force' },
    project: { name: 'x-project' },
  });

describe('the other plugin Commands', () => {
  it('skills names its options and runs its steps by the installed spellings', async () => {
    const alone = await runKit(packing(), ['skills', 'install', '--x-directory', 'here']);
    expect(alone.text).toContain(
      'Option "--x-directory" needs --x-project. Add --x-project, or leave out --x-directory.',
    );
    const global = await runKit(packing(), ['skills', 'install', '--x-project']);
    expect(global.text).toContain('kit skills install --x-project would write to');
    expect(global.text).toContain('name one with --x-directory, or leave out --x-project.');
    const status = await runKit(packing(), ['skills', 'status', '--x-agent', 'claude']);
    expect(status.text).toContain('Run kit skills install pack --x-agent claude to install it.');
  });

  it('skills names its option in the step for a folder both agents use, and the step runs', async () => {
    const home = folder();
    mkdirSync(join(home, '.claude'));
    mkdirSync(join(home, '.agents', 'skills'), { recursive: true });
    symlinkSync(join(home, '.agents', 'skills'), join(home, '.claude', 'skills'));
    const run = async (words: string) => {
      const mock = mockProcess({ argv: words.split(' '), cwd: home, env: {}, home });
      const status = await new Application('kit', { plugins: [packing()] })
        .command(new Command('pack').action(() => undefined))
        .run({ process: mock });
      return { status, text: `${mock.stdout.text}${mock.stderr.text}` };
    };
    await run('skills install pack --x-agent claude');
    await run('skills install pack --x-agent agents --x-force');
    const kept = await run('skills uninstall --x-agent claude');
    expect(kept.text).toContain('Run kit skills uninstall pack --x-agent agents to remove it.');
    await expect(run('skills uninstall pack --x-agent agents')).resolves.toMatchObject({
      status: 0,
    });
    expect(existsSync(join(home, '.agents', 'skills', 'pack'))).toBe(false);
  });

  it('mcp names its options and runs its steps by the installed spellings', async () => {
    const edited = mcp().withOptions({ agent: { name: 'x-agent' }, force: { name: 'x-force' } });
    const programs = {
      claude: () => {
        throw new Error('claude cannot start');
      },
      codex: () => ({}),
    };
    const missing = await runKit(edited, ['mcp', 'install', '--x-agent', 'claude'], {
      platform: 'linux',
      program: ['/bin/kit'],
      programs,
    });
    expect(missing.text).toContain('Install claude, or leave out --x-agent.');
    const held = await runKit(edited, ['mcp', 'install', '--x-agent', 'codex'], {
      platform: 'linux',
      program: ['/bin/kit'],
      programs,
    });
    expect(held.text).toContain('or run kit mcp install --x-force to replace it.');
  });

  it('agent hooks runs its steps by the installed spellings', async () => {
    const edited = agentHooks({ hooks: [{ event: 'Stop', run: ['pack'] }] }).withOptions({
      agent: { name: 'x-agent' },
    });
    const status = await runKit(edited, ['hooks', 'status'], { platform: 'linux' });
    expect(status.text).toContain('Run kit hooks install --x-agent claude to add it.');
    const missing = await runKit(edited, ['hooks', 'install', '--x-agent', 'codex'], {
      platform: 'linux',
    });
    expect(missing.text).toContain('Install codex and start it once, or leave out --x-agent.');
  });

  it('service runs its steps and names its account option by the installed spellings', async () => {
    const edited = service({
      label: 'com.acme.renamed-kit',
      run: ['pack'],
      system: () => ({}),
    }).withOptions({ account: { name: 'x-account' }, system: { name: 'x-system' } });
    const fields = {
      platform: 'linux',
      programs: { getent: () => ({ code: 2 }), systemctl: () => ({}) },
      release: { build: 'distributed' as const },
      uid: 0,
    };
    const absent = await runKit(edited, ['service', 'start', '--x-system'], fields);
    expect(absent.text).toContain('sudo kit service install --x-system --x-account <account>');
    const unknown = await runKit(
      edited,
      ['service', 'install', '--x-system', '--x-account', 'svc'],
      fields,
    );
    expect(unknown.text).toContain('name another one with --x-account.');
  });

  it('self-update names its options by the installed spellings', async () => {
    const edited = selfUpdate().withOptions({
      channel: { name: 'x-channel' },
      'refresh-notice': { name: 'x-refresh' },
    });
    const channel = await runKit(edited, ['self-update', '1.0.0', '--x-channel', 'next']);
    expect(channel.text).toContain(
      'Option "--x-channel" cannot be given with a version. Leave out --x-channel, or the version.',
    );
    const refresh = await runKit(edited, ['self-update', '1.0.0', '--x-refresh']);
    expect(refresh.text).toContain('Option "--x-refresh" cannot be given with other inputs.');
  });
});

/** An application of one plugin whose every named option takes another name. */
const faults = (installed: Plugin) =>
  new Application('kit', { plugins: [installed] })
    .command(new Command('pack').action(() => undefined))
    .check()
    .map((fault) => fault.message);

describe('every option a factory names is one its plugin contributes', () => {
  it.each<[string, () => Plugin]>([
    ['help', () => help().withOptions({ help: { name: 'usage' } })],
    ['manpage', () => manpage().withOptions({ out: { name: 'x-out' } })],
    [
      'mcp',
      () =>
        mcp().withOptions({
          agent: { name: 'x-agent' },
          force: { name: 'x-force' },
          http: { name: 'x-http' },
        }),
    ],
    [
      'self-update',
      () =>
        selfUpdate().withOptions({
          channel: { name: 'x-channel' },
          check: { name: 'x-check' },
          'refresh-notice': { name: 'x-refresh' },
        }),
    ],
    [
      'agent-hooks',
      () =>
        agentHooks({ hooks: [{ event: 'Stop', run: ['pack'] }] }).withOptions({
          agent: { name: 'x-agent' },
        }),
    ],
    [
      'skills',
      () =>
        skills({
          skills: [{ files: () => [{ content: skill, path: 'SKILL.md' }], name: 'pack' }],
        }).withOptions({
          agent: { name: 'x-agent' },
          directory: { name: 'x-directory' },
          force: { name: 'x-force' },
          project: { name: 'x-project' },
        }),
    ],
    [
      'service',
      () =>
        service({ label: 'com.acme.kit', run: ['pack'], system: () => ({}) }).withOptions({
          account: { name: 'x-account' },
          check: { name: 'x-check' },
          system: { name: 'x-system' },
        }),
    ],
  ])('%s', (_name, build) => {
    expect(faults(build())).toEqual([]);
  });
});

describe('recovery steps with CLI input turned off', () => {
  it('does not suggest a targeted install when agent selection is unavailable', async () => {
    const hooks = agentHooks({ hooks: [{ event: 'Stop', run: ['pack'] }] }).withOptions({
      agent: { cli: false },
    });
    const status = await runKit(hooks, ['hooks', 'status']);
    expect(status.status).toBe(0);
    expect(status.text).toContain('missing');
    expect(status.text).not.toContain('Run kit hooks install');
    const packed = packing().withOptions({ agent: { cli: false } });
    const listing = await runKit(packed, ['skills', 'status']);
    expect(listing.status).toBe(0);
    expect(listing.text).toContain('missing');
    expect(listing.text).not.toContain('Run kit skills install');
  });

  it('offers only the remaining remedy when skills cannot be installed into a project', async () => {
    const packed = packing().withOptions({ project: { cli: false } });
    const result = await runKit(packed, ['skills', 'install', '--x-directory', 'here']);
    expect(result.status).toBe(2);
    expect(result.text).toContain(
      'Option "--x-directory" needs a project install. Leave out --x-directory.',
    );
  });

  it('keeps the agent removal step but omits the disabled force option', async () => {
    const edited = mcp().withOptions({ force: { cli: false } });
    const held = await runKit(edited, ['mcp', 'install', '--agent', 'codex'], {
      program: ['/bin/kit'],
      programs: { codex: () => ({}) },
    });
    expect(held.text).toContain('Remove it with codex mcp remove kit.');
    expect(held.text).not.toContain('or run kit mcp install');
  });
});
