import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

import { application as after } from '../examples/formatter/after.ts';
import { application as before } from '../examples/formatter/before.ts';
import { application as piped } from '../examples/formatter/piped.ts';
import { libraryVersion } from '../src/loom-release.ts';
import { runItems } from './formatter.ts';
import { shownFile } from './shown-file.ts';

const question = 'Will adding JSON break my script?';
const pagePath = '/typescript/plugins/format/';
const markdownPath = '/typescript/plugins/format.md';
const answerPath = '/typescript/plugins/format/will-adding-json-break-my-script.md';
const recipePath = '/typescript/cookbook/keep-a-script-working/';

function source(name: string) {
  return readFile(new URL(`../examples/formatter/${name}.ts`, import.meta.url), 'utf8');
}

async function markdown(request: APIRequestContext, path: string) {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  expect(response.headers()['content-type'], path).toContain('text/markdown');
  return await response.text();
}

/** The code blocks of one language, as Markdown writes them. */
function fences(text: string, language: string) {
  return Array.from(
    text.matchAll(/^```(\w+)([^\n]*)\n(.*?)^```$/gmsu),
    ([, name, title = '', code = '']) => ({ code, name, title }),
  ).filter(({ name }) => name === language);
}

/** Markdown as a reader sees it, without markup or line breaks. */
function prose(text: string) {
  return text
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
    .replaceAll(/[*`]|^>\s|^[-\d.]+\s/gmu, '')
    .replaceAll('’', "'")
    .replaceAll(/\s+/gu, ' ')
    .trim();
}

/** Replays each command a transcript shows, and writes the transcript the released packages give. */
async function replay(transcript: string, application: Parameters<typeof runItems>[0]) {
  let printed = '';
  let status: number | undefined;
  for (const [line, command = ''] of transcript.matchAll(/^\$ (.+)$/gmu)) {
    printed += `${line}\n`;
    if (command === 'echo $?') {
      printed += `${status}\n`;
    } else {
      const call = /^items(?<flags>(?: --?[\w-]+| \w+)*)(?<pipe> \| cat)?$/u.exec(command);
      expect(call, `the check can run "${command}"`).not.toBeNull();
      const argv = call?.groups?.['flags']?.split(' ').filter(Boolean) ?? [];
      const destination = call?.groups?.['pipe'] === undefined ? 'terminal' : 'redirected';
      const result = await runItems(application, argv, destination);
      printed += result.stdout + result.stderr;
      ({ status } = result);
    }
  }
  return printed;
}

test('a reader goes from setup to the Guide, the recipe and the answer', async ({ page }) => {
  await page.goto('/typescript/getting-started/');
  const main = page.locator('main');
  await main.getByRole('link', { name: 'Add JSON output' }).first().click();
  await expect(page).toHaveURL('/typescript/guides/add-json-output/');
  await main.getByRole('link', { name: 'Keep a script working' }).first().click();
  await expect(page).toHaveURL(recipePath);
  await main.locator('a#example').click();
  for (const path of [markdownPath, answerPath]) {
    await expect(main.locator(`a[href="${path}"]`)).toBeVisible();
  }
  await main.getByRole('link', { name: question }).first().click();
  await expect(page).toHaveURL('/typescript/plugins/format/#will-adding-json-break-my-script');
  await expect(page.getByRole('heading', { name: question })).toBeInViewport();

  const sidebar = page.getByRole('navigation', { name: 'Main' });
  for (const name of ['Getting started', 'Add JSON output', 'Keep a script working', 'Formatter']) {
    await expect(sidebar.getByRole('link', { exact: true, name })).toBeVisible();
  }
});

test('the page and its answer read the same in the browser and as Markdown', async ({
  page,
  request,
}) => {
  const full = await markdown(request, markdownPath);
  const answer = await markdown(request, answerPath);
  expect(full).toMatch(/^# Formatter\n/u);
  const [heading, ...body] = answer.trim().split('\n\n');
  expect(heading).toBe(`# ${question}`);
  expect(full).toContain([`## ${question}`, ...body].join('\n\n'));

  await page.goto(pagePath);
  const shown = prose(await page.locator('main').innerText());
  const paragraphs = full.replaceAll(/^```.*?^```$/gmsu, '').split('\n\n');
  for (const paragraph of paragraphs.filter((text) => !/^(?:\s*$|#|\|)/u.test(text))) {
    expect(shown).toContain(prose(paragraph));
  }
  const blocks = await page.locator('main pre').allInnerTexts();
  const written = [...full.matchAll(/^```[^\n]*\n(.*?)\n^```$/gmsu)].map(([, code]) => code);
  expect(blocks.map((block) => block.trim())).toEqual(written);

  for (const text of [full, answer]) {
    expect(text).not.toMatch(/^import |loomVersion|libraryVersion/mu);
    // Static hosts often send Markdown without a charset, and browsers then garble other text.
    expect(text).toMatch(/^[\n\x20-\x7E]+$/u);
  }
});

test('the answer stands alone with its conditions and its warning', async ({ request }) => {
  const answer = prose(await markdown(request, answerPath));
  expect(answer).toContain(`TypeScript packages, version ${libraryVersion}`);
  expect(answer).toContain('two rows');
  expect(answer).toContain('table is its only view');
  expect(answer).toContain('options and positional arguments named format or fields');
  expect(answer).toContain('global options');
  expect(answer).toContain('command groups');
  expect(answer).toContain('--format json applies to that one call');
  expect(answer).toMatch(/Warning: .*pipes, file redirects and captured runs/u);
});

test('every transcript is what the released packages print', async ({ request }) => {
  const page = await markdown(request, markdownPath);
  const transcripts = fences(page, 'console');
  const applications = {
    'Before and after adding Formatter': [before, after],
    'With Formatter': [after],
    'With JSON as the piped view': [piped],
  };
  const titles = transcripts.map(({ title }) => /title="(.+)"/u.exec(title)?.[1]);
  expect(new Set(titles)).toEqual(new Set(Object.keys(applications)));
  for (const [title, runs] of Object.entries(applications)) {
    for (const { code } of transcripts.filter((_, index) => titles[index] === title)) {
      for (const application of runs) {
        expect(await replay(code, application), title).toBe(code);
      }
    }
  }
});

test('the code on each page is the code these checks compile and run', async ({
  page,
  request,
}) => {
  const [first, second, third] = await Promise.all([
    source('before'),
    source('after'),
    source('piped'),
  ]);
  // Each step adds only the lines its page names.
  const added = ["import { format } from '@loomcli/plugins/format';\n", '  plugins: [format()],\n'];
  expect(added.reduce((text, line) => text.replace(line, ''), second)).toBe(first);

  const [change] = fences(await markdown(request, markdownPath), 'ts');
  expect(change?.code).toBeTruthy();
  expect(third.replace(`  ${change?.code}`, '')).toBe(second);

  await page.goto(recipePath + 'example/');
  const program = page.locator('figure').filter({ hasText: 'new Application' });
  const lines = await program.locator('.ec-line').allTextContents();
  // The site renders an empty line as a line break of its own.
  expect(lines.map((line) => line.replace(/^\n$/u, ''))).toEqual(second.trimEnd().split('\n'));
  expect(await program.locator('ins').allTextContents()).toEqual(
    added.map((line) => line.trimEnd()),
  );
});

test('the recipe’s commands compare the output in a real shell', async ({ page }, testInfo) => {
  const folder = testInfo.outputPath('recipe');
  const command = join(folder, 'bin', 'items');
  await mkdir(join(folder, 'bin'), { recursive: true });
  const install = async (name: string) => {
    const example = JSON.stringify(new URL(`../examples/formatter/${name}.ts`, import.meta.url));
    await writeFile(join(folder, 'main.mjs'), `(await import(${example})).application.run();\n`);
  };
  await writeFile(command, `#!/bin/sh\nexec "${process.execPath}" "${folder}/main.mjs" "$@"\n`);
  await chmod(command, 0o755);
  const environment = {
    PATH: [join(folder, 'bin'), dirname(process.execPath), process.env['PATH']].join(delimiter),
  };
  const run = async (script: string) =>
    await promisify(execFile)('sh', ['-c', script], { cwd: folder, env: environment });

  await page.goto(recipePath + 'example/');
  const scripts = await page.locator('pre[data-language="sh"]').allInnerTexts();
  const [save = '', compare = '', json = '', ...rest] = scripts;
  expect(rest).toEqual([]);

  await install('before');
  expect(await run(save)).toEqual({ stderr: '', stdout: '0\n' });
  await install('after');
  expect(await run(compare)).toEqual({ stderr: '', stdout: '0\nThe output is the same.\n' });
  expect(JSON.parse((await run(json)).stdout)).toEqual([
    { id: 'A3', status: 'open' },
    { id: 'B8', status: 'ready' },
  ]);
  expect(await readFile(join(folder, 'before.txt'), 'utf8')).toBe(
    'id  status\nA3  open\nB8  ready\n',
  );

  // The comparison has to notice an app that changes what a redirect receives.
  await install('piped');
  await expect(run(compare)).rejects.toMatchObject({ code: 1 });
});

test('the copied TypeScript modules run in a default npm project', async ({ page }, testInfo) => {
  const folder = testInfo.outputPath('npm-project');
  await mkdir(folder, { recursive: true });
  // npm init writes this package type. Node's module detection in an empty folder can hide a broken import.
  await writeFile(join(folder, 'package.json'), JSON.stringify({ type: 'commonjs' }));
  for (const name of ['select-fields', 'change-piped-output', 'stream-json-lines']) {
    await page.goto('/typescript/cookbook/' + name + '/example/');
    const file = await page
      .locator('main figcaption')
      .getByText(/^items\.m?ts$/u)
      .innerText();
    await writeFile(join(folder, file), await shownFile(page, file));
    await writeFile(join(folder, 'main.mts'), await shownFile(page, 'main.mts'));
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      ['main.mts', '--format', 'jsonl', '--fields', 'id'],
      { cwd: folder },
    );
    expect(stderr).toBe('');
    expect(stdout).toBe('{"id":"A3"}\n{"id":"B8"}\n');
  }
});
