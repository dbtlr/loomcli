# Loom website

The Loom website includes the homepage, Getting started, a Guide, a Cookbook recipe and the Formatter reference. [Astro](https://astro.build) and [Starlight](https://starlight.astro.build) build the static site in `dist/`.

This directory is its own pnpm workspace with its own lockfile. It builds without the packages in `typescript/` or `rust/`, and they don't depend on it. It reads the logo and icon from [`brand/`](../brand).

## Run it

You need Node.js 24 or later and pnpm 12.21.0. Run every command from `website/`.

```sh
pnpm install --frozen-lockfile
pnpm dev       # local development, on http://127.0.0.1:4321
pnpm build     # the production site, in dist/
pnpm preview   # serve dist/ locally
```

When a coding agent starts `pnpm dev` or `pnpm preview`, Astro runs the server in the background. Stop it with `pnpm exec astro dev stop` or `pnpm exec astro preview stop`.

## Check a change

```sh
pnpm check     # types, lint and formatting
pnpm fix       # apply lint and formatting fixes
pnpm test      # build, then test the built pages in Chromium
```

The first time, install the test browser with `pnpm exec playwright install chromium`. The tests serve the site on `127.0.0.1:4327`. Set `LOOM_WEBSITE_TEST_PORT` to use another port.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/loom-release.ts` | The CLI version for setup and the TypeScript library version for the examples |
| `src/setup-requests.ts` | The setup request for each language, which both pages show |
| `src/pages/index.astro`, `src/components/home/` | The homepage |
| `src/content/docs/` | The documentation pages, on Starlight's own layout |
| `src/formatter-markdown.ts` | The Markdown files built from the Formatter page |
| `examples/formatter/` | The example app before and after Formatter, and with JSON as the piped view |
| `src/styles/` | Shared homepage rules, and Loom's fonts and colors for Starlight |

## Read the Formatter answer as Markdown

The Guide and Cookbook link to the same answer about adding JSON without changing what an existing script reads. The Formatter page owns that explanation.

| What to read | Path in the built site |
| --- | --- |
| Formatter in the browser | `/plugins/format/` |
| Will adding JSON break my script? | `/plugins/format/#will-adding-json-break-my-script` |
| The full page as Markdown | `/plugins/format.md` |
| Just the answer as Markdown | `/plugins/format/will-adding-json-break-my-script.md` |

The build renders the HTML and both Markdown files from the same source. A reader can fetch either Markdown file directly, without running JavaScript. Keep the tested language and version, the starting result and view, and the effect of `--format json` on one call in the answer itself. Include the warning that changing the piped view also changes what scripts receive through file redirects and captured runs.

## Move the site to a new Loom release

The [CLI and TypeScript libraries release independently](../docs/maintaining/release-workflow.md#release-units). Update only the release that changed.

1. For a CLI release, wait for the npm package, Cargo launcher and GitHub release. Change `loomVersion` in `src/loom-release.ts`.
2. Follow both updated setup requests in empty projects. Check `loom --version`, the pin and the installed skills, and restore each project from a fresh clone.
3. For a TypeScript library release, install the published packages with `pnpm add --save-dev --save-exact @loomcli/core@<version> @loomcli/plugins@<version> @loomcli/testing@<version>`. The Guide, Cookbook and Formatter pages read `libraryVersion` from the exact `@loomcli/core` pin. In `pnpm-workspace.yaml`, remove the previous version from `minimumReleaseAgeExclude`.
4. Correct any claim that the release changed. Check the setup instructions and prerequisites against [install](../docs/toolchain/install.md), [init](../docs/toolchain/init.md) and [build](../docs/toolchain/build.md). Compare the output examples with [Formatter](../docs/plugins/format.md) and [results](../docs/core/results.md).
5. Run `pnpm check` and `pnpm test`. The browser tests check the Loom versions visible on every page, including the CLI's `v` prefix. They also run the example on the installed packages and compare each transcript on the Formatter page with the result. If a transcript changed, correct it in `src/content/docs/plugins/format.mdx` and check the text around it.

## Fonts

Onest and JetBrains Mono come from npm and ship with the site, so pages load nothing from another host. Both use the SIL Open Font License 1.1. The build publishes their license texts at `/font-licenses.txt`.
