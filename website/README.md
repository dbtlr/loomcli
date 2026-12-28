# Loom website

The Loom homepage and Getting started, built with [Astro](https://astro.build) and [Starlight](https://starlight.astro.build). The build is a static site in `dist/`.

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
| `src/loom-release.ts` | The Loom version every page names |
| `src/setup-requests.ts` | The setup request for each language, which both pages show |
| `src/pages/index.astro`, `src/components/home/` | The homepage |
| `src/content/docs/` | The documentation pages, on Starlight's own layout |
| `src/styles/` | Shared homepage rules, and Loom's fonts and colors for Starlight |

## Move the site to a new Loom release

1. Wait until the release is published on npm, crates.io and GitHub.
2. Follow both setup requests in empty projects with the new version. Check `loom --version`, the pin and the installed skills, and restore each project from a fresh clone.
3. Change `loomVersion` in `src/loom-release.ts`. Every page and copied request reads it.
4. Correct any claim that the release changed. Compare the pages with [install](../docs/toolchain/install.md) and [init](../docs/toolchain/init.md), including the Node.js and Rust versions that Getting started asks for.
5. Run `pnpm check` and `pnpm test`. The browser tests check the Loom versions visible on the homepage and Getting started, including the CLI's `v` prefix.

## Fonts

Onest and JetBrains Mono come from npm and ship with the site, so pages load nothing from another host. Both use the SIL Open Font License 1.1. The build publishes their license texts at `/font-licenses.txt`.
