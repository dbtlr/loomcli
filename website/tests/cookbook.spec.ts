import { expect, test } from '@playwright/test';

const tasks = [
  ['keep-a-script-working', 'Keep a script working'],
  ['change-piped-output', 'Change the output for pipes'],
  ['select-fields', 'Select fields'],
  ['stream-json-lines', 'Stream JSON Lines'],
  ['migrate-one-command', 'Migrate one command'],
] as const;

for (const project of ['typescript', 'rust']) {
  const base = `/${project}/cookbook/`;
  test(`the ${project} directory links by task independently of grouping`, async ({ page }) => {
    await page.goto(base);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Cookbook');
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(['Output', 'Adoption']);
    for (const [slug, title] of tasks) {
      await expect(main.getByRole('link', { name: title, exact: true })).toHaveAttribute(
        'href',
        base + slug + '/',
      );
    }
  });
}

for (const project of ['typescript', 'rust']) {
  test(`the ${project} reader and plain Markdown give the same steps, transcripts and references`, async ({
    page,
    request,
  }) => {
    for (const [slug, title] of tasks) {
      const path = `/${project}/cookbook/${slug}`;
      const response = await request.get(path + '.md');
      expect(response.headers()['content-type']).toContain('text/markdown');
      const markdown = await response.text();
      expect(markdown).toContain('# ' + title + '\n');
      expect(markdown).toContain('0.23.0');
      await page.goto(path + '/');
      const main = page.getByRole('main');
      await expect(main.locator('h1')).toHaveText(title);
      await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute(
        'href',
        path + '.md',
      );
      const steps = await main.locator('h2').allTextContents();
      expect(steps).toHaveLength(3);
      for (const step of steps) expect(markdown).toContain('## ' + step);
      const outputs = await main.locator('.comparison figure pre').allTextContents();
      expect(outputs).toHaveLength(2);
      for (const output of outputs) expect(markdown).toContain(output.trim());
      for (const id of ['rule', 'example']) {
        const url = await main.locator('a#' + id).getAttribute('href');
        expect(url).toMatch(new RegExp('^/' + project + '/'));
        expect(markdown).toContain('](' + url + ')');
      }
      await main.getByRole('link', { name: 'Markdown', exact: true }).click();
      await expect(page.locator('main pre')).toHaveText(markdown);
      await expect(page.getByRole('link', { name: 'Plain Markdown' })).toHaveAttribute(
        'href',
        path + '.md',
      );
      await page.getByRole('link', { name: 'Back to ' + title }).click();
      await expect(page).toHaveURL(path + '/#markdown');
    }
  });
}
test('an unavailable edition offers working recovery without marking a current recipe', async ({
  page,
}) => {
  const path = '/rust/cookbook/keep-a-script-working/';
  await page.goto(path + '?edition=0.22.0');
  await expect(page.locator('main h1')).toHaveText('This edition is unavailable');
  await expect(page.locator('main')).toContainText('0.22.0');
  await expect(page.locator('nav.sidebar a[aria-current=page]:visible')).toHaveCount(0);
  await expect(page.locator('nav.sidebar')).toContainText('Available in 0.23.0');
  await page.getByRole('button', { name: 'Search', exact: true }).waitFor();
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page).toHaveURL('/typescript/cookbook/keep-a-script-working/?edition=0.22.0');
  await page
    .locator('main')
    .getByRole('link', { name: /0.23.0/ })
    .click();
  await expect(page).toHaveURL('/typescript/cookbook/keep-a-script-working/');
  await expect(page.locator('main h1')).toHaveText('Keep a script working');
});
test('a matching edition survives moving from adoption to output and back on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  const base = '/rust/cookbook/';
  const query = '?edition=0.23.0';
  await page.goto(base + query);
  await page.locator('main').getByRole('link', { name: 'Migrate one command' }).click();
  await expect(page).toHaveURL(base + 'migrate-one-command/' + query);
  await page.locator('main').getByRole('link', { name: 'All recipes' }).click();
  await expect(page).toHaveURL(base + query + '#migrate-one-command');
  await expect(page.locator('#migrate-one-command')).toBeInViewport();
  await page.locator('main').getByRole('link', { name: 'Select fields' }).click();
  await page.locator('main a#markdown').click();
  await expect(page).toHaveURL(base + 'select-fields/markdown/' + query);
  await page.getByRole('link', { name: 'Back to Select fields' }).click();
  await expect(page).toHaveURL(base + 'select-fields/' + query + '#markdown');
  await expect(page.locator('main a#markdown')).toBeInViewport();
});
test('a shared answer returns to the question in the chosen language, without inventing a referrer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 750 });
  const answer = '/plugins/format/?from=keep-a-script-working#will-adding-json-break-my-script';
  await page.goto('/typescript/cookbook/keep-a-script-working/');
  await page.locator('main #rule').click();
  await expect(page).toHaveURL('/typescript' + answer);
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'Rust', exact: true }).click();
  await expect(page).toHaveURL('/rust' + answer);
  await page.getByRole('link', { name: 'Back to Keep a script working' }).click();
  await expect(page).toHaveURL('/rust/cookbook/keep-a-script-working/#rule');
  await expect(page.locator('main #rule')).toBeInViewport();
  await page.goto('/rust/plugins/format/#will-adding-json-break-my-script');
  await expect(page.getByRole('link', { name: /Back to Keep/ })).toHaveCount(0);
});

test('each example displays the tested sources and returns to its recipe', async ({ page }) => {
  for (const project of ['typescript', 'rust']) {
    for (const [slug, title] of tasks) {
      const path = `/${project}/cookbook/${slug}/`;
      await page.goto(path);
      await page.locator('main #example').click();
      await expect(page).toHaveURL(path + 'example/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(
        page
          .locator('main pre[data-language="' + (project === 'rust' ? 'rust' : 'ts') + '"]')
          .first(),
      ).toBeVisible();
      await page.getByRole('link', { name: 'Back to ' + title }).click();
      await expect(page).toHaveURL(path + '#example');
      await expect(page.locator('main #example')).toBeInViewport();
    }
  }
});
// These were links into the original pages before their worked examples moved.
const originalSections = {
  'keep-a-script-working': [
    'before-you-start',
    'save-what-the-script-gets-today',
    'add-formatter',
    'compare-the-output',
    'read-the-json',
    'leave-the-piped-view-alone',
  ],
  'migrate-one-command': [
    'before-you-copy-the-example',
    'save-what-callers-get-today',
    'move-the-command',
    'compare-every-call',
    'check-the-new-output',
    'differences-that-remain',
  ],
};
for (const javaScriptEnabled of [true, false]) {
  test.describe(`original bookmarks with JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, () => {
    test.use({ javaScriptEnabled });
    test('all twelve saved sections lead to their worked examples', async ({ page }) => {
      test.slow();
      for (const [slug, ids] of Object.entries(originalSections)) {
        const recipe = '/typescript/cookbook/' + slug + '/';
        for (const id of ids) {
          await page.goto(recipe + '#' + id);
          const target = recipe + 'example/#' + id;
          if (!javaScriptEnabled) {
            const link = page.locator('a#' + id);
            await expect(link).toBeInViewport();
            await expect(link).toHaveAttribute('href', target);
            await link.click();
          }
          await expect(page).toHaveURL(target);
          await expect(page.locator('h2#' + id)).toBeInViewport();
        }
      }
    });
  });
}

test('recovering a rule restores its section and only a recognized recipe return', async ({
  page,
}) => {
  const path = '/rust/plugins/format/';
  const hash = '#will-adding-json-break-my-script';
  const recipe = 'keep-a-script-working';
  for (const from of [recipe, 'unknown', 'migrate-one-command']) {
    await page.goto(path + '?from=' + from + '&edition=0.22.0' + hash);
    const notice = page.locator('main .unavailable');
    await expect(notice.getByRole('link', { name: 'All recipes' })).toHaveAttribute(
      'href',
      '/rust/cookbook/',
    );
    await notice.getByRole('link', { name: /Read the Rust page/ }).click();
    await expect(page).toHaveURL(path + (from === recipe ? '?from=' + recipe : '') + hash);
    await expect(page.locator(hash)).toBeInViewport();
    if (from === recipe) {
      await page.getByRole('link', { name: 'Back to Keep a script working' }).click();
      await expect(page).toHaveURL('/rust/cookbook/' + recipe + '/#rule');
      await expect(page.locator('main #rule')).toBeInViewport();
    } else {
      await expect(page.locator('[data-recipe-return]')).not.toBeVisible();
    }
  }
});

test('switching language before recovery keeps only a shared heading', async ({ page }) => {
  const path = '/plugins/format/?from=stream-json-lines';
  const edition = '&edition=0.22.0';
  const shared = '#what-if-the-stream-stops-early';
  for (const hash of [shared, '#unknown']) {
    await page.goto('/rust' + path + edition + hash);
    await page.locator('details[data-project-language]:visible summary').click();
    await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
    const section = hash === shared ? shared : '';
    await expect(page).toHaveURL('/typescript' + path + edition + section);
    await page.getByRole('link', { name: /Read the TypeScript page/ }).click();
    await expect(page).toHaveURL('/typescript' + path + section);
    if (section) await expect(page.locator(section)).toBeInViewport();
  }
});

test('search carries a matching edition only to Cookbook pages and their rules', async ({
  page,
}) => {
  for (const edition of ['0.23.0', '0.22.0']) {
    await page.goto('/rust/plugins/format/?from=select-fields&edition=' + edition);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const results = page.getByRole('dialog');
    const query = edition === '0.23.0' ? '?edition=' + edition : '';
    await expect(results.getByRole('link', { name: 'Getting started' })).toHaveJSProperty(
      'search',
      '',
    );
    await expect(results.getByRole('link', { name: 'Formatter', exact: true })).toHaveJSProperty(
      'search',
      query,
    );
    await results.getByRole('link', { name: 'Select fields', exact: true }).click();
    await expect(page).toHaveURL('/rust/cookbook/select-fields/' + query);
  }
});

test('the unavailable view keeps the phone selector and a working route back in the other language', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto('/rust/cookbook/select-fields/markdown/?edition=0.22.0');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This edition is unavailable');
  const picker = page.locator('details[data-project-language]:visible summary');
  await expect(picker).toHaveCount(1);
  await picker.click();
  await page.getByRole('link', { name: 'TypeScript', exact: true }).click();
  await expect(page).toHaveURL('/typescript/cookbook/select-fields/markdown/?edition=0.22.0');
  await page.locator('main').getByRole('link', { name: 'All recipes' }).click();
  await expect(page).toHaveURL('/typescript/cookbook/');
});

test('transcripts preserve JSON lines beside the outline and stack on a tablet', async ({
  page,
}) => {
  for (const width of [320, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/rust/cookbook/select-fields/');
    await page.evaluate(() => document.fonts.ready);
    const panels = await page.locator('main .comparison figure pre').evaluateAll((nodes) =>
      nodes.map((node) => ({
        y: node.getBoundingClientRect().top,
        scroll: node.scrollWidth - node.clientWidth,
        lines: node.textContent.trim().split('\n').length,
        height: Math.round(
          (node.clientHeight -
            parseFloat(getComputedStyle(node).paddingTop) -
            parseFloat(getComputedStyle(node).paddingBottom)) /
            parseFloat(getComputedStyle(node).lineHeight),
        ),
      })),
    );
    expect(panels).toHaveLength(2);
    expect(panels[0]?.y === panels[1]?.y).toBe(width === 1280);
    for (const panel of panels) {
      expect(panel.height).toBe(panel.lines);
      expect(panel.scroll).toBeLessThanOrEqual(1);
    }
  }
});

test('the pipe recipe saves output, errors and status before adding Formatter', async ({
  page,
  request,
}) => {
  for (const language of ['typescript', 'rust']) {
    const base = '/' + language + '/cookbook/keep-a-script-working';
    await page.goto(base + '/');
    const save = page.locator('main pre[data-language=sh]');
    await expect(save).toContainText('items > out.txt 2> err.txt');
    await expect(save).toContainText('echo $? > status.txt');
    expect(await (await request.get(base + '.md')).text()).toContain(
      (await save.innerText()).trim(),
    );
  }
});

test.describe('static Cookbook links', () => {
  test.use({ javaScriptEnabled: false });
  test('a direct Rust recipe can reach the example, Markdown file and rule without a script', async ({
    page,
  }) => {
    const path = '/rust/cookbook/stream-json-lines/';
    await page.goto(path);
    await page.locator('main #example').click();
    await page.getByRole('link', { name: 'Back to Stream JSON Lines' }).click();
    await expect(page).toHaveURL(path + '#example');
    await page.locator('main #markdown').click();
    await expect(page.getByRole('link', { name: 'Plain Markdown' })).toHaveAttribute(
      'href',
      path.slice(0, -1) + '.md',
    );
    await page.goBack();
    await page.locator('main #rule').click();
    await expect(page.locator('#what-if-the-stream-stops-early')).toBeInViewport();
    await expect(page.locator('[data-recipe-return]')).not.toBeVisible();
  });
});

for (const [width, height, source, destination] of [
  [390, 740, 'typescript', 'rust'],
  [1440, 900, 'rust', 'typescript'],
  [1280, 800, 'typescript', 'rust'],
] as const) {
  test(`all five rule answers keep the recipe, edition and section at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    for (const [slug, title] of tasks) {
      await page.goto('/' + source + '/cookbook/' + slug + '/?edition=0.23.0');
      const rule = page.locator('main #rule');
      const anchor = await rule.evaluate((link: HTMLAnchorElement) => link.hash);
      await rule.click();
      await expect(page.locator(anchor)).toBeInViewport();
      await page.locator('details[data-project-language]:visible summary').click();
      await page
        .locator('details[data-project-language]:visible a[data-language="' + destination + '"]')
        .click();
      await expect(page).toHaveURL(
        (url) => url.pathname.startsWith('/' + destination + '/') && url.hash === anchor,
      );
      await expect(page.locator(anchor)).toBeInViewport();
      await page.getByRole('link', { name: 'Back to ' + title }).click();
      await expect(page).toHaveURL(
        '/' + destination + '/cookbook/' + slug + '/?edition=0.23.0#rule',
      );
      await expect(rule).toBeInViewport();
    }
  });
}

test('links within Formatter keep the way back without changing the plain sidebar link', async ({
  page,
}) => {
  const path = '/typescript/cookbook/keep-a-script-working/?edition=0.23.0';
  for (const name of ['Formatter adds an option', 'how to make JSON the default for a pipe']) {
    await page.goto(path);
    await page.locator('main #rule').click();
    await page.getByRole('main').getByRole('link', { name, exact: true }).click();
    await expect(
      page.locator('nav.sidebar').getByRole('link', { name: 'Formatter', exact: true }),
    ).toHaveAttribute(
      'href',
      new URL('/typescript/plugins/format/?edition=0.23.0', page.url()).href,
    );
    await page.getByRole('link', { name: 'Back to Keep a script working' }).click();
    await expect(page).toHaveURL(path + '#rule');
  }
});

test('unavailable editions use the same recovery link colour in both places', async ({ page }) => {
  await page.goto('/rust/cookbook/select-fields/?edition=0.22.0');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    const link = page.locator('main .unavailable a').first();
    await expect(link).toBeVisible();
    await expect(page.locator('nav.sidebar .recovery a')).toHaveCSS(
      'color',
      await link.evaluate((el) => getComputedStyle(el).color),
    );
  }
});

test('the streaming example marks the failure name and package as code', async ({ page }) => {
  await page.goto('/typescript/cookbook/stream-json-lines/example/');
  const names = await page.locator('main p code').allTextContents();
  expect(names).toEqual(expect.arrayContaining(['FatalError', '@loomcli/core']));
});

test('the Rust release on the site agrees with every direct Loom crate pin', async () => {
  const { readFile } = await import('node:fs/promises');
  const { rustVersion } = await import('../src/loom-release.ts');
  const text = await readFile(new URL('../examples/rust/Cargo.toml', import.meta.url), 'utf8');
  const pins = [...text.matchAll(/^loomcli-\S+ = (?:\{ version = )?"=([^"]+)"/gmu)];
  expect(pins.map((pin) => pin[1])).toEqual([rustVersion, rustVersion, rustVersion, rustVersion]);
});

test('a rule with a different recipe in the URL does not invent a route back', async ({ page }) => {
  await page.goto('/rust/reference/command-routing/?from=select-fields');
  await expect(page.locator('[data-recipe-return]')).not.toBeVisible();
});

test('switching between examples drops a section that only one language has', async ({ page }) => {
  await page.goto('/typescript/cookbook/keep-a-script-working/example/#compare-the-output');
  await page.locator('details[data-project-language]:visible summary').click();
  await page.getByRole('link', { name: 'Rust', exact: true }).click();
  await expect(page).toHaveURL('/rust/cookbook/keep-a-script-working/example/');
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport();
});
