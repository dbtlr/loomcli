# Website design

This guide covers the homepage and the documentation pages. Read it before you change how a page looks. The values live in `src/styles/` and in the components, and a change to one changes this guide in the same pull request.

## Decided

- **Project language applies to the whole documentation site.** Show one selector. At 50rem and above it sits above the page list, even when the outline uses the compact bar. Below 50rem it sits beside “On this page” and stays out of the navigation drawer. Give the current language a mark and a name. In the menu, add a checkmark, heavier text and a tint to the selected row. Keyboard focus has its own outline. Keep the current page visually distinct from the language control.
- **Keep the reader in their language.** The homepage choice carries into Getting started. Only show available pages in the sidebar, article links, previous and next links, and search. Omit empty groups. Show the language once above search results and name it in the empty message. Keep the search field and Close visible as results scroll. [Language links](README.md#project-language) describe switching, bookmarks and the fallback.
- **Write the Guides for readers building their own app.** Show what Loom can do with short requests for behavior. Use the reader’s command and constraints. Leave framework conventions to the installed skill and project instructions. Skip fictional projects, walkthroughs of how to fill in a prompt, and quizzes. Explain consequences that affect callers, such as a change to the output a script receives.
- **Code is amber on the documentation pages and in every request.** Commands, file names, options and other words that a reader types or looks up use the code font and the amber colors below. Code never uses the link green, because it would look clickable. The answers under “Before you start” on the homepage are the one exception: code there keeps the color of the text.
- **A request box is a dark panel.** A request that a reader copies and sends to their coding agent sits on the homepage's indigo panel, in both themes. Commands that a reader runs, and files, stay in ordinary code blocks, so the two are easy to tell apart. A sample question that shows what someone could ask stays a quote.
- **Copying gives plain text.** A request box marks code for the eye only. The copied text has no backticks or other marks.
- **Code shows every character.** Font ligatures are off, so `--` is two hyphens. An option such as `--limit`, or a name of up to 28 characters, stays on one line. A longer one, such as a path, may break.

Write a request box with `src/components/RequestBox.astro`, and mark code in its text with backticks. Code in the text of a page needs only the usual Markdown backticks.

Give the phone selector, its menu options and the phone header’s search and menu buttons targets of at least 44px by 44px. Use 24px language marks in the desktop selector and 20px marks on phones and in the menu. The selector and menu borders are `#858a94` in light mode and `#757985` in dark mode. The open selector uses the link color for its border.

On paper, a request box has no fill and all code is dark, because browsers leave out backgrounds when they print.

| Use | Light theme | Dark theme |
| --- | --- | --- |
| Code in the text of a documentation page | `#744000` on `#fbeccd` | `#ffda95` on `#362c1c` |
| Request box | `#fffef9` on `#242043`, border `#3d3768` | `#fffef9` on `#242043`, border `#7166b5` |
| Code in a request box | `#ffda95`, no background | `#ffda95`, no background |

## Observed

These describe the site today. They are a starting point for new work, not rulings.

- **Type.** Onest for text and JetBrains Mono for code. Both ship with the site.
- **Layout.** The documentation pages extend Starlight’s navigation and search. The homepage has its own layout and breaks at 830px, 530px and 380px.
- **Links** in the text of a documentation page are green, `#00665c` in the light theme and `#a8ecd8` in the dark theme, and underlined.
- **Backgrounds.** Paper `#f9f8f3` in the light theme, and Starlight's near-black in the dark theme.
- **Focus** is a visible outline on every control.
- **Contrast.** Text meets WCAG 2.2 AA, 4.5 to 1, in both themes.
