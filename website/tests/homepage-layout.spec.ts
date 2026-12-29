import { expect, test } from '@playwright/test';

import { horizontalOverflow } from './layout.ts';

const widths = [320, 390, 530, 531, 768, 830, 831, 1060, 1440];

for (const width of widths) {
  test(`the homepage fits a ${width}px window with every answer open`, async ({ page }) => {
    await page.setViewportSize({ height: 900, width });
    await page.goto('/');
    await expect(page.locator('summary')).toHaveCount(6);
    for (const question of await page.locator('summary').all()) {
      await question.click();
    }
    for (const language of ['Rust', 'TypeScript']) {
      await page.getByText(language, { exact: true }).filter({ visible: true }).click();
      expect(await horizontalOverflow(page)).toEqual([]);
    }

    const small = await page.locator('header a, footer a, summary, button').evaluateAll((targets) =>
      targets
        .map((target) => ({ box: target.getBoundingClientRect(), name: target.textContent.trim() }))
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ name }) => name),
    );
    expect(small).toEqual([]);
  });
}

test('the ribbon stays clear of the panel on a phone', async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto('/');
  const panel = await page.locator('#setup').boundingBox();
  const ribbon = await page.getByTestId('ribbon').boundingBox();
  expect(ribbon?.y).toBeGreaterThan((panel?.y ?? 0) + (panel?.height ?? 0));
});

test('Getting started takes a tap above and below its text', async ({ page }) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.goto('/');
  const link = page.locator('#setup').getByRole('link', { name: 'Getting started' });
  await link.scrollIntoViewIfNeeded();
  const box = await link.boundingBox();
  await page.mouse.click((box?.x ?? 0) + 40, (box?.y ?? 0) - 10);
  await expect(page).toHaveURL('/typescript/getting-started/');
});
