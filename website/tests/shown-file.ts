import { expect, type Page } from '@playwright/test';

/** The text a reader copies from a code block, which has no final newline. */
export async function shownFile(page: Page, title: string) {
  const caption = page.locator('figcaption').getByText(title, { exact: true });
  const figure = page.locator('figure').filter({ has: caption });
  await expect(figure, title).toHaveCount(1);
  const lines = await figure.locator('.ec-line .code').allTextContents();
  // The site renders an empty line as a line break of its own.
  return lines.map((line) => line.replace(/^\n$/u, '')).join('\n');
}
