import { expect, test } from '@playwright/test';

test('the homepage links to the chosen setup and remembers the choice', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Rust' }).press('Space');
  const setup = page.getByRole('link', { name: 'Getting started', exact: true });
  await expect(setup).toHaveAttribute('href', '/rust/getting-started/');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Rust' })).toBeChecked();
  await setup.click();
  await expect(page).toHaveURL('/rust/getting-started/');
  await expect(page.locator('main')).toContainText('cargo loom');
  await expect(page.locator('main')).not.toContainText('package.json');
  await page.goto('/typescript/getting-started/');
  await expect(page.locator('main')).toContainText('package.json');
  await expect(page.locator('main')).not.toContainText('cargo loom');
  await page.goto('/');
  await expect(page.getByRole('radio', { name: 'Rust' })).toBeChecked();
});

test('Build with an agent links only to pages in the current language', async ({ page }) => {
  for (const language of ['rust', 'typescript']) {
    await page.goto(`/${language}/getting-started/`);
    await page.locator('main a[rel=next]').click();
    await expect(page).toHaveURL(`/${language}/guides/build-with-an-agent/`);
    await expect(page.locator('h1')).toHaveText('Build with an agent');
    await expect(page.locator('[data-request]').first()).toHaveText(
      'Add a new command that [describe what the command does]. Once done, show me how to run the command myself.',
    );
    await expect(page.getByRole('main').getByText('set up Loom', { exact: true })).toHaveAttribute(
      'href',
      `/${language}/getting-started/`,
    );
    const reference = language === 'rust' ? 'rust/docs/guide/agents.md#mcp' : 'docs/plugins/mcp.md';
    await expect(page.getByRole('link', { name: 'MCP plugin', exact: true })).toHaveAttribute(
      'href',
      `https://github.com/dbtlr/loomcli/blob/main/${reference}`,
    );
    for (const section of [
      'describe-your-command',
      'refine-the-behavior',
      'make-commands-available-to-other-agents',
    ]) {
      await expect(page.locator(`main a[href="#${section}"]`)).toHaveCount(1);
    }
    await expect(
      page.getByRole('main').getByRole('link', { name: 'Keep a script working' }),
    ).toHaveAttribute('href', `/${language}/cookbook/keep-a-script-working/`);
    await expect(page.locator('a[rel=next]')).toHaveAttribute(
      'href',
      `/${language}/guides/move-one-command/`,
    );
    await expect(page.locator('nav.sidebar')).toContainText('Cookbook');
  }
});

for (const width of [320, 768, 800, 1024, 1280]) {
  test(`the language selector keeps the topic and section at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 750 });
    await page.goto('/rust/getting-started/#check-the-result');
    const summary = page.locator('details[data-project-language]:visible summary');
    await expect(summary).toHaveCount(1);
    await expect(summary).toContainText('Rust');
    await summary.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/typescript/getting-started/#check-the-result');
    await expect(page.locator('#check-the-result')).toBeInViewport();
    await page.goto('/typescript/guides/move-one-command/#compare-existing-calls');
    await summary.click();
    await page.getByRole('link', { name: 'Rust', exact: true }).click();
    await expect(page).toHaveURL('/rust/guides/move-one-command/#compare-existing-calls');
    await page.goBack();
    await expect(page).toHaveURL('/typescript/guides/move-one-command/#compare-existing-calls');
    await page.goto('/');
    await expect(page.getByRole('radio', { name: 'Rust' })).toBeChecked();
  });
}

test.describe('static links', () => {
  test.use({ javaScriptEnabled: false });
  test('static links work without JavaScript', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Getting started with Rust' }).click();
    await expect(page).toHaveURL('/rust/getting-started/');
    await page.locator('details[data-project-language]:visible summary').click();
    await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
    await expect(page).toHaveURL('/typescript/getting-started/');
  });
});

test('search scopes the index and its empty state to the page language', async ({ page }) => {
  await page.goto('/rust/getting-started/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const query = dialog.getByRole('searchbox');
  await expect(dialog.getByRole('link')).toHaveCount(12);
  await expect(dialog).toContainText('Results for Rust');
  await query.fill('Formatter');
  await expect(dialog.getByRole('link', { name: 'Formatter', exact: true })).toHaveAttribute(
    'href',
    '/rust/plugins/format/',
  );
  await query.fill('xyznosuchrecipe');
  await expect(dialog).toContainText('No matches in Rust');
  await query.fill('agent');
  await dialog.getByRole('link', { name: 'Build with an agent' }).click();
  await expect(page).toHaveURL('/rust/guides/build-with-an-agent/');
  await page.goto('/typescript/getting-started/');
  await page.keyboard.press('Control+k');
  await expect(dialog.getByRole('link')).toHaveCount(12);
  await query.fill('Formatter');
  await dialog.getByRole('link', { name: 'Formatter', exact: true }).click();
  await expect(page).toHaveURL('/typescript/plugins/format/');
});

for (const [title, slug, recipe, request] of [
  [
    'Move one command to Loom',
    'move-one-command',
    'migrate-one-command',
    'Move [command name] to Loom. Keep existing calls working and show me what changed.',
  ],
  [
    'Add JSON output',
    'add-json-output',
    'keep-a-script-working',
    'Add JSON output to [command name]. Keep the default output the same and show me how to request JSON.',
  ],
] as const) {
  test(`Rust readers can find ${title} and follow its links`, async ({ page }) => {
    await page.goto('/rust/getting-started/');
    const guide = `/rust/guides/${slug}/`;
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: title, exact: true })).toHaveAttribute(
      'href',
      guide,
    );
    await expect(
      page.locator('nav.sidebar').getByRole('link', { name: title, exact: true }),
    ).toHaveAttribute('href', guide);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('searchbox').fill(title);
    await dialog.getByRole('link', { name: title, exact: true }).click();
    await expect(page).toHaveURL(guide);
    await expect(main.locator('[data-request]')).toHaveText(request);
    await expect(
      main.locator('.sl-markdown-content a[href="/rust/getting-started/"]'),
    ).toBeVisible();
    await expect(main.locator(`a[href="/rust/cookbook/${recipe}/"]`)).toBeVisible();
    if (slug === 'add-json-output') {
      await expect(main.getByRole('link', { name: 'Formatter plugin' })).toHaveAttribute(
        'href',
        '/rust/plugins/format/#will-adding-json-break-my-script',
      );
    }
    await page.locator('details[data-project-language]:visible summary').click();
    await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
    await expect(page).toHaveURL(`/typescript/guides/${slug}/`);
    await expect(main.locator('[data-request]')).toHaveText(request);
  });
}

test('404 search prefers a URL prefix, then the explicit choice', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Rust' }).press('Space');
  for (const [path, language] of [
    ['/missing/', 'Rust'],
    ['/typescript/missing/', 'TypeScript'],
    ['/typescript', 'TypeScript'],
  ] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText(`Results for ${language}`);
  }
});

test('language links work when preference storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('storage disabled');
      },
    });
  });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Rust' }).press('Space');
  await page.getByRole('link', { name: 'Getting started', exact: true }).click();
  await expect(page).toHaveURL('/rust/getting-started/');
  await page.getByRole('main').getByText('Build with an agent', { exact: true }).first().click();
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page).toHaveURL('/typescript/guides/build-with-an-agent/');
});

test('the search field stays visible while scrolling the results', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/typescript/getting-started/');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link')).toHaveCount(12);
  await dialog.getByRole('link').last().scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('searchbox')).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
});

test('a shared section stays in view after scrolling and changing language', async ({ page }) => {
  await page.goto('/rust/getting-started/');
  await page.locator('#check-the-result').scrollIntoViewIfNeeded();
  await page.locator('#check-the-result').evaluate((el) => el.scrollIntoView());
  await expect(page.locator('starlight-toc a[aria-current=true]')).toHaveAttribute(
    'href',
    '#check-the-result',
  );
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page).toHaveURL('/typescript/getting-started/#check-the-result');
});

for (const [initial, chosen] of [
  ['rust', 'typescript'],
  ['typescript', 'rust'],
] as const) {
  test(`Back to the homepage keeps the ${chosen} request, clipboard and setup link together`, async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.locator(`input[value="${initial}"]`).press('Space');
    const next = page.getByRole('link', { name: 'Getting started', exact: true });
    await next.click();
    await expect(page).toHaveURL(`/${initial}/getting-started/`);
    await page.locator('details[data-project-language]:visible summary').click();
    await page
      .locator(`details[data-project-language]:visible a[data-language="${chosen}"]`)
      .click();
    await expect(page).toHaveURL(`/${chosen}/getting-started/`);
    await page.goBack();
    await page.goBack();
    await expect(page.locator(`input[value="${chosen}"]`)).toBeChecked();
    await expect(next).toHaveAttribute('href', `/${chosen}/getting-started/`);
    const request = page.locator(`[data-language="${chosen}"] [data-request]`);
    await expect(request).toBeVisible();
    await page.getByRole('button', { name: 'Copy setup request' }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(await request.innerText());
  });
}

test('switching at the top ignores the fragment from an earlier section', async ({ page }) => {
  await page.goto('/rust/getting-started/#check-the-result');
  await expect(page.locator('#check-the-result')).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('starlight-toc a[aria-current=true]')).toHaveAttribute('href', '#_top');
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page).toHaveURL('/typescript/getting-started/');
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
});
