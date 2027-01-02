/**
 * Checks packed/, the folder CI uploads and a maintainer publishes, on a copy outside the checkout.
 * Wrangler runs without an account and serves on the loopback address alone.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, globSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { docsPages, recipeNames } from '../tests/pages.ts';

const website = fileURLToPath(new URL('..', import.meta.url));
const wrangler = join(website, 'node_modules/wrangler/bin/wrangler.js');
const folder = mkdtempSync(join(tmpdir(), 'loom-website-packed-'));
const packed = join(folder, 'packed');
const config = join(packed, 'wrangler.json');
const env = {
  ...process.env,
  CLOUDFLARE_CF_FETCH_ENABLED: 'false',
  WRANGLER_HIDE_BANNER: 'true',
  WRANGLER_SEND_ERROR_REPORTS: 'false',
  WRANGLER_SEND_METRICS: 'false',
  XDG_CONFIG_HOME: join(folder, 'config'),
};

function filesIn(directory: string) {
  return globSync('**', { cwd: directory })
    .filter((path) => statSync(join(directory, path)).isFile())
    .toSorted();
}

before(() => cpSync(join(website, 'packed'), packed, { recursive: true }));
after(() => rmSync(folder, { recursive: true }));

test('the packed site is the build, with checksums and the commit it came from', () => {
  const built = filesIn(join(website, 'dist'));
  assert.ok(built.includes('index.html'));
  assert.deepEqual(filesIn(join(packed, 'dist')), built);
  for (const path of built) {
    const same = readFileSync(join(packed, 'dist', path)).equals(
      readFileSync(join(website, 'dist', path)),
    );
    assert.ok(same, path);
  }

  const sums = spawnSync('shasum', ['-a', '256', '--check', 'SHA256SUMS'], {
    cwd: packed,
    encoding: 'utf8',
  });
  assert.equal(sums.status, 0, sums.stderr);
  const checked = sums.stdout.trim().split('\n');
  const listed = filesIn(packed).filter((path) => path !== 'SHA256SUMS');
  assert.deepEqual(checked.toSorted(), listed.map((path) => `${path}: OK`).toSorted());

  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: website, encoding: 'utf8' });
  assert.equal(readFileSync(join(packed, 'COMMIT'), 'utf8').slice(0, 40), head.stdout.trim());
});

test('Wrangler accepts the packed site without an account', () => {
  const run = spawnSync(process.execPath, [wrangler, 'deploy', '--dry-run', '--config', config], {
    encoding: 'utf8',
    env,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /No bindings found/u);
});

describe('the packed site as Cloudflare serves it', () => {
  const flags = [
    '--local',
    // Keep each request's Host header even when a production route is configured.
    '--infer-origin-from-routes=false',
    '--ip',
    '127.0.0.1',
    '--port',
    '0',
    '--inspector-port',
    '0',
  ];
  const start = () =>
    spawn(
      process.execPath,
      [wrangler, 'dev', ...flags, '--show-interactive-dev-session=false', '--config', config],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  let server: ReturnType<typeof start>;
  let origin = '';

  before(
    async () => {
      // Apply the trusted policy to the copy after checking the original package.
      cpSync(join(website, '_headers'), join(packed, 'dist/_headers'));
      server = start();
      let log = '';
      server.stderr.on('data', (text) => (log += text));
      for await (const text of server.stdout) {
        log += text;
        const url = /Ready on (?<url>http:\/\/\S+)/u.exec(log)?.groups?.['url'];
        if (url !== undefined) {
          origin = url;
          server.stdout.resume();
          return;
        }
      }
      throw new Error(`Wrangler stopped before it served the site.\n${log}`);
    },
    { timeout: 30_000 },
  );
  after(async () => {
    if (server.exitCode === null) {
      server.kill();
      await once(server, 'exit');
    }
  });

  const get = async (path: string) => await fetch(origin + path, { redirect: 'manual' });

  test('only the temporary hostname asks search engines to skip the site', async () => {
    const temporary = 'loom-website.dbs-account.workers.dev';
    for (const host of [temporary, 'example.com']) {
      for (const path of ['/', '/typescript/plugins/format.md']) {
        // Send the public Host header to Wrangler without leaving loopback.
        const request = httpGet(origin + path, { headers: { Host: host } });
        const [response] = (await once(request, 'response')) as [IncomingMessage];
        response.resume();
        assert.equal(response.statusCode, 200, host + path);
        assert.equal(
          response.headers['x-robots-tag'],
          host === temporary ? 'noindex' : undefined,
          host + path,
        );
      }
    }
  });

  test('every page answers at its own address', async () => {
    const { routes }: { routes: { pattern: string }[] } = JSON.parse(readFileSync(config, 'utf8'));
    const domain = routes[0]?.pattern;
    for (const path of ['/', ...docsPages]) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8', path);
      const html = await response.text();
      const canonical = html.match(/rel="canonical" href="([^"]+)"/u)?.[1];
      assert.equal(canonical, domain ? `https://${domain}${path}` : undefined, path);
    }
    const reference = await (await get('/typescript/plugins/format/')).text();
    assert.match(reference, /<h2 id="will-adding-json-break-my-script">/u);
  });

  test('each recipe has a plain Markdown file in its own language', async () => {
    for (const language of ['typescript', 'rust'])
      for (const name of recipeNames) {
        const path = `/${language}/cookbook/${name}.md`;
        const answer = await get(path);
        assert.equal(answer.status, 200, path);
        assert.equal(answer.headers.get('content-type'), 'text/markdown; charset=utf-8', path);
        assert.ok((await answer.text()).includes(`/${language}/cookbook/${name}/example/`), path);
      }
  });

  test('both Formatter files arrive as UTF-8 Markdown', async () => {
    for (const [path, heading] of [
      ['/typescript/plugins/format.md', '# Formatter\n'],
      [
        '/typescript/plugins/format/will-adding-json-break-my-script.md',
        '# Will adding JSON break my script?\n',
      ],
    ] as const) {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8', path);
      assert.ok((await response.text()).startsWith(heading), path);
    }
  });

  test('an unknown address answers 404 with the site’s own page', async () => {
    for (const path of ['/no-such-page/', '/plugins/no-such-page.md']) {
      const response = await get(path);
      assert.equal(response.status, 404, path);
      assert.equal(await response.text(), readFileSync(join(packed, 'dist/404.html'), 'utf8'));
    }
  });

  test('every file arrives unchanged', async () => {
    for (const path of filesIn(join(website, 'packed/dist'))) {
      const address = path.replace(/(?:^|(?<=\/))index\.html$|\.html$/u, '');
      const response = await get(`/${address}`);
      assert.equal(response.status, 200, path);
      const body = Buffer.from(await response.arrayBuffer());
      assert.ok(body.equals(readFileSync(join(packed, 'dist', path))), path);
    }
  });
});
