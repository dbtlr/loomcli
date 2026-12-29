import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const recipePath = '/cookbook/migrate-one-command/';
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

/** The lines of a code block. The site renders an empty line as a line break of its own. */
async function shownFile(page: Page, title: string) {
  const caption = page.locator('figcaption').getByText(title, { exact: true });
  const figure = page.locator('figure').filter({ has: caption });
  await expect(figure, title).toHaveCount(1);
  const lines = await figure.locator('.ec-line .code').allTextContents();
  return `${lines.map((line) => line.replace(/^\n$/u, '')).join('\n')}\n`;
}

test('a reader goes from setup to each guide and the migration recipe', async ({ page }) => {
  const main = page.locator('main');
  await page.goto('/getting-started/');
  await main.getByRole('link', { exact: true, name: 'Start a new tool' }).click();
  await expect(page).toHaveURL('/guides/start-a-new-tool/');
  await main.getByRole('link', { exact: true, name: 'Move one command to Loom' }).click();
  await expect(page).toHaveURL('/guides/move-one-command/');
  await main.getByRole('link', { exact: true, name: 'Migrate a hand-written command' }).click();
  await expect(page).toHaveURL(recipePath);
});

test('the recipe shows the files these checks run', async ({ page }) => {
  await page.goto(recipePath);
  const names = ['calls.txt', 'record.sh', 'before.ts', 'trains.ts', 'arrivals.ts', 'after.ts'];
  for (const name of names) {
    expect(await shownFile(page, name), name).toBe(await readFile(new URL(name, example), 'utf8'));
  }
  await expect(page.locator('main ins')).toHaveCount(2);
});

test('the recipe’s comparison finds only the changes the page lists', async ({
  page,
}, testInfo) => {
  const folder = testInfo.outputPath('comparison');
  const rail = await installRail(folder);
  await page.goto(recipePath);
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
  await page.goto(recipePath);
  const transcripts = await page.locator('pre[data-language="console"]').allInnerTexts();
  expect(transcripts).toHaveLength(2);
  for (const transcript of transcripts) {
    const commands = Array.from(transcript.matchAll(/^\$ (.+)$/gmu), ([, line = '']) => line);
    const script = commands.map((line) => `echo '$ ${line}'\n${line}`).join('\n');
    const { stdout } = await rail.run(`exec 2>&1\n${script}`);
    expect(stdout.trimEnd()).toBe(transcript.trimEnd());
  }
});

test('the remaining differences are the ones the page lists', async ({ page }, testInfo) => {
  const rail = await installRail(testInfo.outputPath('differences'));
  const statuses = async (version: Version) => {
    await rail.use(version);
    const attached = await rail.run('rail arrivals -n=2');
    const grouped = await rail.run('rail arrivals -hn2');
    const terminated = await rail.run('rail arrivals -- --help');
    // The reader is gone long before the command starts to write.
    const closed = await rail.run(
      '{ sleep 0.5; rail arrivals; echo $? > closed; } | :; cat closed',
    );
    return [attached, grouped, terminated]
      .map(({ status }) => status)
      .concat(Number(closed.stdout));
  };
  const before = await statuses('before');
  const after = await statuses('after');
  expect({ after, before }).toEqual({ after: [0, 0, 2, 141], before: [2, 2, 0, 0] });

  await page.goto(recipePath);
  const rows = page.locator('table').last().locator('tbody tr');
  await expect(rows).toHaveCount(4);
  for (const [index, row] of (await rows.all()).entries()) {
    await expect(row.locator('td').nth(1)).toContainText(`status ${before[index]}`);
    await expect(row.locator('td').nth(2)).toContainText(`status ${after[index]}`);
  }
});
