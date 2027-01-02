import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { themeControl } from './theme.ts';

const sitePages = [
  '/',
  '/typescript/getting-started/',
  '/rust/guides/build-with-an-agent/',
  '/missing/',
];

/** What the reader sees: the page's own colors, and the choice the control shows. */
async function expectTheme(page: Page, theme: 'dark' | 'light', choice: string) {
  await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
  await expect(themeControl(page)).toHaveValue(choice);
}

test('one choice covers the homepage, both languages and the 404 page', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  for (const [from, choice] of [
    ['/', 'dark'],
    ['/rust/getting-started/', 'light'],
    ['/missing/', 'dark'],
  ] as const) {
    await page.goto(from);
    await themeControl(page).selectOption(choice);
    await expectTheme(page, choice, choice);
    await expect(page).toHaveURL(from);
    for (const path of sitePages) {
      await page.goto(path);
      await expectTheme(page, choice, choice);
    }
    await page.reload();
    await expectTheme(page, choice, choice);
  }
});

test('a keyboard reaches the homepage control after Set up and changes the theme', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.getByRole('link', { name: 'Set up' }).focus();
  await page.keyboard.press('Tab');
  await expect(themeControl(page)).toBeFocused();
  await page.keyboard.press('d');
  await expectTheme(page, 'dark', 'dark');
});

for (const path of ['/', '/typescript/getting-started/']) {
  test(`Auto follows the system on ${path} while the page is open`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(path);
    await expectTheme(page, 'dark', 'auto');
    await page.emulateMedia({ colorScheme: 'light' });
    await expectTheme(page, 'light', 'auto');

    await themeControl(page).selectOption('dark');
    await expectTheme(page, 'dark', 'dark');
    await themeControl(page).selectOption('auto');
    await expectTheme(page, 'light', 'auto');
    expect(await page.evaluate(() => localStorage.getItem('starlight-theme'))).toBe('');
    await page.reload();
    await expectTheme(page, 'light', 'auto');
  });

  test(`no frame of ${path} shows another theme before the saved one`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.addInitScript(() => {
      localStorage.setItem('starlight-theme', 'dark');
      const frames = new Set<string>();
      Object.assign(window, { themeFrames: frames });
      const record = () => {
        const controls = document.querySelectorAll<HTMLSelectElement>('label select');
        const { colorScheme } = getComputedStyle(document.documentElement);
        frames.add([colorScheme, ...Array.from(controls, ({ value }) => value)].join(' '));
        requestAnimationFrame(record);
      };
      requestAnimationFrame(record);
    });
    await page.goto(path);
    await expectTheme(page, 'dark', 'dark');
    const frames = await page.evaluate(() => [
      ...(window as unknown as { themeFrames: Set<string> }).themeFrames,
    ]);
    expect(frames.filter((frame) => !/^dark( dark)*$/u.test(frame))).toEqual([]);
  });

  test(`blocked storage leaves ${path} on Auto, and the control still works`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', ({ message }) => errors.push(message));
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('', 'SecurityError');
        },
      });
    });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(path);
    await expectTheme(page, 'light', 'auto');
    await themeControl(page).selectOption('dark');
    await expectTheme(page, 'dark', 'dark');
    await themeControl(page).selectOption('auto');
    await expectTheme(page, 'light', 'auto');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectTheme(page, 'dark', 'auto');
    expect(errors).toEqual([]);
  });

  test(`${path} keeps a choice it can't save until the page reloads`, async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('starlight-theme', 'dark');
      Storage.prototype.setItem = () => {
        throw new DOMException('', 'QuotaExceededError');
      };
    });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(path);
    await expectTheme(page, 'dark', 'dark');
    await themeControl(page).selectOption('auto');
    await expectTheme(page, 'light', 'auto');
    // The saved choice is still Dark. A system change must not bring it back.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    await expectTheme(page, 'light', 'auto');
    await themeControl(page).selectOption('light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectTheme(page, 'light', 'light');
  });

  test(`Back to ${path} shows the choice made on a later page`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(path);
    await themeControl(page).selectOption('light');
    await page.goto('/rust/guides/build-with-an-agent/');
    await themeControl(page).selectOption('dark');
    await page.goBack();
    await expect(page).toHaveURL(path);
    await expectTheme(page, 'dark', 'dark');

    // Playwright turns off the back-forward cache, so this stands in for a page restored from it.
    await page.evaluate(() => {
      localStorage.setItem('starlight-theme', 'light');
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await expectTheme(page, 'light', 'light');
  });
}

test('the phone menu holds the same control, and switching language keeps the theme', async ({
  page,
}) => {
  await page.setViewportSize({ height: 844, width: 390 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/rust/getting-started/#check-the-result');
  await page.getByRole('button', { name: 'Menu' }).click();
  await themeControl(page).selectOption('dark');
  await expectTheme(page, 'dark', 'dark');
  await expect(page).toHaveURL('/rust/getting-started/#check-the-result');
  await page.keyboard.press('Escape');
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

for (const width of [320, 390, 530, 531, 1280]) {
  test(`changing the theme moves nothing in the homepage header at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 844, width });
    await page.goto('/');
    const boxes = () =>
      page
        .locator('header > *')
        .evaluateAll((all) => all.map((element) => element.getBoundingClientRect().toJSON()));
    await page.evaluate(() => document.fonts.ready);
    await themeControl(page).selectOption('light');
    const light = await boxes();
    for (const choice of ['dark', 'auto']) {
      await themeControl(page).selectOption(choice);
      expect(await boxes()).toEqual(light);
    }
    const control = await themeControl(page).boundingBox();
    expect(control?.height).toBeGreaterThanOrEqual(44);
    if (width <= 530) expect([control?.width, control?.height]).toEqual([44, 44]);
    else expect(control?.width).toBeGreaterThan(70);
  });
}

test.describe('with JavaScript off', () => {
  test.use({ javaScriptEnabled: false });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the homepage is light and the docs are dark on a ${colorScheme} system`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(249, 248, 243)');
      await expect(page.getByRole('combobox')).toHaveCount(0);
      for (const path of sitePages.slice(1)) {
        await page.goto(path);
        await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
        await expect(themeControl(page)).toHaveCount(0);
      }
    });
  }
});
