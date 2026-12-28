import { expect, test } from '@playwright/test';

import { horizontalOverflow } from './layout.ts';

test('forced colors still show the chosen language, the button and its result', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.resolve();
  });
  await page.goto('/');
  // Forced colors change what is painted and leave the computed style alone, so compare pixels.
  const paintedCorner = async (language: string) => {
    const box = await page.locator('label', { hasText: language }).boundingBox();
    const clip = { height: 6, width: 6, x: (box?.x ?? 0) + 10, y: (box?.y ?? 0) + 18 };
    return (await page.screenshot({ clip })).toString('base64');
  };
  expect(await paintedCorner('TypeScript')).not.toBe(await paintedCorner('Rust'));

  const button = page.locator('[data-copy]');
  await expect(button).toHaveCSS('border-top-style', 'solid');
  await button.click();
  await expect(button.locator('.done')).toBeVisible();
  await expect(button).toHaveText('Copied');
});

for (const width of [390, 1280]) {
  test(`text at twice its size still fits a ${width}px window`, async ({ context, page }) => {
    await page.setViewportSize({ height: 900, width });
    const session = await context.newCDPSession(page);
    await session.send('Page.setFontSizes', { fontSizes: { fixed: 26, standard: 32 } });
    await page.goto('/');
    for (const question of await page.locator('summary').all()) {
      await question.click();
    }
    await expect(page.locator('#setup .intro')).toHaveCSS(
      'font-size',
      width > 530 ? '32px' : '30px',
    );
    expect(await horizontalOverflow(page)).toEqual([]);
  });
}
