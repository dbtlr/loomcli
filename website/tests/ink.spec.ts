import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { pages } from './pages.ts';
import { lowestContrast, themeControl, useTheme } from './theme.ts';

const guide = '/typescript/guides/build-with-an-agent/';
const recipe = '/typescript/cookbook/migrate-one-command/';
const text =
  ':is(h1, h2, h3, p, li, a, summary, strong, small, code, pre span, td, th, label span)';

/** Reads the colors of the first visible match for each selector. */
function colors(page: Page, selectors: string[], property = 'color') {
  return Promise.all(
    selectors.map((selector) =>
      page
        .locator(selector)
        .filter({ visible: true })
        .first()
        .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property),
    ),
  );
}

// The expected colors come from the tables in DESIGN.md. The request color is the approved Ink one.
test('the documentation pages wear Ink', async ({ page }) => {
  await useTheme(page, 'dark');
  await page.goto('/typescript/getting-started/');
  const code = '.expressive-code pre';
  const fills = ['body', 'header.header', '.sidebar-pane', '.sidebar [aria-current=page]', code];
  expect(await colors(page, fills, 'background-color')).toEqual([
    'rgb(25, 25, 41)',
    'rgb(32, 32, 52)',
    'rgb(21, 21, 35)',
    'rgb(32, 61, 65)',
    'rgb(17, 18, 30)',
  ]);
  const words = ['h1', 'main p', 'main p a, main li a', '.sidebar [aria-current=page]'];
  expect(await colors(page, words)).toEqual([
    'rgb(242, 240, 255)',
    'rgb(216, 216, 232)',
    'rgb(146, 225, 205)',
    'rgb(171, 241, 222)',
  ]);
  const lines = ['#docs-search', '[data-project-language] summary', code];
  expect(await colors(page, lines, 'border-bottom-color')).toEqual([
    'rgb(117, 121, 133)',
    'rgb(117, 121, 133)',
    'rgb(89, 90, 128)',
  ]);
  await page.goto(guide);
  const request = page.locator('.request-box').first();
  await expect(request).toHaveCSS('background-color', 'rgb(48, 44, 84)');
  await expect(request).toHaveCSS('border-top-color', 'rgb(136, 121, 203)');
});

test('the homepage wears Ink, with artwork that shows on it', async ({ page }) => {
  await useTheme(page, 'dark');
  await page.goto('/');
  expect(await colors(page, ['body', '#why', '#setup', '[data-copy]'], 'background-color')).toEqual(
    ['rgb(25, 25, 41)', 'rgb(21, 21, 35)', 'rgb(48, 44, 84)', 'rgb(168, 236, 216)'],
  );
  expect(await colors(page, ['h1', 'main p', '#why p', '[data-copy]'])).toEqual([
    'rgb(242, 240, 255)',
    'rgb(216, 216, 232)',
    'rgb(189, 173, 255)',
    'rgb(33, 32, 57)',
  ]);
  const ribbon = page.getByTestId('ribbon').locator('path').first();
  await expect(ribbon).toHaveCSS('stroke', 'rgb(222, 219, 255)');
  for (const mark of await page.locator('.mark').all()) {
    const fills = await mark
      .locator('path')
      .evaluateAll((all) => all.map((path) => getComputedStyle(path).fill));
    expect(fills).toEqual(['rgb(255, 119, 88)', 'rgb(222, 219, 255)', 'rgb(255, 119, 88)']);
  }
  await page.keyboard.press('Tab');
  await expect(page.locator('header a').first()).toHaveCSS('outline-color', 'rgb(189, 173, 255)');
});

for (const theme of ['light', 'dark'] as const) {
  test(`text on every page is easy to read in the ${theme} theme`, async ({ page }) => {
    test.slow();
    await useTheme(page, theme);
    for (const path of pages) {
      await page.goto(path);
      expect(await lowestContrast(page, text), path).toBeGreaterThanOrEqual(4.5);
    }
  });

  test(`the copied button and search stay easy to read in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.resolve();
    });
    await useTheme(page, theme);
    await page.goto('/');
    await page.locator('[data-copy]').click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await lowestContrast(page, '[data-copy]')).toBeGreaterThanOrEqual(4.5);
    await page.goto(guide);
    await page.locator('[data-project-language]:visible summary').click();
    expect(await lowestContrast(page, '.choices a')).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('link').first()).toBeVisible();
    await page.getByRole('dialog').getByRole('link').first().hover();
    const search = 'dialog :is(a, [role=status], button, input)';
    expect(await lowestContrast(page, search)).toBeGreaterThanOrEqual(4.5);
  });
}

for (const width of [390, 1280]) {
  test(`changing the theme moves nothing in the docs at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ height: 768, width });
    await page.goto(recipe);
    await page.evaluate(() => document.fonts.ready);
    if (width < 800) await page.getByRole('button', { name: 'Menu' }).click();
    const boxes = () =>
      page
        // The theme's icon changes shape inside a fixed box.
        .locator(':is(header, .sidebar, .right-sidebar, main) :not(svg, svg *)')
        .evaluateAll((all) =>
          all.map((element) => JSON.stringify(element.getBoundingClientRect())),
        );
    await themeControl(page).selectOption('light');
    const light = await boxes();
    await themeControl(page).selectOption('dark');
    expect(await boxes()).toEqual(light);
  });
}

test('the homepage prints the same from either theme', async ({ page }) => {
  await page.emulateMedia({ media: 'print' });
  await page.goto('/');
  const printed = () =>
    page.locator('body, body *').evaluateAll((all) =>
      all.map((element) => {
        const { backgroundColor, color, fill, stroke } = getComputedStyle(element);
        return [backgroundColor, color, fill, stroke].join(' ');
      }),
    );
  // The control is for screens, so its choice is set the way a saved one is.
  await expect(page.locator('header select')).toBeHidden();
  const looks = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((name) => localStorage.setItem('starlight-theme', name), theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    looks.push(await printed());
  }
  expect(looks[1]).toEqual(looks[0]);
});

for (const theme of ['light', 'dark'] as const) {
  test(`forced colors keep the marks and focus of the ${theme} theme visible`, async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await useTheme(page, theme);
    await page.goto('/');
    const mark = page.locator('header .mark');
    await expect(mark.locator('rect')).toBeVisible();
    await expect(mark.locator('path').nth(1)).toHaveCSS('fill', 'rgb(34, 32, 57)');
    await page.getByRole('link', { name: 'Set up' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('header label')).toHaveCSS('outline-style', 'solid');

    await page.goto(guide);
    // Resolve the system palette in the page instead of assuming particular high-contrast colors.
    const system = await page.evaluate(() => {
      const sample = document.createElement('span');
      sample.style.cssText =
        'background: SelectedItem; color: SelectedItemText; forced-color-adjust: none';
      document.body.append(sample);
      const { backgroundColor, color } = getComputedStyle(sample);
      sample.remove();
      return { backgroundColor, color };
    });
    const current = page.locator('.sidebar').getByRole('link', { name: 'Build with an agent' });
    await expect(current).toHaveCSS('background-color', system.backgroundColor);
    await expect(current).toHaveCSS('color', system.color);
    await expect(current).toHaveCSS('box-shadow', 'none');
  });
}
