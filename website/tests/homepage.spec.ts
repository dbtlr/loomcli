import { expect, test } from '@playwright/test';

import { loomVersion } from '../src/loom-release.ts';

const requests = {
  Rust: `Set up Loom in this project. Create Cargo.toml if needed. If another program uses the name loom, run cargo install loomcli --bin cargo-loom. Otherwise run cargo install loomcli. Pin cli-version = "${loomVersion}" under [package.metadata.loom], or in a workspace under [workspace.metadata.loom] in the root Cargo.toml. Run cargo loom init --only skill --language rust --no-input. Document loom-rust and cargo loom in AGENTS.md. Keep the manifest, skills and AGENTS.md in Git. Preserve app code.`,
  TypeScript: `Set up Loom in this project. Create a named package.json if needed. Install and pin @loomcli/loom ${loomVersion} as an exact dev dependency. Run the local loom init --only skill --language typescript --no-input. Document loom-typescript and the local CLI in AGENTS.md. Keep the manifest, lockfile, skills and AGENTS.md in Git. Preserve app code.`,
};

test('a visitor switches language by keyboard and copies the request they can see', async ({
  context,
  page,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const setup = page.locator('#setup');
  const request = setup.getByText('Set up Loom in this project.').filter({ visible: true });
  const copied = () => page.evaluate(() => navigator.clipboard.readText());

  await expect(request).toHaveText(requests.TypeScript);
  await setup.getByRole('button', { name: 'Copy setup request' }).click();
  await expect(setup.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await copied()).toBe(requests.TypeScript);

  await setup.getByRole('radio', { name: 'TypeScript' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(setup.getByRole('radio', { name: 'Rust' })).toBeChecked();
  await expect(request).toHaveText(requests.Rust);
  await page.keyboard.press('Tab');
  await expect(setup.getByRole('button', { name: 'Copy setup request' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(setup.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await copied()).toBe(requests.Rust);

  await page.keyboard.press('Tab');
  await expect(setup.getByRole('link', { name: 'Getting started' })).toBeFocused();
});

test('a refused clipboard selects the request and says how to copy it', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    document.execCommand = () => false;
  });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Rust' }).press('Space');
  await page.getByRole('button', { name: 'Copy setup request' }).click();
  await expect(page.getByRole('button', { name: 'Text selected. Use Copy.' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Text selected. Use Copy.');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(requests.Rust);
});

test.describe('with JavaScript off', () => {
  test.use({ javaScriptEnabled: false });

  test('both requests show under their language names', async ({ page }) => {
    await page.goto('/');
    const setup = page.locator('#setup');
    for (const [language, request] of Object.entries(requests)) {
      await expect(setup.locator('strong', { hasText: language })).toBeVisible();
      await expect(setup.getByText(request)).toBeVisible();
    }
    await expect(setup.getByRole('button')).toHaveCount(0);
    await expect(setup.getByRole('radio')).toHaveCount(0);
  });
});

test('the header, questions and next step lead somewhere real', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Your agent builds the app. Loom handles the command line.',
  );
  await page.getByRole('link', { name: 'Why Loom' }).click();
  await expect(
    page.getByRole('heading', { name: 'Give your agent more room to focus on your app.' }),
  ).toBeInViewport();
  await page.getByRole('link', { name: 'Set up' }).click();
  await expect(page.getByRole('heading', { name: 'Set up your agent' })).toBeInViewport();

  const question = page.locator('summary', { hasText: 'Does Rust need a JavaScript runtime?' });
  await question.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Later runs use the cached copy.')).toBeVisible();

  await page.getByRole('link', { name: 'Getting started' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Getting started');
});
