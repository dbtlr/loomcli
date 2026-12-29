import { expect, test } from '@playwright/test';

import { libraryVersion, loomVersion } from '../src/loom-release.ts';
import { horizontalOverflow } from './layout.ts';
import { docsPages, pages } from './pages.ts';

test('a reader finds each language and copies its setup request', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const homepageRequests = await page.locator('[data-request]').allTextContents();
  expect(homepageRequests).toHaveLength(2);

  await page.goto('/getting-started/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting started');
  await expect(page.getByRole('heading', { level: 2, name: 'TypeScript' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Rust' })).toBeVisible();

  await expect(page.getByText(`The version is loom v${loomVersion}.`)).toHaveCount(2);

  for (const request of homepageRequests) {
    const block = page.locator('.request-box').filter({ hasText: request });
    await expect(block).toHaveCount(1);
    await block.getByRole('button').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(request);
  }
});

test('every link leads to a page and a heading that exist, starting from the homepage', async ({
  baseURL,
  page,
}) => {
  const headings = new Map<string, string[]>();
  const waiting = [`${baseURL}/`];
  const links = new Set(waiting);
  while (waiting.length > 0) {
    const address = waiting.pop() ?? '';
    const { pathname } = new URL(address);
    const response = await page.request.get(address);
    expect(response.ok(), address).toBe(true);
    let found: string[] = [];
    if (pathname.endsWith('.md')) {
      const text = await response.text();
      found = Array.from(text.matchAll(/\]\(([^)\s]+)\)/gu), ([, link = '']) => link);
      headings.set(pathname, []);
    } else {
      await page.goto(address);
      found = await page
        .locator('a[href], link[rel="alternate"]')
        .evaluateAll((all) => all.map((element) => element.getAttribute('href') ?? ''));
      headings.set(
        pathname,
        await page.locator('[id]').evaluateAll((all) => all.map(({ id }) => id)),
      );
    }
    for (const link of found.map((href) => new URL(href, address))) {
      if (link.origin === baseURL) {
        links.add(link.href);
        const target = `${link.origin}${link.pathname}`;
        if (!headings.has(link.pathname) && !waiting.includes(target)) {
          waiting.push(target);
        }
      }
    }
  }
  for (const link of links) {
    const { hash, pathname } = new URL(link);
    if (hash !== '') {
      expect(headings.get(pathname), link).toContain(hash.slice(1));
    }
  }
  const documents = [...headings.keys()].filter((path) => path.endsWith('/'));
  expect(documents.toSorted()).toEqual(pages.toSorted());
});

test('each page names the release it uses and calls no other host', async ({ baseURL, page }) => {
  // It waits for the network to go quiet on every page the site publishes.
  test.slow();
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(`${baseURL}/`) && !request.url().startsWith('data:')) {
      outside.push(request.url());
    }
  });
  for (const path of pages) {
    await page.goto(path, { waitUntil: 'networkidle' });
    const text = await page.locator('body').innerText();
    // The setup page also gives minimum runtime versions. CLI output prefixes Loom's with v.
    const matches = text.matchAll(/(?<!Bun |Node\.js )\bv?(\d+\.\d+\.\d+)\b/gu);
    const versions = new Set(Array.from(matches, (match) => match[1]));
    // These pages cover both languages, so they name the release that setup installs.
    const both = ['/', '/getting-started/', '/guides/start-a-new-tool/'].includes(path);
    expect([...versions], path).toEqual([both ? loomVersion : libraryVersion]);
  }
  expect(outside).toEqual([]);
});

for (const width of [320, 390, 768, 1440]) {
  test(`every docs page fits a ${width}px window`, async ({ page }) => {
    await page.setViewportSize({ height: 900, width });
    for (const path of docsPages) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await horizontalOverflow(page, 'main'), path).toEqual([]);
    }
  });
}

test('the font licenses ship with the fonts', async ({ request }) => {
  const licenses = await (await request.get('/font-licenses.txt')).text();
  expect(licenses).toContain('The Onest Project Authors');
  expect(licenses).toContain('The JetBrains Mono Project Authors');
});
