import type { Page } from '@playwright/test';

/** Opens every page with this choice already saved. */
export function useTheme(page: Page, theme: 'dark' | 'light') {
  return page.addInitScript((name) => localStorage.setItem('starlight-theme', name), theme);
}

/** The theme control a reader can see. The docs keep a second one in the closed phone menu. */
export function themeControl(page: Page) {
  return page.getByRole('combobox', { name: 'Select theme' });
}

/** The lowest contrast between each element's text and the background behind it. */
export function lowestContrast(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((elements) => {
    // The browser runs this function on its own, so it can't use a helper from outside.
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    const channels = (color: string) => (color.match(/[\d.]+/gu) ?? []).map(Number);
    const luminance = (color: string) => {
      const [red = 0, green = 0, blue = 0] = channels(color).map((channel) => {
        const value = channel / 255;
        return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    // A translucent fill, such as the mark on an added line of code, shows what is behind it.
    const background = (element: Element | null): string => {
      if (element === null) return 'rgb(255, 255, 255)';
      const color = getComputedStyle(element).backgroundColor;
      const [red = 0, green = 0, blue = 0, alpha = 1] = channels(color);
      if (alpha === 1) return color;
      const behind = channels(background(element.parentElement));
      const blend = [red, green, blue].map(
        (channel, index) => channel * alpha + (behind[index] ?? 0) * (1 - alpha),
      );
      return `rgb(${blend.join(', ')})`;
    };
    return Math.min(
      ...elements.map((element) => {
        const pair = [getComputedStyle(element).color, background(element)].map(luminance);
        return (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05);
      }),
    );
  });
}
