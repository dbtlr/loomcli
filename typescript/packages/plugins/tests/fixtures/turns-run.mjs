import { existsSync, writeFileSync } from 'node:fs';

import { processHandle } from '@loomcli/core';

import { turnsApplication } from './turns-app.ts';

/*
 * One command of the application whose plugins take turns, in a process of its own. With
 * `TURNS_PAUSE`, it stops at its first recorded change, which is its record's pending write: it
 * writes the file `<TURNS_PAUSE>.paused`, then holds the whole process until `<TURNS_PAUSE>.go`
 * exists, as no single process can stop between two of a command's reads and writes.
 */
const { HOME, TURNS_PAUSE: marker, XDG_STATE_HOME } = process.env;
let paused = marker === undefined;

function pause() {
  if (paused) {
    return;
  }
  paused = true;
  writeFileSync(`${marker}.paused`, '');
  const sleeping = new Int32Array(new SharedArrayBuffer(4));
  while (!existsSync(`${marker}.go`)) {
    Atomics.wait(sleeping, 0, 0, 5);
  }
}

process.exitCode = await turnsApplication({ onChange: pause }).run({
  process: processHandle({
    argv: process.argv.slice(2),
    env: { HOME, SHELL: '/bin/bash', XDG_STATE_HOME },
    home: HOME,
    platform: 'linux',
    program: ['/home/me/.local/bin/notes'],
    release: { build: 'distributed' },
  }),
});
