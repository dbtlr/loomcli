# Loom website

The Loom website includes the homepage, Getting started, Guides, Cookbook recipes and the Formatter and Command routing references. [Astro](https://astro.build) and [Starlight](https://starlight.astro.build) build the static site in `dist/`.

This directory is its own pnpm workspace with its own lockfile. It builds without the packages in `typescript/` or `rust/`, and they don't depend on it. It reads the logo and icon from [`brand/`](../brand).

[The design guide](DESIGN.md) says how the pages look and why. Read it before you change a style or add a component.

## Run it

You need Node.js 24 or later and pnpm 12.21.0. To test the Rust examples, install rustup. The examples pin the toolchain in `examples/rust/rust-toolchain.toml`. Run every command from `website/`.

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
pnpm test      # test the Rust examples, build and test the pages in Chromium
pnpm test:rust # run just the Rust example tests with the locked dependencies
```

Three more checks cover the parts that publish the site. The workflow tests use Bash and jq, with local stand-ins for GitHub and Wrangler. Run them after `pnpm test`, because the last two read its build.

```sh
pnpm test:ci        # CI routing and website publishing checks
pnpm pack:site      # collect the build and its Cloudflare settings in packed/
pnpm check:packed   # serve packed/ with Wrangler and check every file
```

`pnpm check:packed` needs no Cloudflare account. It checks the address and content type of each page and Markdown file, the 404 page and a Wrangler dry run. It also serves a copy with the header rule and checks that `noindex` applies only to the temporary hostname.

The first time, install the test browser with `pnpm exec playwright install chromium`. The tests serve the site on `127.0.0.1:4327`. Set `LOOM_WEBSITE_TEST_PORT` to use another port.

## Theme

The homepage and the documentation pages share one choice of Light, Dark or Auto. [The design guide](DESIGN.md#decided) gives the colors and says where the control sits.

The choice is saved in `localStorage` under Starlight’s own key, `starlight-theme`, as `light`, `dark` or an empty value for Auto. With nothing saved, the site uses Auto. Each page applies the saved choice before it first paints.

Auto follows the system theme, and an open page changes when the system does.

A browser can block storage. If a page can’t read the saved choice, it starts on Auto. If it can read the choice but can’t save a new one, the saved choice still applies on each load. Either way, the control changes the current page, and the new choice lasts until the reader leaves or reloads it. Choosing Auto there still follows the system.

Changing the theme requires JavaScript. Without it, the homepage is light and the documentation pages are dark.

## Project language

Each documentation URL starts with `/typescript/` or `/rust/`. Both languages have Getting started, all three Guides and the Cookbook. Link Move one command to Loom and Add JSON output to the matching recipes in the project language. Only the TypeScript migration example includes a comparison script. In both languages, link the JSON request in Build with an agent to Keep a script working in the same language.

The homepage defaults to TypeScript. An explicit choice on the homepage or in the docs sets the homepage preference when browser storage is available. Opening a link always shows the language in its URL and leaves that preference alone. Switching languages opens the matching topic and keeps a shared section when possible. If the topic is unavailable, the selector opens Getting started in the chosen language. Back returns to the previous page.

On the shared 404 page, search uses the requested URL’s language prefix, then the remembered preference, then TypeScript. Without JavaScript the homepage shows both setup requests with direct links. The docs, page links and language selector still work. Search, clipboard buttons, saving a preference, checking a requested edition and remembering the way back from a shared reference require JavaScript.

## Cookbook links

Start at `/typescript/cookbook/` or `/rust/cookbook/`. A recipe keeps its name in the URL when it moves between groups. For example, `/rust/cookbook/keep-a-script-working/` opens the recipe and `/rust/cookbook/keep-a-script-working.md` returns the Markdown directly, without JavaScript.

| Task | Name in both languages |
| --- | --- |
| Keep a script working when adding optional JSON | `keep-a-script-working` |
| Change the output for pipes | `change-piped-output` |
| Select fields | `select-fields` |
| Stream JSON Lines | `stream-json-lines` |
| Migrate one command | `migrate-one-command` |

The browser page and the Markdown share the same instructions, comparison and links to the example and the rule. Name the exact library release tested in that language. A reader who lands on one recipe can use it without reading a Guide first. Keep the rule in its reference. For instance, the recipe checks what a script reads and Formatter explains why the output stays the same.

Both languages have on-site answers. The Formatter reference at `/typescript/plugins/format/` and `/rust/plugins/format/` covers optional JSON, the piped view, field selection and a stream that stops early. The migration recipe links to the command routing answer at `/typescript/reference/command-routing/` or `/rust/reference/command-routing/`.

The **Markdown** link opens a readable preview with a link to the plain `.md` file. Link back from the preview, the example and the rule to the point of departure in the recipe. For example, open **Will adding JSON break my script?** from the TypeScript recipe, switch to Rust and follow the return link. It leads to the same question in the Rust recipe. The preview and example have ordinary return links. A shared reference shows a return link only when the URL identifies a recipe and the link the reader followed. Keep that context through a language switch. A Guide, search result or direct reference URL without this context shows no recipe return link. Without JavaScript the reference still opens at the linked section and the browser’s Back button returns to the previous page. No saved preference is needed. Keep the existing TypeScript recipe and Formatter bookmarks working.

The site covers one tested release per language. Both start at 0.23.0. In a browser with JavaScript, append `?edition=0.22.0` to a Cookbook URL to check availability. The directory, recipes, Markdown previews, examples and linked rule pages check the requested release. Preserve a matching request across categories and links between those pages. Keep the requested release through a language switch. For a mismatch, show the [unavailable edition message](DESIGN.md#cookbook). The links to the available page and directory clear the request. This query only checks availability in the browser. Static files always name the release they cover, including when JavaScript is off. There is no historical archive here.

Check the examples against the published packages and crates. Compare terminal and redirected output, standard error and exit status. For JSON Lines, check that a row reaches the caller before the source finishes, then fail the source and check which lines remain. Before first publication, have a fresh coding agent apply each technique to a different app in each language and check the result independently. Keep those trials outside the Loom CLI.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/loom-release.ts` | The CLI version for setup and the two library releases for the examples |
| `src/setup-requests.ts` | Setup requests shared by the homepage and each language’s Getting started page |
| `src/pages/index.astro`, `src/components/home/` | The homepage |
| `src/content/docs/` | Language-specific documentation on Starlight’s layout |
| `src/components/*.mdx`, `src/pages/[language]/guides/`, `src/pages/[language]/reference/` | The shared Guides and Command routing answer, rendered in both languages |
| `src/project-language.ts`, `src/docs-navigation.ts` | Browser preference and language-specific navigation |
| `src/cookbook/` | Task groups, steps and transcripts shared between the recipe pages and Markdown, plus navigation between editions and references |
| `src/pages/[language]/cookbook/` | The directory, recipes, Markdown downloads, previews and generated examples. The two longer TypeScript examples live in `src/content/docs/typescript/cookbook/`. |
| `src/formatter-markdown.ts` | The Markdown files built from the Formatter page |
| `examples/formatter/` | The example app before and after Formatter, with JSON as the piped view, and streaming JSON Lines |
| `examples/migration/` | The hand-written `rail` tool before and after one command moves to Loom, and the script that compares them |
| `examples/rust/` | Standalone Cargo package for the Rust examples, with tests against released crates |
| `src/components/RequestBox.astro` | A request that readers copy and send to their coding agent |
| `src/code-words.ts` | The Markdown step that keeps options such as `--limit` on one line |
| `src/styles/` | Shared homepage rules, and Loom's fonts and colors for Starlight |
| `wrangler.json` | The Cloudflare settings, including the production domain |
| `scripts/` | Packing the site, and the checks of the packed site and of CI |

## Read the Formatter answer as Markdown

The TypeScript Add JSON output guide and the Keep a script working recipe link to the same answer about adding JSON without changing what an existing script reads. The Formatter page owns that explanation.

| What to read | Path in the built site |
| --- | --- |
| Formatter in the browser | `/typescript/plugins/format/` |
| Will adding JSON break my script? | `/typescript/plugins/format/#will-adding-json-break-my-script` |
| The full page as Markdown | `/typescript/plugins/format.md` |
| Just the answer as Markdown | `/typescript/plugins/format/will-adding-json-break-my-script.md` |

The build renders the HTML and both Markdown files from the same source. A reader can fetch either Markdown file directly, without running JavaScript. Keep the tested language and version, the starting result and view, and the effect of `--format json` on one call in the answer itself. Include the warning that changing the piped view also changes what scripts receive through file redirects and captured runs.

## What CI does

The `website` job in [`ci.yml`](../.github/workflows/ci.yml) runs the checks above on every push to `main`, and when a pull request changes `website/`, `brand/` or a path every job shares, such as `.github/`. The required `Node LTS / verify` check fails when the website job fails.

A pull request that changes only `website/` skips the Linux TypeScript and Rust build and test jobs in `ci.yml`. The website job still tests the standalone examples against published crates. The separate [PR guard](../.github/workflows/pr.yml) still builds the Loom CLI. The macOS checks still apply.

When every check has passed, the job uploads `packed/` as the artifact `loom-website`. The job has no Cloudflare credentials and never publishes the site. The website publishes independently of CLI and library releases.

### Public previews and temporary main

Once CI finishes with a successful `website` job, [Publish website](../.github/workflows/website.yml) uses the checked `loom-website` artifact for that run. A pull request from this repository to `main` gets its own public [Worker Preview](https://developers.cloudflare.com/workers/previews/), named `pr-<number>`. A GitHub Actions comment links to it and identifies the PR head and tested merge commit. The next successful site build for that PR updates the same preview and comment. A failed or skipped website job leaves the previous preview intact. Publication waits for CI to finish and skips cancelled or timed-out runs. A failure in an unrelated CI job does not block publication. Forks get the downloadable artifact only. A PR without a site build needs no preview.

On a push to the current `main`, the same successful `website` job publishes to the temporary address `https://loom-website.<account-subdomain>.workers.dev/`. Wrangler reports the address in the Actions log. The site has no custom route or canonical hostname yet. Previews never promote their assets to the main address.

The temporary hostname sends `X-Robots-Tag: noindex` on HTML and Markdown responses. The rule in [`_headers`](./_headers) names that host so it leaves the eventual public domain alone. Cloudflare supplies its own `noindex` header on PR previews. Anyone with the URL can still read these pages.

Uploads run one at a time per destination. Before uploading, the publisher checks that a push still matches the tip of `main`, or that the PR is still open, comes from this repository, targets `main` and has the head CI tested. For a push, the artifact’s `COMMIT` must match the pushed SHA. For a PR, CI builds GitHub’s temporary merge commit. The publisher checks that commit’s second parent against the PR head. A later advance of the base branch can change GitHub’s current merge commit.

The publisher runs from the default branch. Its tools and settings come from that trusted checkout. It checks the artifact revision and file checksums and publishes only the static files in `dist/`. Never run a PR's scripts or use its Wrangler configuration to publish. Preview pages can contain arbitrary JavaScript. Use a separate browser profile for review and keep sensitive data out of previews.

### Configure publishing

Provision a dedicated `loom-website` Worker with a registered workers.dev subdomain, no bindings and no custom routes. Use the GitHub environment `loom-website`, restricted to the `main` branch, with the variable `CLOUDFLARE_ACCOUNT_ID` and secret `CLOUDFLARE_API_TOKEN`. Use an account token restricted to editing that Worker. Keep credentials out of repository-wide settings and the CI build. Only the deployment step gets the Cloudflare token.

The workflow must be on `main` before it can receive completed CI events. Check a subsequent same-repository PR and another push to its branch. Verify the comment, changed preview content, unchanged main address and the Markdown content type. Check main after merge. Disable the Publish website workflow to pause uploads. Existing URLs stay public. To retire a preview, run `pnpm exec wrangler preview delete --name pr-<number>` from a trusted checkout in `website/` with the appropriate account access.

### Preview a pull request locally

Use GitHub CLI and Python 3.7 or later from a trusted directory. Replace `<run-id>` with the number after `/actions/runs/` in the CI run URL. You don't need to check out the pull request or install its dependencies.

```sh
preview=$(mktemp -d) &&
  gh run download '<run-id>' --repo dbtlr/loomcli --name loom-website --dir "$preview" &&
  python3 -I -m http.server 8000 --bind 127.0.0.1 --directory "$preview/dist"
```

Treat the pull request's files as untrusted, including its JavaScript. The server exposes only the static files. Never pass the downloaded configuration to Wrangler. The publication commands below use only trusted builds from `main`.

Create a fresh temporary browser profile for each preview. Open `http://127.0.0.1:8000/` in that profile. When finished, press Ctrl+C in the terminal, close the preview and delete only that temporary profile. Reusing a profile can carry site data from one preview into another at the same address.

## Publish the site

The site is a set of static files on [Cloudflare Workers](https://developers.cloudflare.com/workers/static-assets/), with no Worker code. The automated publisher stages the checked files and adds `_headers` from the trusted checkout of `main`. It rejects Cloudflare control files in downloaded artifacts. For manual recovery, use a trusted main build and the current header rule from `main`. No rebuild is needed.

| Path in the artifact | What it holds |
| --- | --- |
| `dist/` | The site |
| `wrangler.json` | The Cloudflare settings the checks used |
| `COMMIT` | The commit CI built |
| `SHA256SUMS` | A checksum for each of the other files |

### Set the production domain

The temporary deployment enables `workers_dev` and `preview_urls`. Keep `routes` empty until the production cutover is approved. Before that change, pause automatic publishing, review the temporary URL settings and update the publisher’s no-custom-route guard as part of the cutover.

Set the domain in `wrangler.json` through a pull request. It must belong to a zone in the Cloudflare account that publishes the site.

```json
"routes": [{ "pattern": "<domain>", "custom_domain": true }],
```

Astro reads the same setting. With a domain, the build adds a sitemap, and the homepage and documentation pages name their canonical addresses. Without one, `pnpm build` warns that the sitemap integration needs `site`, which is expected. Because the domain is part of the build, publish only a build made after it was set.

Publishing with a domain makes Cloudflare create that domain's DNS record and certificate. Agree on the domain and the account first.

### Choose a build

A good build comes from a push to `main` and has a `loom-website` artifact, which CI uploads only when every website check has passed. Builds from pull requests are for review.

1. List recent runs on `main`, and pick the one for the commit you want.

   ```sh
   gh run list --workflow ci.yml --branch main --event push
   ```

2. Download its artifact. The command fails if the run has none.

   ```sh
   gh run download <run-id> --name loom-website --dir ~/loom-website/<run-id>
   ```

3. In the downloaded directory, check the files. `COMMIT` must be the commit you chose.

   ```sh
   cat COMMIT
   shasum -a 256 --check SHA256SUMS
   ```

GitHub keeps a build of `main` for 90 days. Keep the directory of each build you publish, so you can restore it after that.

### Publish a build

Use a clean, up-to-date checkout of `main`. From `website/`, run `pnpm install --frozen-lockfile` and sign in with `pnpm exec wrangler login`. Never add Cloudflare credentials to the CI build.

Replace `<run-id>` with the verified build's run ID. Stage a temporary copy so the saved build stays unchanged.

```sh
site="$HOME/loom-website/<run-id>" &&
  stage=$(mktemp -d) &&
  cp -R "$site/." "$stage/" &&
  cp _headers "$stage/dist/_headers" &&
  commit=$(cat "$stage/COMMIT") &&
  pnpm exec wrangler deploy --dry-run --config "$stage/wrangler.json" &&
  pnpm exec wrangler deploy --config "$stage/wrangler.json" --message "$commit"
```

Then open the homepage, Getting started and `/typescript/plugins/format.md` at the address Wrangler printed. On the temporary hostname, check that both responses below include `X-Robots-Tag: noindex`. Record the run ID and the commit you published.

```sh
curl -fsSI https://loom-website.dbs-account.workers.dev/
curl -fsSI https://loom-website.dbs-account.workers.dev/typescript/plugins/format.md
```

### Roll back

When checking a build from before language prefixes, use `/plugins/format.md` for the Markdown check.

Disable **Publish website**. Existing runs can still deploy. Cancel queued or waiting runs, or let them finish. Before restoring a build, wait for every in-progress run to finish, including runs still setting up. Keep the workflow disabled until `main` has the fix. After you re-enable publishing, rerun CI for the current `main` to publish that commit.

To restore an earlier build, publish its directory again with the same commands. This restores the saved build's `wrangler.json` settings and applies the header rule from current `main`.

Wrangler lists the ten most recent deployable versions. A direct rollback restores that version's headers. If it predates the temporary hostname's `noindex` rule, republish the saved build with the current rule instead. Otherwise, you can roll back directly to the version ID.

```sh
pnpm exec wrangler versions list --name loom-website
pnpm exec wrangler rollback <version-id> --name loom-website
```

## Move the site to a new Loom release

The [CLI, TypeScript libraries and Rust crates release independently](../docs/maintaining/release-workflow.md#release-units). Update only the release that changed.

1. For a CLI release, wait for the npm package, Cargo launcher and GitHub release. Change `loomVersion` in `src/loom-release.ts`.
2. Follow both updated setup requests in empty projects. Check `loom --version`, the pin and the installed skills, and restore each project from a fresh clone.
3. For a TypeScript library release, install the published packages with `pnpm add --save-dev --save-exact @loomcli/core@<version> @loomcli/plugins@<version> @loomcli/testing@<version> @loomcli/validators@<version>`. The exact `@loomcli/core` pin supplies `libraryVersion`. For a Rust library release, change `rustVersion`, the exact crate pins in `examples/rust/Cargo.toml` and the lockfile together. The recipes, Formatter, Move one command to Loom and Add JSON output use `libraryVersion` for TypeScript and `rustVersion` for Rust. The homepage, both setup pages and Build with an agent use `loomVersion`. The Guides show the version below the article, outside the requests. In `pnpm-workspace.yaml`, remove the previous version from `minimumReleaseAgeExclude` when updating TypeScript.
4. Correct any claim that the release changed. Check the setup instructions and prerequisites against [install](../docs/toolchain/install.md), [init](../docs/toolchain/init.md) and [build](../docs/toolchain/build.md). Compare the output examples with [Formatter](../docs/plugins/format.md) and [results](../docs/core/results.md).
5. Run `pnpm check` and `pnpm test`. The browser tests check the Loom versions visible on every page, including the CLI's `v` prefix. They also run the example on the installed packages and compare each transcript on the Formatter page with the result. If a transcript changed, correct it in `src/content/docs/typescript/plugins/format.mdx` and check the text around it. The tests also run both versions of `rail` and compare the results with the transcripts and tables in `src/content/docs/typescript/cookbook/migrate-one-command/example.mdx`. Compare the Rust examples against the same calls in their recipes.

## Fonts

Onest and JetBrains Mono come from npm and ship with the site, so pages load nothing from another host. Both use the SIL Open Font License 1.1. The build publishes their license texts at `/font-licenses.txt`.
