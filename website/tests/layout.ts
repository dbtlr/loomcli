import type { Page } from '@playwright/test';

/** Names the visible elements in `root` that reach past the window's edges, and the page itself. */
export function horizontalOverflow(page: Page, root = 'body') {
  return page.evaluate((rootSelector) => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const outside = [...document.querySelectorAll(`${rootSelector} *`)]
      .filter((element) => element.closest('svg, .visually-hidden, .sr-only, pre') === null)
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && (box.left < -1 || box.right > clientWidth + 1);
      })
      .map((element) => `${element.tagName}: ${element.textContent.trim().slice(0, 40)}`);
    return scrollWidth > clientWidth ? [...outside, 'the page scrolls sideways'] : outside;
  }, root);
}
