import { expect, test } from '@playwright/test';

import { loomVersion } from '../src/loom-release.ts';
import { horizontalOverflow } from './layout.ts';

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
    const block = page.locator('figure').filter({ hasText: request });
    await expect(block).toHaveCount(1);
    await block.getByRole('button').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(request);
  }
});

test('every link on this site leads to a page and a heading that exist', async ({ page }) => {
  for (const path of ['/', '/getting-started/']) {
    await page.goto(path);
    const links = await page
      .locator('a')
      .evaluateAll((anchors) =>
        anchors.flatMap((anchor) => (anchor instanceof HTMLAnchorElement ? [anchor.href] : [])),
      );
    const origin = new URL(page.url()).origin;
    for (const link of new Set(links.filter((href) => href.startsWith(origin)))) {
      const response = await page.goto(link);
      expect(response === null || response.ok(), link).toBe(true);
      const { hash } = new URL(link);
      if (hash !== '') {
        await expect(page.locator(`[id="${hash.slice(1)}"]`), link).toHaveCount(1);
      }
    }
  }
});

test('every page names one Loom version and calls no other host', async ({ baseURL, page }) => {
  const outside: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(`${baseURL}/`) && !request.url().startsWith('data:')) {
      outside.push(request.url());
    }
  });
  for (const path of ['/', '/getting-started/']) {
    await page.goto(path, { waitUntil: 'networkidle' });
    const text = await page.locator('body').innerText();
    // The setup page also gives minimum runtime versions. CLI output prefixes Loom's with v.
    const matches = text.matchAll(/(?<!Bun |Node\.js )\bv?(\d+\.\d+\.\d+)\b/gu);
    const versions = new Set(Array.from(matches, (match) => match[1]));
    expect([...versions]).toEqual([loomVersion]);
  }
  expect(outside).toEqual([]);
});

for (const width of [320, 390, 768, 1440]) {
  test(`Getting started fits a ${width}px window`, async ({ page }) => {
    await page.setViewportSize({ height: 900, width });
    await page.goto('/getting-started/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await horizontalOverflow(page, 'main')).toEqual([]);
  });
}

test('the font licenses ship with the fonts', async ({ request }) => {
  const licenses = await (await request.get('/font-licenses.txt')).text();
  expect(licenses).toContain('The Onest Project Authors');
  expect(licenses).toContain('The JetBrains Mono Project Authors');
});
