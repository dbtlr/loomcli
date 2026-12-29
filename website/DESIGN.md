# Website design

This guide covers the homepage and the documentation pages. Read it before you change how a page looks. The values live in `src/styles/` and in the components, and a change to one changes this guide in the same pull request.

## Decided

- **Code is amber on every page.** Commands, file names, options and other words that a reader types or looks up use the code font and the amber colors below. Code never uses the link green, because it would look clickable.
- **A request box is a dark panel.** Text that a reader sends to their coding agent sits on the homepage's indigo panel, in both themes. Commands that a reader runs, and files, stay in ordinary code blocks, so the two are easy to tell apart.
- **Copying gives plain text.** A request box marks code for the eye only. The copied text has no backticks or other marks.
- **Code shows every character.** Font ligatures are off, so `--` is two hyphens. A name or an option such as `--limit` stays on one line.

Write a request box with `src/components/RequestBox.astro`, and mark code in its text with backticks. Code in the text of a page needs only the usual Markdown backticks.

| Use | Light theme | Dark theme |
| --- | --- | --- |
| Code in text | `#744000` on `#fbeccd` | `#ffda95` on `#362c1c` |
| Request box | `#fffef9` on `#242043`, border `#3d3768` | `#fffef9` on `#242043`, border `#7166b5` |
| Code in a request box | `#ffda95`, no background | `#ffda95`, no background |

## Observed

These describe the site today. They are a starting point for new work, not rulings.

- **Type.** Onest for text and JetBrains Mono for code. Both ship with the site.
- **Layout.** The documentation pages keep Starlight's own layout and change only fonts and colors. The homepage has its own layout and breaks at 830px, 530px and 380px.
- **Links** on the documentation pages are green, `#00665c` in the light theme and `#a8ecd8` in the dark theme, and underlined.
- **Backgrounds.** Paper `#f9f8f3` in the light theme, and Starlight's near-black in the dark theme.
- **Focus** is a visible outline on every control.
- **Contrast.** Text meets WCAG 2.2 AA, 4.5 to 1, in both themes.
