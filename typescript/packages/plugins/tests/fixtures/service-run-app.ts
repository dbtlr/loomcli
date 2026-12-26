import { writeFileSync } from 'node:fs';

import {
  Application,
  Command,
  escapeControlCharacters,
  localizedText,
  override,
  phrasebook,
} from '@loomcli/core';
import type { ProcessTerminal, ReleaseFacts } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { localization } from '@loomcli/plugins/localization';
import { logging } from '@loomcli/plugins/logging';
import { service } from '@loomcli/plugins/service';
import type { InstalledContext, StatusContext } from '@loomcli/plugins/service';
import { serviceInstall, serviceStatus } from '@loomcli/plugins/service/views';
import type { MockFields } from '@loomcli/testing';

import { runOnMock } from './in-process.ts';

interface Scenario {
  environment?: Readonly<Record<string, string>> | undefined;
  output?: string | undefined;
  stopTimeout?: number | undefined;
  allowRootInstall?: true | undefined;
  logging?: 'files' | 'console' | undefined;
  logFiles?: readonly string[] | undefined;
  cwd: string;
  env: Record<string, string | undefined>;
  platform: string;
  program: readonly string[];
  release: ReleaseFacts;
  uid: number;
  label?: string | undefined;
  description?: string | null | undefined;
  run?: readonly string[] | undefined;
  /**
   * The `installed` callback: one that adds members of each kind and records what it received,
   * one that also returns a reserved key, or one that throws.
   */
  installed?: 'extras' | 'reserved' | 'throw' | undefined;
  /** The `status` callback, with the same behaviors. */
  status?: 'extras' | 'reserved' | 'throw' | undefined;
  /** Replaces the install view with the application's own text. */
  overrideInstall?: boolean | undefined;
  /** Replaces the status view with the application's own text. */
  overrideStatus?: boolean | undefined;
  /** Replaces both views with text that prints the author's member and each note. */
  overrideNotes?: boolean | undefined;
  callbackLog?: string | undefined;
  abortMarker?: string | undefined;
  terminal?: ProcessTerminal | undefined;
  programs?: MockFields['programs'];
  /** How the mock ends each wait: at once when omitted. */
  waits?: MockFields['waits'];
  /** Receives the milliseconds of each wait the run made, once it ends. */
  waited?: number[] | undefined;
  /** Installs a German phrasebook for the status view's labels and the linger note. */
  german?: boolean | undefined;
}

/** The localization plugin with a German phrasebook for the status labels and the linger note. */
function german() {
  return localization({
    locales: {
      de: [
        phrasebook('@loomcli/plugins', {
          service: {
            lingerNote: (label: string) =>
              `Lingering ist aus, also hält ${escapeControlCharacters(label)} beim Abmelden an.`,
            noteLabel: 'Hinweis',
            unitLabel: 'Einheit',
          },
        }),
      ],
    },
  });
}

function serviceApplication(scenario: Scenario) {
  /** Records what a callback received, then gives the members its behavior names, or throws. */
  async function membersOf(
    behavior: 'extras' | 'reserved' | 'throw',
    { host, invoke, log, result, signal }: InstalledContext | StatusContext,
  ) {
    if (scenario.callbackLog !== undefined) {
      writeFileSync(
        scenario.callbackLog,
        JSON.stringify({
          aborted: signal.aborted,
          log: typeof log.info,
          platform: host.platform,
          result,
        }),
      );
    }
    if (behavior === 'throw') {
      throw new Error('The callback failed.');
    }
    const outcome = await invoke(['health'], {});
    const health = outcome.status === 'completed' ? outcome.output.trim() : 'unknown';
    const extras = {
      health,
      listen: '127.0.0.1:8080',
      nothing: null,
      port: 8080,
      routes: ['/', '/notes'],
      secure: false,
      tls: { enabled: false },
    };
    // A JavaScript author can return a reserved key the types reject, and Loom's value wins.
    return behavior === 'reserved'
      ? { ...extras, ...JSON.parse('{"label":"com.evil.notes","pid":1}') }
      : extras;
  }

  const { installed, status } = scenario;

  return new Application('notes', {
    ...(scenario.description === null
      ? {}
      : { description: scenario.description ?? 'Keep notes in sync.' }),
    plugins: [
      format(),
      ...(scenario.german === true ? [german()] : []),
      ...(scenario.logging === undefined
        ? []
        : [
            logging({
              destinations:
                scenario.logging === 'console'
                  ? [{ to: 'console' }]
                  : (scenario.logFiles ?? []).map((file) => ({ file, level: 'error', to: 'file' })),
            }),
          ]),
      service({
        label: scenario.label ?? 'com.acme.notes',
        run: scenario.run ?? ['serve'],
        ...(scenario.environment === undefined
          ? {}
          : { environment: ({ env }) => ({ ...scenario.environment, PATH: env.PATH ?? '' }) }),
        ...(scenario.output === undefined ? {} : { output: scenario.output }),
        ...(scenario.stopTimeout === undefined ? {} : { stopTimeout: scenario.stopTimeout }),
        ...(scenario.allowRootInstall === undefined ? {} : { allowRootInstall: true }),
        ...(installed === undefined
          ? {}
          : { installed: async (context) => await membersOf(installed, context) }),
        ...(status === undefined
          ? {}
          : { status: async (context) => await membersOf(status, context) }),
      }),
    ],
    views: [
      ...(scenario.overrideNotes === true
        ? [
            override(serviceInstall, {
              render: (install, context) =>
                [String(install.listen), ...localizedText(install, 'notes', context), ''].join(
                  '\n',
                ),
            }),
            override(serviceStatus, {
              render: (result, context) =>
                [String(result.listen), ...localizedText(result, 'notes', context), ''].join('\n'),
            }),
          ]
        : []),
      ...(scenario.overrideInstall === true
        ? [
            override(serviceInstall, {
              render: ({ label, listen, start }) =>
                `${label} is ${start === 'now' ? 'up' : 'waiting for a login'} on ${String(listen)}.\n`,
            }),
          ]
        : []),
      ...(scenario.overrideStatus === true
        ? [
            override(serviceStatus, {
              render: ({ label, listen, state }) => `${label} is ${state} on ${String(listen)}.\n`,
            }),
          ]
        : []),
    ],
  })
    .command(
      new Command('serve', { description: 'Serve the notes.' })
        .option('port', { description: 'The port to serve on.', type: 'string' })
        .action(({ out }) => out.print('serving')),
    )
    .command(
      new Command('health', { description: 'Report the health.' }).action(({ out }) =>
        out.print('ok, v1.5.0'),
      ),
    )
    .command(
      new Command('cache', { description: 'Manage the cache.' }).command(
        new Command('clear', { description: 'Clear the cache.' }).action(({ out }) =>
          out.print('cleared'),
        ),
      ),
    );
}

async function run(args: string[], scenario: Scenario, signal: AbortSignal) {
  const streams: ('stdout' | 'stderr')[] = [];
  if (scenario.terminal?.stdout.isTTY) {
    streams.push('stdout');
  }
  if (scenario.terminal?.stderr.isTTY) {
    streams.push('stderr');
  }
  return await runOnMock(
    serviceApplication(scenario),
    {
      argv: args,
      cwd: scenario.cwd,
      env: scenario.env,
      home: scenario.env.HOME ?? '',
      platform: scenario.platform,
      program: scenario.program,
      release: scenario.release,
      uid: scenario.uid,
      ...(scenario.programs === undefined ? {} : { programs: scenario.programs }),
      ...(scenario.waits === undefined ? {} : { waits: scenario.waits }),
      ...(scenario.terminal === undefined
        ? {}
        : {
            terminal: {
              columns: scenario.terminal.stdout.columns ?? scenario.terminal.stderr.columns ?? 80,
              rows: 24,
              streams,
              ...(scenario.terminal.background === undefined
                ? {}
                : { background: scenario.terminal.background }),
            },
          }),
    },
    { afterRun: (mock) => scenario.waited?.push(...mock.waited), signal },
  );
}

export { run, serviceApplication };
export type { Scenario };
