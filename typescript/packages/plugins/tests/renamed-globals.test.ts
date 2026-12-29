/*
 * Acceptance plan for first-party plugins whose options an application renamed
 * (docs/core/plugin-contract.md#a-plugins-own-names and docs/core/providers.md#a-plugins-provider).
 *
 * - The configuration plugin. Its provider reads the renamed options beside the application's own
 *   `--config`, and each failure names the option as the application does, from argv and by name.
 * - The update notices. The refresh child starts with the option's new spelling and accepts it.
 * - Every factory. Each option a factory's type names is one its plugin contributes.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
