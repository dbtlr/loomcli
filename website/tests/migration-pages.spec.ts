import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const recipePath = '/typescript/cookbook/migrate-one-command/';
const example = new URL('../examples/migration/', import.meta.url);

type Version = 'after' | 'before';

/** Puts one version of the example on the PATH as `rail`, as its callers run it. */
async function installRail(folder: string) {
  const command = join(folder, 'bin', 'rail');
  await mkdir(dirname(command), { recursive: true });
  const environment = {
    PATH: [dirname(command), dirname(process.execPath), process.env['PATH']].join(delimiter),
  };
  return {
    run: (script: string) =>
      new Promise<{ status: number; stderr: string; stdout: string }>((resolve, reject) => {
        const options = { cwd: folder, env: environment };
        execFile('sh', ['-c', script], options, (error, stdout, stderr) => {
          const status = error === null ? 0 : error.code;
          if (typeof status === 'number') {
            resolve({ status, stderr, stdout });
          } else {
            reject(error);
          }
        });
      }),
    use: async (version: Version) => {
      const entry = fileURLToPath(new URL(`${version}.ts`, example));
      await writeFile(command, `#!/bin/sh\nexec "${process.execPath}" "${entry}" "$@"\n`);
      await chmod(command, 0o755);
    },
  };
}

/** The text a reader copies from a code block, which has no final newline. */
async function shownFile(page: Page, title: string) {
  const caption = page.locator('figcaption').getByText(title, { exact: true });
  const figure = page.locator('figure').filter({ has: caption });
  await expect(figure, title).toHaveCount(1);
  const lines = await figure.locator('.ec-line .code').allTextContents();
  // The site renders an empty line as a line break of its own.
  return lines.map((line) => line.replace(/^\n$/u, '')).join('\n');
}

test('a reader goes from setup to each guide and the migration recipe', async ({ page }) => {
  const main = page.locator('main');
  await page.goto('/typescript/getting-started/');
  await main.getByRole('link', { exact: true, name: 'Build with an agent' }).click();
  await expect(page).toHaveURL('/typescript/guides/build-with-an-agent/');
  await main.locator('a[rel=next]').click();
  await expect(page).toHaveURL('/typescript/guides/move-one-command/');
  await main.getByRole('link', { exact: true, name: 'Migrate a hand-written command' }).click();
  await expect(page).toHaveURL(recipePath);
});

test('the recipe shows the files these checks run', async ({ page }) => {
  await page.goto(recipePath + 'example/');
  const names = ['calls.txt', 'record.sh', 'before.ts', 'trains.ts', 'arrivals.ts', 'after.ts'];
  for (const name of names) {
    const source = await readFile(new URL(name, example), 'utf8');
    expect(`${await shownFile(page, name)}\n`, name).toBe(source);
  }
  await expect(page.locator('main ins')).toHaveCount(2);
});

test('the recipe’s comparison finds only the changes the page lists', async ({
  page,
}, testInfo) => {
  // Each call starts a process of its own, one after another.
  test.slow();
  const folder = testInfo.outputPath('comparison');
  const rail = await installRail(folder);
  await page.goto(recipePath + 'example/');
  for (const name of ['calls.txt', 'record.sh']) {
    await writeFile(join(folder, name), await shownFile(page, name));
  }
  const commands = await page.locator('pre[data-language="sh"]').allInnerTexts();
  const [save = '', compare = '', ...rest] = commands.filter((text) => text.startsWith('sh '));
  expect(rest).toEqual([]);

  await rail.use('before');
  expect(await rail.run(save)).toEqual({ status: 0, stderr: '', stdout: '' });
  await rail.use('after');
  const { status, stdout } = await rail.run(compare);
  expect(status).toBe(1);
  const recorded = await rail.run('cat before/*.status | wc -l; cat after/8.err after/9.err');
  const [count, ...errors] = recorded.stdout.trim().split('\n');
  expect(Number(count)).toBe((await shownFile(page, 'calls.txt')).split('\n').length);
  // The page says that one error names the option and its range, and the other the unknown option.
  expect(errors.join('\n')).toMatch(/"--limit".* 1 to 4\b[^]*"--bad"/u);

  const changed = Array.from(
    stdout.matchAll(/^diff -r before\/(\d+)\.(\w+) /gmu),
    ([, number = '', kind = '']) => ({ kind, number }),
  );
  expect(stdout).not.toContain('Only in');
  const calls = await Promise.all(
    changed.map(async ({ kind, number }) => {
      const line = await readFile(join(folder, 'after', `${number}.status`), 'utf8');
      return `${line.split(' | ')[0]} (${kind})`;
    }),
  );
  expect(calls.toSorted()).toEqual([
    'rail arrivals --bad (err)',
    'rail arrivals --help (out)',
    'rail arrivals --limit 5 (err)',
  ]);
  const listed = page.locator('table').first().locator('tbody td:first-child');
  expect((await listed.allInnerTexts()).toSorted()).toEqual(
    calls.map((call) => call.replace(/ \(\w+\)$/u, '')).toSorted(),
  );
});

test('every transcript is what the migrated command prints', async ({ page }, testInfo) => {
  const rail = await installRail(testInfo.outputPath('transcripts'));
  await rail.use('after');
  await page.goto(recipePath + 'example/');
  const transcripts = await page.locator('pre[data-language="console"]').allInnerTexts();
  expect(transcripts).toHaveLength(2);
  for (const transcript of transcripts) {
    const commands = Array.from(transcript.matchAll(/^\$ (.+)$/gmu), ([, line = '']) => line);
    // Printing a prompt must not replace the exit status that the next command can read.
    const script = commands
      .map((line) => `echo '$ ${line}'\n(exit $status)\n${line}\nstatus=$?`)
      .join('\n');
    const { stdout } = await rail.run(`exec 2>&1\nstatus=0\n${script}`);
    expect(stdout.trimEnd()).toBe(transcript.trimEnd());
  }
});

test('the script records every line, whatever an earlier line does', async ({ page }, testInfo) => {
  const folder = testInfo.outputPath('recorder');
  const rail = await installRail(folder);
  await rail.use('after');
  const calls = [
    'rail unknown || exit 7',
    'set -e; false',
    'cat',
    'cd /',
    String.raw`rail 'C:\code'`,
    'rail stations',
  ];
  await writeFile(join(folder, 'calls.txt'), calls.join('\n'));
  await page.goto(recipePath + 'example/');
  await writeFile(join(folder, 'record.sh'), await shownFile(page, 'record.sh'));
  expect(await rail.run('sh record.sh saved')).toEqual({ status: 0, stderr: '', stdout: '' });
  const { stdout } = await rail.run('cat saved/*.status');
  const statuses = [7, 1, 0, 0, 2, 0];
  expect(stdout.trim().split('\n')).toEqual(
    calls.map((call, index) => `${call} | exit status ${statuses[index]}`),
  );
  // A second run must not look like a fresh comparison.
  expect((await rail.run('sh record.sh saved')).status).toBe(1);
});

/** What the page's table says about a call, from what the call really did. */
function describeCall({ status, stdout }: { status: number; stdout: string }) {
  const rows = stdout.trimEnd().split('\n').length - 1;
  let seen = 'Error';
  if (stdout.startsWith('TIME')) {
    seen = `Shows ${['no', 'one', 'two', 'three', 'four'][rows]} trains`;
  } else if (/usage/iu.test(stdout)) {
    seen = 'Shows help';
  }
  return `${seen}, exit status ${status}`;
}

test('the remaining differences are the ones the page lists', async ({ page }, testInfo) => {
  // Each call starts a process of its own, one after another.
  test.slow();
  const rail = await installRail(testInfo.outputPath('differences'));
  await page.goto(recipePath + 'example/');
  const rows = page.locator('table').last().locator('tbody tr');
  await expect(rows).toHaveCount(4);
  const cells = await Promise.all(
    (await rows.all()).map((row) => row.locator('td').allInnerTexts()),
  );
  const calls = cells
    .map(([situation = '']) => situation)
    .filter((text) => text.startsWith('rail '));
  expect(calls).toHaveLength(3);
  for (const [column, version] of (['before', 'after'] as const).entries()) {
    await rail.use(version);
    const seen: string[] = [];
    for (const call of calls) {
      seen.push(describeCall(await rail.run(call)));
    }
    // The reader is gone long before the command starts to write.
    const closed = await rail.run(
      '{ sleep 0.5; rail arrivals; echo $? > closed; } | :; cat closed',
    );
    seen.push(`Exit status ${closed.stdout.trim()}`);
    expect(
      cells.map((row) => row[column + 1]),
      version,
    ).toEqual(seen);
  }
});
