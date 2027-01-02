import { expect, test } from '@playwright/test';

import { loomVersion } from '../src/loom-release.ts';
import { docsPages } from './pages.ts';
import { lowestContrast, useTheme } from './theme.ts';

const requestPages = {
  '/typescript/getting-started/': 1,
  '/rust/getting-started/': 1,
  '/rust/guides/add-json-output/': 1,
  '/rust/guides/move-one-command/': 1,
  '/typescript/guides/add-json-output/': 1,
  '/typescript/guides/move-one-command/': 1,
  '/typescript/guides/build-with-an-agent/': 4,
  '/rust/guides/build-with-an-agent/': 4,
};
const codeInText = '.sl-markdown-content code:not(:where(pre *, .not-content *))';

for (const [path, count] of Object.entries(requestPages)) {
  test(`each request on ${path} copies as the plain text it shows`, async ({ context, page }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(path);
    const boxes = page.locator('.request-box');
    await expect(boxes).toHaveCount(count);
    for (const box of await boxes.all()) {
      const shown = (await box.locator('[data-request]').textContent()) ?? '';
      expect(shown).not.toContain('`');
      expect(shown).toBe(shown.trim().replaceAll(/\s+/gu, ' '));
      if (path.endsWith('/getting-started/'))
        await expect(box.locator('code').first()).toBeVisible();

      await box.getByRole('button', { name: 'Copy request' }).click();
      await expect(box.getByRole('status')).toHaveText('Copied');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shown);
      await expect(box.locator('.done')).toBeVisible();
      await expect(box.locator('.idle')).toBeHidden();
    }
  });
}

test('copying one request leaves the other alone, and hover keeps the copy icon', async ({
  context,
  page,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/typescript/guides/build-with-an-agent/');
  const [first, second] = [0, 1].map((index) => page.locator('.request-box').nth(index));
  await second?.getByRole('button').hover();
  await expect(second!.locator('.idle')).toBeVisible();
  await first?.getByRole('button').click();
  await expect(first!.locator('.done')).toBeVisible();
  await expect(second!.locator('.done')).toBeHidden();
  await expect(second!.getByRole('status')).toHaveText('');
  // The button goes back to offering a copy.
  await expect(first!.locator('.idle')).toBeVisible({ timeout: 5000 });
});

test('a refused clipboard selects the request and says how to copy it', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    document.execCommand = () => false;
  });
  await page.goto('/typescript/guides/move-one-command/');
  const box = page.locator('.request-box');
  await box.getByRole('button').click();
  await expect(box.getByRole('status')).toHaveText('Text selected. Use Copy.');
  await expect(box.getByText('Text selected. Use Copy.')).toBeInViewport();
  await expect(box.locator('.done')).toBeHidden();
  const shown = await box.locator('[data-request]').textContent();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(shown);
});

for (const theme of ['light', 'dark'] as const) {
  test(`the ${theme} theme prints dark text, without the backgrounds`, async ({ page }) => {
    await useTheme(page, theme);
    await page.goto('/typescript/getting-started/');
    await page.emulateMedia({ media: 'print' });
    // Browsers leave out backgrounds by default, so the text has to be dark enough for paper.
    await page.addStyleTag({ content: '*, *::before { background: none !important; }' });
    const printed = `.request-box p, .request-box code, ${codeInText}`;
    expect(await lowestContrast(page, printed)).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator('.request-box button').first()).toBeHidden();
  });
}

test('code blocks show both hyphens too', async ({ page }) => {
  await page.goto('/typescript/getting-started/');
  const command = page.locator('pre code', { hasText: 'npx --no --' }).locator('span').first();
  await expect(command).toHaveCSS('font-variant-ligatures', 'none');
});

test.describe('with JavaScript off', () => {
  test.use({ javaScriptEnabled: false });

  test('a request shows without a button that does nothing', async ({ page }) => {
    await page.goto('/typescript/guides/move-one-command/');
    await expect(page.locator('.request-box')).toContainText('Move [command name] to Loom.');
    await expect(page.locator('.request-box button')).toBeHidden();
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`code is easy to read and unlike a link in the ${theme} theme`, async ({ page }) => {
    test.slow();
    await useTheme(page, theme);
    for (const path of docsPages) {
      await page.goto(path);
      expect(await lowestContrast(page, codeInText), path).toBeGreaterThanOrEqual(4.5);
      const colors = (selector: string) =>
        page
          .locator(selector)
          .evaluateAll((all) => [
            ...new Set(all.map((element) => getComputedStyle(element).color)),
          ]);
      const [code, links] = [await colors(codeInText), await colors('.sl-markdown-content p a')];
      if (!path.includes('/guides/') && !path.includes('/cookbook/'))
        expect(code, path).toHaveLength(1);
      else expect(code.length).toBeLessThanOrEqual(1);
      expect(links, path).not.toContain(code[0]);
    }
    await page.goto('/typescript/getting-started/');
    const request = '.request-box p, .request-box code';
    expect(await lowestContrast(page, request)).toBeGreaterThanOrEqual(4.5);
  });
}

test('a name or an option in code shows every hyphen and stays on one line', async ({ page }) => {
  test.setTimeout(60000);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ height: 900, width });
    for (const path of docsPages) {
      await page.goto(path);
      const broken = await page
        .locator(`${codeInText}, .request-box code`)
        .evaluateAll((elements) =>
          elements.flatMap((element) => {
            const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            const split: string[] = [];
            while (words.nextNode()) {
              const text = words.currentNode.textContent ?? '';
              const range = document.createRange();
              for (const { 0: option, index } of text.matchAll(/[^\s-]*-\S*/gu)) {
                range.setStart(words.currentNode, index);
                range.setEnd(words.currentNode, index + option.length);
                // Only a longer word, such as a path, may break.
                if (option.length <= 28 && range.getClientRects().length > 1) {
                  split.push(option);
                }
              }
            }
            const { fontVariantLigatures } = getComputedStyle(element);
            return fontVariantLigatures === 'none'
              ? split
              : [...split, `joined: ${element.textContent}`];
          }),
        );
      expect(broken, `${path} at ${width}px`).toEqual([]);
    }
  }
});

test('inline code preserves straight quotes, including the exact package pin', async ({ page }) => {
  test.slow();
  await page.goto('/typescript/getting-started/');
  const pin = await page
    .locator('main li code')
    .filter({ hasText: /@loomcli\/loom.+:/u })
    .textContent();
  expect(JSON.parse(`{${pin}}`)).toEqual({ '@loomcli/loom': loomVersion });
  for (const path of docsPages) {
    await page.goto(path);
    await expect(page.locator('main code').filter({ hasText: /[“”]/u }), path).toHaveCount(0);
  }
});
