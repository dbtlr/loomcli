// Acceptance plan: see packages/plugins/tests/service.test.ts.

import { FatalError, nowrap, style } from '@loomcli/core';
import type { Phrase } from '@loomcli/core';
import { viewContext } from '@loomcli/testing';
import { expect, test } from 'vite-plus/test';

import { holdsControlCharacter } from '../src/control-character.js';
import { modeFailure } from '../src/service/children.js';
import { readPrinted } from '../src/service/launchd.js';
import { servicePhrase } from '../src/service/phrases.js';
import { isLabel } from '../src/service/settings.js';
import { stateOf, statusOf, statusText } from '../src/service/status.js';
import { readShown } from '../src/service/systemd.js';
import { launchdPlist, systemdUnit } from '../src/service/unit.js';

const values = {
  description: 'Notes 100% & <sync>',
  environment: [],
  home: '/home/me 50%',
  label: 'com.acme.notes',
  output: undefined,
  stopTimeout: undefined,
  words: ['/bin/notes', String.raw`a\b`, 'say "hi"', '$HOME', '%h', "it's <b>&"],
};

/** The status text view, called with a context that states the run's language through `localize`. */
const statusView = { render: statusText };

/** A view context that says each phrase through `localize` and styles through core's chain. */
const sayingWith = (localize: (phrase: Phrase) => string) =>
  viewContext(statusView, { localize, style });

/** A run with no phrasebook says each phrase's English text. */
const english = sayingWith((phrase) => phrase.text);

/** A run whose phrasebook marks each phrase it says, to show which text went through `localize`. */
const bracketed = sayingWith((phrase) => `[${phrase.text}]`);

/** The English note of an agent with no login session. */
const noSession = 'There is no login session, so com.acme.notes starts when you log in.';

test(
  String.raw`systemd wraps each ExecStart word in quotes, escapes \, ", and $, and doubles % in every value`,
  () => {
    const unit = systemdUnit(values);
    expect(unit.split('\n')[1]).toBe('Description=Notes 100%% & <sync>');
    expect(unit).toContain(
      `${String.raw`ExecStart="/bin/notes" "a\\b" "say \"hi\"" "$$HOME" "%%h" "it's <b>&"`}\n`,
    );
    expect(unit).toContain('\nWorkingDirectory=/home/me 50%%\n');
    expect(unit.endsWith('WantedBy=default.target\n')).toBe(true);
    expect(unit.endsWith('\n\n')).toBe(false);
  },
);

test('a property list escapes &, <, >, ", and \' as XML entities in every value', () => {
  const plist = launchdPlist({ ...values, label: 'com.acme.notes' });
  expect(plist).toContain('    <string>a\\b</string>\n');
  expect(plist).toContain('    <string>say &quot;hi&quot;</string>\n');
  expect(plist).toContain('    <string>it&apos;s &lt;b&gt;&amp;</string>\n');
  expect(plist).toContain('    <string>%h</string>\n');
  expect(plist).toContain('  <string>/home/me 50%</string>\n');
  expect(plist.endsWith('</plist>\n')).toBe(true);
});

test.each([
  ['com.acme.notes', true],
  ['a.b', true],
  ['A1.b-2.c--d', true],
  ['notes', false],
  ['.com.acme', false],
  ['com..acme', false],
  ['com.acme.', false],
  ['com.-acme', false],
  ['com.acme_notes', false],
  ['com.acmé', false],
  [`a.${'b'.repeat(245)}`, true],
  [`a.${'b'.repeat(246)}`, false],
])('the label %s is %s under the grammar', (label, valid) => {
  expect(isLabel(label)).toBe(valid);
});

test.each([
  ['\u0000', true],
  ['\u001f', true],
  ['\u007f', true],
  ['\u009f', true],
  [String.fromCodePoint(0xa0), false],
  [String.fromCodePoint(0x20_28), false],
  [' plain ', false],
])('the control character test reads %j as %s', (text, holds) => {
  expect(holdsControlCharacter(`a${text}b`)).toBe(holds);
});

test.each([
  ['ActiveState=active\nMainPID=4120\n', true, { pid: 4120, running: true, state: 'active' }],
  ['ActiveState=active\nMainPID=0\n', true, { running: false, state: 'active' }],
  ['MainPID=12\nActiveState=activating\n', true, { pid: 12, running: false, state: 'activating' }],
  ['ActiveState=inactive\nMainPID=0\n', false, { running: false, state: 'not installed' }],
  ['ActiveState=inactive\nMainPID=0\n', true, { running: false, state: 'inactive' }],
  ['ActiveState=failed\nMainPID=0\n', false, { running: false, state: 'failed' }],
  ['ActiveState=active\nMainPID=31\n', false, { pid: 31, running: true, state: 'active' }],
])('systemctl show %j reads its state', (stdout, installed, reading) => {
  expect(readShown(stdout, installed)).toEqual(reading);
});

test.each([
  [
    'gui/501/com.acme.notes = {\n\tactive count = 1\n\tstate = running\n\tpid = 4120\n}\n',
    { pid: 4120, running: true, state: 'running' },
  ],
  [
    'gui/501/com.acme.notes = {\n\tstate = not running\n\tendpoints = {\n\t\tpid = 5\n\t\tstate = running\n\t}\n}\n',
    { running: false, state: 'not running' },
  ],
  [
    'gui/501/com.acme.notes = {\n\tstate = waiting\n\tpid = 77\n}\n',
    { pid: 77, running: true, state: 'waiting' },
  ],
  ['gui/501/com.acme.notes = {\n\tpid = 7a\n}\n', { running: false, state: 'unknown' }],
])('launchctl print reads its top level one tab in: %j', (stdout, reading) => {
  expect(readPrinted(stdout)).toEqual(reading);
});

test('the text view keeps the unit path whole for line breaking', () => {
  const unit = '/Users/me/Library/Application Support/com.acme.notes.plist';
  const state = stateOf(
    { installed: true, label: 'com.acme.notes', unit },
    { notes: [], running: false, state: 'not running' },
  );
  expect(statusText(statusOf(state, []), english)).toBe(
    `com.acme.notes: not running\n  unit  ${nowrap(unit)}\n`,
  );
});

test('the text view pads the names to the longest plus two, prints author rows as given, and escapes manager words and paths', () => {
  const state = stateOf(
    { installed: true, label: 'com.acme.notes', unit: '/units/a\nb.service' },
    {
      notes: [servicePhrase('noSessionNote', 'com.acme.notes')],
      pid: 9,
      running: true,
      state: 'active',
    },
  );
  const status = statusOf(state, [{ name: 'connections', value: '3' }]);
  expect(statusText(status, english)).toBe(
    `com.acme.notes: running (pid 9)\n  unit         ${nowrap(String.raw`/units/a\u000ab.service`)}\n  connections  3\n  note         ${noSession}\n`,
  );
  const unknown = statusOf(
    stateOf(
      { installed: false, label: 'com.acme.notes', unit: '/u' },
      { notes: [], running: false, state: 'odd\u001bword' },
    ),
    [],
  );
  expect(statusText(unknown, english)).toBe(
    `com.acme.notes: odd\\u001bword\n  unit  ${nowrap('/u')}\n`,
  );
  expect(
    statusText(
      statusOf(
        stateOf(
          { installed: true, label: 'com.acme.notes', unit: '/u' },
          { notes: [], running: true, state: 'running' },
        ),
        [],
      ),
      english,
    ),
  ).toBe(`com.acme.notes: running\n  unit  ${nowrap('/u')}\n`);
});

test("a note keeps its English text in the result and renders through the view's localize", () => {
  const status = statusOf(
    stateOf(
      { installed: true, label: 'com.acme.notes', unit: '/u' },
      {
        notes: [servicePhrase('noSessionNote', 'com.acme.notes')],
        running: false,
        state: 'not loaded',
      },
    ),
    [],
  );
  expect(status.notes).toEqual([noSession]);
  expect(statusText(status, bracketed)).toBe(
    `com.acme.notes: not loaded\n  [unit]  ${nowrap('/u')}\n  [note]  [${noSession}]\n`,
  );
});

test('the output row localizes its label and the file absence', () => {
  const status = statusOf(
    stateOf(
      { installed: false, label: 'l.m', unit: '/u' },
      { notes: [], running: false, state: 'not installed' },
    ),
    [],
    { output: { exists: false, path: '/logs/notes.log' } },
  );
  expect(statusText(status, bracketed)).toBe(
    `l.m: not installed\n  [unit]    ${nowrap('/u')}\n  [output]  ${nowrap('[/logs/notes.log (file missing)]')}\n`,
  );
});

test('the text view keeps each log row whole for line breaking, a missing file included', () => {
  const status = statusOf(
    stateOf(
      { installed: true, label: 'l.m', unit: '/u' },
      { notes: [], running: false, state: 'inactive' },
    ),
    [],
    {
      logs: {
        files: [
          { exists: true, path: '/logs/my notes.jsonl' },
          { exists: false, path: '/logs/debug.jsonl' },
        ],
        kind: 'files',
      },
    },
  );
  expect(statusText(status, english)).toBe(
    `l.m: inactive\n  unit  ${nowrap('/u')}\n  log   ${nowrap('/logs/my notes.jsonl')}\n  log   ${nowrap('/logs/debug.jsonl (no records yet)')}\n`,
  );
});

test('the status members keep the order the type lists them, with no pid when none is reported', () => {
  const withPid = statusOf(
    stateOf(
      { installed: true, label: 'l.m', unit: '/u' },
      { notes: [], pid: 1, running: true, state: 'active' },
    ),
    [],
  );
  expect(Object.keys(withPid)).toEqual([
    'label',
    'unit',
    'installed',
    'running',
    'state',
    'pid',
    'notes',
    'details',
  ]);
  const withoutPid = statusOf(
    stateOf(
      { installed: true, label: 'l.m', unit: '/u' },
      { notes: [], running: false, state: 'failed' },
    ),
    [],
  );
  expect(Object.keys(withoutPid)).not.toContain('pid');
});

/** An error the runtime throws for a system call, carrying its code. */
function systemError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

test('a mode change the system refuses with EPERM fails with the ownership sentence for the unit', () => {
  const unit = '/home/me/.config/systemd/user/notes app.service';
  const failure = modeFailure('notes', unit, systemError('EPERM'));
  expect(failure).toBeInstanceOf(FatalError);
  expect(failure).toHaveProperty(
    'message',
    `Cannot set the mode of ${nowrap(unit)} because another account owns the file. Remove it or change its owner, then run notes service install again.`,
  );
});

test.each(['EACCES', 'EROFS', 'EIO'])(
  'a mode change that fails with %s keeps its error for the write mapping',
  (code) => {
    const error = systemError(code);
    expect(modeFailure('notes', '/home/me/notes.service', error)).toBe(error);
  },
);
