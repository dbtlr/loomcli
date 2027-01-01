# Website design

This guide covers the homepage and the documentation pages. Read it before you change how a page looks. The values live in `src/styles/` and in the components, and a change to one changes this guide in the same pull request.

## Decided

- **Project language applies to the whole documentation site.** Show one selector. At 50rem and above it sits above the page list, even when the outline uses the compact bar. Below 50rem it sits beside “On this page” and stays out of the navigation drawer. Give the current language a mark and a name. In the menu, add a checkmark, heavier text and a tint to the selected row. Keyboard focus has its own outline. Keep the current page visually distinct from the language control.
- **Keep the reader in their language.** The homepage choice carries into Getting started. Only show available pages in the sidebar, article links, previous and next links, and search. Omit empty groups. Show the language once above search results and name it in the empty message. Keep the search field and Close visible as results scroll. [Language links](README.md#project-language) describe switching, bookmarks and the fallback.
- **One theme choice covers the whole site.** The homepage and the documentation pages share Light, Dark and Auto. On the homepage the control follows “Set up” and shows an icon, the current choice and an arrow. At 530px and below it is the icon alone, in a target of 44px by 44px, and keeps its name for screen readers. The documentation pages keep Starlight’s control in the header, or at the end of the navigation menu below 50rem. With forced colors, the control and its focus outline stay visible. [Theme](README.md#theme) describes saving, Auto and blocked storage.
- **The dark theme is Ink.** Pale text sits on a quiet indigo page. On the documentation pages, mint marks links in text, the current page and the current language. Those links stay underlined, and the current page has a mint stripe at the start of its row. Code in text stays amber, and code blocks sit in wells darker than the page.
- **Changing the theme moves nothing.** The navigation, the outline and the controls have the same size and spacing in both themes. Ink leaves the light colors and printed pages as they are.
- **Write the Guides for readers building their own app.** Show what Loom can do with short requests for behavior. Use the reader’s command and constraints. Leave framework conventions to the installed skill and project instructions. Skip fictional projects, walkthroughs of how to fill in a prompt, and quizzes. Explain consequences that affect callers, such as a change to the output a script receives.
- **Code is amber on the documentation pages and in every request.** Commands, file names, options and other words that a reader types or looks up use the code font and the amber colors below. Code never uses the link green, because it would look clickable. The answers under “Before you start” on the homepage are the one exception: code there keeps the color of the text.
- **A request box is a dark panel.** A request that a reader copies and sends to their coding agent sits on the homepage's indigo panel, in both themes. Commands that a reader runs, and files, stay in ordinary code blocks, so the two are easy to tell apart. A sample question that shows what someone could ask stays a quote.
- **Copying gives plain text.** A request box marks code for the eye only. The copied text has no backticks or other marks.
- **Code shows every character.** Font ligatures are off, so `--` is two hyphens. An option such as `--limit`, or a name of up to 28 characters, stays on one line. A longer one, such as a path, may break.

Write a request box with `src/components/RequestBox.astro`, and mark code in its text with backticks. Code in the text of a page needs only the usual Markdown backticks.

Give the phone selector, its menu options and the phone header’s search and menu buttons targets of at least 44px by 44px. Use 24px language marks in the desktop selector and 20px marks on phones and in the menu. The selector and menu borders are `#858a94` in light mode and `#757985` in dark mode. The open selector uses the link color for its border. In dark mode the desktop Search box has the same `#757985` border.

Ink uses these colors on both the homepage and the documentation pages, except where a row names one.

| Use in the dark theme | Color |
| --- | --- |
| Page | `#191929` |
| Documentation header and search window | `#202034` |
| Documentation sidebar, and the “Why Loom” band on the homepage | `#151523` |
| Headings | `#f2f0ff` |
| Text | `#d8d8e8` |
| Quiet text, such as the outline | `#b2b3ce` |
| Links in documentation text, and the stripe on the current page | `#92e1cd` |
| Current page and current language | `#abf1de` on `#203d41` |
| Code block | `#11121e`, border `#595a80`, title bar `#272840` |
| Dividing lines | `#393950` |
| Wordmark base, dark ribbon thread and mark on the homepage | `#dedbff`, with `#ff7758` for the red in the mark |
| Copy setup request on the homepage | `#212039` on `#a8ecd8` |
| Focus outline on the homepage, outside the setup panel | `#bdadff` |

On paper, a request box has no fill and all code is dark, because browsers leave out backgrounds when they print.

| Use | Light theme | Dark theme |
| --- | --- | --- |
| Code in the text of a documentation page | `#744000` on `#fbeccd` | `#ffda95` on `#362c1c` |
| Request box | `#fffef9` on `#242043`, border `#3d3768` | `#fffef9` on `#242043`, border `#7166b5` |
| Code in a request box | `#ffda95`, no background | `#ffda95`, no background |

### Cookbook

Group the directory by the task a reader wants to finish. Put **Output** first and **Adoption** second. Each row has an underlined task name, a short description of the outcome and a right arrow. The whole row opens one recipe.

Keep the project language selector, search, page outline and theme controls from the docs. In a recipe, show **All recipes** and the grouped tasks in the sidebar. On phones, put **All recipes** above the title as well. Mark only the current recipe. Returning to the directory brings the reader back to its row.

Put the tested release, language and **Markdown** link just below the title. Start with what callers get today, show the change, then check the result. Finish the short recipe with a question that links to the rule and an **Example** link. Give the reader a way back to the link they followed, including after a language switch. Keep the [link conventions](README.md#cookbook-links) the same on narrow screens.

Compare two labelled terminal transcripts. Keep the command and its output together and preserve each line, including the spaces that align table columns. Allow scrolling inside a code block when a line is too long. Stack the pair unless the article can fit two panels of at least 20.25rem each and a 0.875rem gap. Keep instructions to run a command and source files in the usual code blocks.

In the Markdown preview, wrap prose around whole option names. Let fenced code scroll horizontally so table columns stay aligned.

When an edition is unavailable, name the requested language and release. Offer the tested page and the directory in that language. Replace the grouped tasks in the navigation with the available release and a link to its directory. Leave every recipe unmarked.

## Observed

These describe the site today. They are a starting point for new work, not rulings.

- **Type.** Onest for text and JetBrains Mono for code. Both ship with the site.
- **Layout.** The documentation pages extend Starlight’s navigation and search. The homepage has its own layout and breaks at 830px, 530px and 380px.
- **Links** in the text of a documentation page are green, `#00665c` in the light theme and mint in the dark theme, and underlined.
- **Backgrounds.** Paper `#f9f8f3` in the light theme and indigo in the dark theme, on the homepage and the documentation pages.
- **Focus** is a visible outline on every control.
- **Contrast.** Text meets WCAG 2.2 AA, 4.5 to 1, in both themes.
