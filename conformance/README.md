# Shared conformance cases

The TypeScript and Rust runners share invocations of a few small [applications](#the-applications) and compare their output with files captured from the TypeScript build. See [what implementations share](../docs/core/architecture.md#what-implementations-share) for the scope of parity.

```text
conformance/
  cases/*.json      the inputs, one file per group
  fixtures/         copied into each case's sandbox home
  expected/         the captured results, one folder per case, plus META.json
```

`expected/META.json` records the Git revision of the TypeScript reference, whether the workspace had uncommitted changes, how its build was obtained, the Node version, the platform, and the case count.

## Case files

`cases/<group>.json` is `{ "description": string, "cases": [Case, ...] }`. A case is:

| Field      | Type                 | Meaning |
| ---------- | -------------------- | ------- |
| `id`       | string               | Unique, matching `[a-z0-9][a-z0-9-]*`. Starts with the application name. Names the folder under `expected/`. |
| `app`      | string               | The [application](#the-applications) to run, by its folder name. |
| `argv`     | string array         | The arguments after the program name. |
| `stdin`    | string, optional     | Text written to stdin in one piece, then stdin is closed. Absent means stdin is an empty pipe. |
| `session`  | array, optional      | An interactive stdin script, see below. Never combined with `stdin`. |
| `env`      | object, optional     | Environment variables to set, string to string. |
| `cwd`      | string, optional     | A folder under `fixtures/`, relative to it, used as the working directory. Default: the fixtures root. Used to exercise configuration file discovery, and to scope an application's own fixture folder, as every outcomes case does with `outcomes`. |
| `fixtures` | string array, optional | Files under `fixtures/` the case reads. Documentation for the reader; the harness needs no use for it. |
| `note`     | string, optional     | Why the case exists, or a caveat. |

### Sandbox token

`{sandbox}` in an `argv` element or an `env` value stands for the case's writable work directory, an empty folder the harness creates fresh for each case. Wherever the work directory's absolute path appears in captured stdout, stderr, or a produced file, it is replaced by the literal text `{sandbox}`. This is the only normalization either runner applies. Each runner creates its own empty folder, substitutes it for `{sandbox}` in `argv` and `env` before running, and replaces its path with `{sandbox}` in the streams and files before comparing. When the folder's path can resolve through a symlink (macOS `/var` to `/private/var`), the runner replaces both the path as written and its canonical form. Only regular files under the work directory are compared; empty directories are ignored.

### Sessions

An MCP server stops reading and drops calls in flight when stdin ends, so a scripted MCP session must wait for each answer. A `session` array holds one stdin line per element. A string element is sent as a raw line; any other element is sent as `JSON.stringify` text. The harness sends elements one at a time, in order. Call an element *answered* when it is a raw non-blank string, or an object that has an `"id"` and neither `"result"` nor `"error"`. The harness keeps N, the number of answered elements sent so far. After it sends each answered element it waits until the process's stdout holds at least N line feeds, counted from process start. It never matches on response ids: a request that makes the server write several lines (`agents-mcp-subscriptions-listen`) would otherwise stall a harness that waits for one specific response, and the extra lines of that case arrive after stdin closes. Other elements (notifications, client responses, blank lines) are sent without waiting. After the last element the harness closes stdin and waits for exit. The exact bytes sent are saved as `expected/<id>/stdin`, so a harness can feed that file's lines directly instead of re-serializing JSON.

## The environment every case runs in

- Program: `node typescript/conformance/apps/<app>/dist/main.js <argv...>`. The Rust harness runs the Rust binary built from `rust/conformance/apps/<app>` with the same `argv`.
- Sandbox layout: each case gets a fresh folder `S` holding `S/home` (`HOME`), `S/work` (the `{sandbox}` folder), and `S/tmp` (`TMPDIR`). The harness copies `conformance/fixtures/` to `S/home/fixtures`.
- Working directory: `S/home/fixtures/` joined with the case's `cwd`. It is inside `HOME` on purpose: sources searches for `.sources.json` and `.sources.toml` from the working directory upward. When the start folder is inside `HOME` the search stops at the folder just below `HOME`, so it never reads a file from an ancestor of the checkout. A harness that runs in the real `conformance/fixtures/` instead lets any stray configuration file above the checkout change nearly every sources case. Cases read from the copy. Both runners fail if a case changes it.
- Environment: only `PATH`, the variables below, and the case's `env`. `HOME` is `S/home`; `XDG_CACHE_HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, and `XDG_STATE_HOME` are folders under it; `TMPDIR` is `S/tmp`. All are fresh and never the real home. A Rust harness must set the same variables to its own empty folders and remove every other variable, `TERM`, `COLUMNS`, `CI`, `NO_COLOR`, and `FORCE_COLOR` included.
- Streams: pipes for stdin, stdout, and stderr. Nothing is a terminal.
- Each case times out after 30 seconds.

## Expected layout

`expected/<id>/` holds plain files. Each file contains UTF-8 text. The runners compare the exact bytes.

| File            | Content |
| --------------- | ------- |
| `stdout`        | The exact stdout bytes. Empty file when nothing was written. |
| `stderr`        | The exact stderr bytes. |
| `exit`          | The exit code in decimal, then a line feed. |
| `stdin`         | Only when the case has `stdin` or `session`: the exact bytes fed to stdin. |
| `files/<path>`  | Only when the case wrote files into `{sandbox}`: each file, at its path relative to the work directory, with the sandbox rule applied. The harness compares the set of produced paths and their contents. |

Styled output keeps its escape bytes (`\u001b[...m`) in the files. [.gitattributes](.gitattributes) turns off Git's line-ending conversion under `expected/` and `fixtures/`, so a carriage return a case reads or writes is stored as captured. Compare whole files, not trimmed lines.

## The applications

The applications the cases run are private conformance inputs, not lessons. Each is a folder of the same name under `typescript/conformance/apps/` and `rust/conformance/apps/`, and [Cases](#cases) says what each one declares.

The folder is the only place an application is registered. A folder that holds a `package.json` is a TypeScript application, and one that holds a `Cargo.toml` is a Rust application whose binary takes the folder's name. The builds, the checks and CI read the folders, so a new application adds its two folders and its cases and changes no script, workflow or list.

## Check the TypeScript applications

Run these commands from `typescript/` on Linux to build the applications and check their output.

```sh
pnpm run build
pnpm run build:conformance
pnpm run check:conformance
```

The check lists the id and differing parts of each case that disagrees with the committed expectations. Pass `--only <id-prefix>` to check a selection while authoring cases. Both runners also fail on an entry under `expected/` that no case owns, in a full run, and on an entry in a checked case's folder other than `exit`, `stdout`, `stderr`, `files/`, and, for a case with `stdin` or `session`, `stdin`. An update replaces the folders it writes, so a refresh of a renamed case leaves the old folder for the next full check to report.

To refresh the expectations for all cases, run `pnpm run check:conformance --update` after building. The script stages a fresh tree and replaces `expected/` only after every case passes the capture checks. To refresh only a selection, run `pnpm run check:conformance --update --only <id-prefix>`. The selected case folders are replaced and `META.json` keeps the revision of the last full capture. A failed capture leaves the existing expected files untouched. A refresh that changes expected output also lists, in Rust's [behind.json](../rust/conformance/behind.json), each case Rust no longer matches, as [Running the harness](#running-the-harness) describes.

The script uses the workspace's built applications and never rebuilds them. Repeat captures of the same build and metadata produce byte-identical files. The check and the update fail with the case id when output embeds the repository path, TypeScript workspace path, Node binary path, or invoking user's home path. They also reject invalid UTF-8, signals, and cases that specify both `stdin` and `session`.

## Cases

The shared set has 708 cases.

| Group file               | Cases | Covers |
| ------------------------ | ----: | ------ |
| `agent-hooks`            |    13 | The `hooks` group with neither coding agent installed: help for the group and each child, a bad `--agent`, `install` with no agent found and with a named one missing, `status` with no agent found, and `uninstall` with nothing recorded, in text and in JSON |
| `agents-manifest`        |    16 | `--manifest` at the root, at a value, rows, deprecated, hidden, nested, group and plugin Command, through an alias, under forced color, `--format`, held faults, and an unknown command |
| `agents-mcp`             |    72 | Scripted sessions on all three protocol revisions: the handshake, the tool listing, calls and their inputs, failures and `structuredContent`, protocol errors, request ids, a subscription, and the `mcp` Command's own usage failures |
| `attached-options`       |    20 | The formatter's `--format` renamed `--output` beside an application's own `--format`: both together, a second Command, a group, an unknown command, held faults, `--fields`, help and the manifest; and a plugin's option set renamed and placed by default |
| `group-options`          |    20 | An option a group declares, before and after a Command that does not take it, and before the group's own name: one and several Commands that do, a hidden Command, a hidden option, a group with an action, an option nobody on the path declares, a near miss, and the formatter's `--format` before the `agents` application's Commands |
| `interrupted`            |     6 | A source yields one row and fails under piped output, list with and without forced color, table, JSON and JSON Lines |
| `option-edits`           |    46 | A plugin's global options and the options its Command and child Command declare, renamed beside the application's own `--audit` and `--config`: both names together, the released names, letters replaced, removed and reused in short groups, replaced alias lists, repeats across spellings, activation from the environment and not from a default, held faults, an unknown option and command, and the manifest; and help renamed `--usage` with `-u`: both page variants, the hints a page and a failure print, the released `-h`, a near miss, completion, and `--fields` beside a renamed `--format` |
| `removed-options`        |    34 | Options removed from help, the formatter, a private plugin and an option set of the application's own: the help Command and the hints that name it, an unknown `--help`, `--format` without the formatter's `--fields` beside an application's own, what the plugin reads of a removed Boolean, string and negative Boolean from argv and the environment, the trigger it kept and the one it lost, a requirement that left with its option, a one-required group of one option, and the manifest |
| `mcp-exposure`           |    29 | Who may supply an option of a tool: the listing, calls that name a listed, denied, excluded, renamed or aliased option, a missing value only the host can supply, groups with a denied and an allowed member, a Command that is no tool, and the same Commands on the command line |
| `outcomes-usage`         |    95 | Every usage failure class, validation issues, option value forms, `--`, plain words such as `-5`, the layout set's range and exclusivity |
| `outcomes-actions`       |    34 | Results over fixtures and stdin, `--compact` and `--indent`, exit 1 and exit 65 failures, the translator, `-v`, `-vv`, `-q` |
| `outcomes-formats`       |    27 | `json`, `jsonl`, `ndjson`, `records`, `list`, `table`, a field the rows do not hold, failures under a format, a piped view and a failed piped run |
| `projections-help`       |    71 | Root, every command (nested, aliased, hidden, deprecated, plugin, first-party), `-h` and `--help`, the `help` command, Markdown details, held faults, color |
| `projections-control`    |    22 | `--version`, a plugin's control option and its precedence, held faults, a plugin's Command through four pack views |
| `projections-color`      |    27 | `FORCE_COLOR`, `NO_COLOR`, `CLICOLOR_FORCE`, `TERM`, `--color`, `--no-color` over help, results, failures and log lines |
| `projections-completion` |    64 | The four scripts, the hidden `completion __complete -- words...` protocol |
| `projections-manpage`    |     8 | `manpage generate` into `{sandbox}` with the produced files |
| `projections-flat`       |    13 | A root with arguments and no `help` command: help, held faults, the word `help`, `--manifest` |
| `sources-inputs`         |    44 | A native content argument beside the `completion` group: stdin placement, file checks, `--` before a hyphenated file or a command name, text decoding, completion, the table view, formats, forced color |
| `sources-options`        |    47 | Catalog validators, short groups, an option alias, repeated flags, `SOURCES_LIMIT` and `SOURCES_MARK`, configuration files and discovery, precedence of flag, environment, file and default |

`agent-hooks` declares two hooks, one with a matcher, and installs help and the formatter. Every case points `CLAUDE_CONFIG_DIR` and `CODEX_HOME` at folders under `{sandbox}` that do not exist, so no case adds a hook, whose command is the program's own path.

The agents application serves a fixed roster of three agents, so its cases prove what the manifest and the MCP plugin produce and nothing about a document. `show` declares a value result and `list` a rows result, and each names the formatter's `json` view for its tool, so a completed call carries [`structuredContent`](../docs/plugins/mcp.md): an object and an array on `2026-07-28`, and on an initialize-era revision the object alone, while the array answers text alone.

`attached-options` declares `shows`, whose own `--format` keeps one film format, `halls`, and the group `days`. It installs help, the manifest, the formatter with its option renamed `output`, a private plugin whose `localOptions` set has `stamp` renamed `label`, and a second private plugin that contributes the Command `doctor`.

`option-edits` is the application `kit`. It installs help, the manifest, completion, suggestions, the formatter, and the private plugin `@acme/audit`, which has no setting for a name. The plugin declares the global options `audit` and `level`, a middleware that `audit` activates, and the Command `report` with its child `send`, each with a `config` option, and its child `list`, which has rows. The application names them `trace`, `detail` and `layout`, names help `usage`, declares global options `audit` and `config` of its own, and adds the Command `pack`, which prints all four. Its `connect` Command takes a required profile from the environment and offers no CLI spelling for it. With `--remote`, the command also needs the region from `KIT_REGION`.

`removed-options` is the application `removed`. It installs help with its Command and without its option, the formatter without `fields`, the manifest, and the private plugin `@fixture/stamps`, from which it removes `audit`, `mode`, `cache`, `limit` and the local option `group`. The plugin keeps the global `trace`, which activates its middleware, the local option `stamp`, and the Command `stamps`, which prints what the plugin reads of every global option it declared. The application declares a global `mode` of its own on the same variable, `list` with a `fields` option that searches titles, `export` with a set whose `yaml` it removed, and the group `box` with the Command `open`.

`mcp-exposure` is the application `exposure`. It installs help, the formatter, the MCP plugin, and the private plugin `@fixture/region`, whose global option `region` it renames `zone` and denies to tool callers. One option set holds `connection`, which is required and has a variable and a visible alias, `workspace`, which has no CLI input and is allowed, and `token`, which is excluded. The tools `inherit`, `deny` and `back` each edit the set, `groups` has a denied member in a one-required group and an allowed one in an exclusive group, and `local` takes the set as it is and never opts in.

`group-options` declares the group `vault`, which hides the options it carries to its children, and the Command `note`, which has an action, children and a visible `--tag`. Its child `prune` hides `--trace`. It installs the suggestions plugin alone.

The [interrupted sequence](../docs/core/results.md#a-sequence-that-stops-early) cases check both streams and exit status 1. List and JSON Lines keep the first row. Table and JSON buffer the sequence and write nothing to stdout. With no explicit format, a pipe gets the same row as JSON Lines but the failure stays in text. Only explicit JSON and JSON Lines replace the incomplete line and text failure with [one encoded failure](../docs/plugins/format.md) on stderr.

outcomes reads a JSON array of names from `-f` or stdin, so a real parse error drives the translator to exit 65, and it declares the Commands `show`, `list`, `pick`, `stats length max`, `entries`, `fetch` and the hidden `dump` with fixed data, so its cases prove usage failures, validation, results, exit codes, logging levels and every format view without a document to traverse. It installs help, suggestions, the formatter (`-o`), the manifest, the Loom theme, color and verbose. Its fixtures sit in `fixtures/outcomes/`, and every outcomes case sets `cwd` to that folder.

`projections` declares the smallest command graph that each routing, help and shell projection needs: the groups `tree branch leaf`, the alias `ls`, the hidden `peek`, the deprecated `read`, and a private plugin that adds the Command `ping`, the control option `--about`, a Command extension and a failure hint. `projections-flat` takes its sources at the root and installs no `help` command.

sources declares the content argument `files`, the option `--bytes`, which puts each source's raw byte count in the text cell so a case can prove the bytes reach the action unchanged, and three options whose values each row repeats: `--level` (`oneOf`), `--limit` (`integer({ min: 0 })`, the alias `--max`, `SOURCES_LIMIT` and the configuration key `limit`), which also caps the rows, and `--mark` (`SOURCES_MARK` and the key `mark`), which styles a row in the `highlight` token. Its table quotes each source's text as a JSON string, so a line break or an empty source shows. It installs help, suggestions, the formatter, configuration, logging, the Loom theme and `completion`, and no `--color` flag. Logging writes each run's records to a file under the sandbox home and hints that file on a runtime failure, never on a usage failure, so a hinted failure would embed a machine path and no case may reach one; the usage failures prove the plugin by staying unhinted.

## Behavior outside the shared cases

Capture runs on pipes, so these cannot be exercised:

- Terminal-only behavior: wrapping at a live terminal width (pipes print unwrapped), paging, live regions and progress rendering, spinners, and every question or prompt. The "missing required input" failure that appears when `--file` is absent at a terminal never occurs, because an empty stdin pipe counts as an available source (the case `outcomes-usage-missing-document-empty-stdin` records what happens instead).
- The default view of a Command that names a piped view, such as `outcomes entries`: off a terminal the piped view renders, so a case reaches the default only by selecting it, as `outcomes-format-entries-list` does with `-o list`.
- Signals, cancellation exit codes (129, 130, 131, 143), and the closed-reader exit 141.
- Machine-specific output, excluded rather than normalized: `mcp config` and `mcp install` (they embed the absolute path of the program), `manpage install`, `manpage update`, and `completion install` (they write into the home folder and print its path), and `hooks install` and `hooks status` once an agent is found (they write or print the program's path). The `configuration` plugin's on-disk state under the sandbox home is not captured.
- Output that depends on the platform: no case prints one, and the expected files are the Linux capture (see `platform` in `META.json`).
- MCP behavior that needs overlapping requests: cancellation (`notifications/cancelled`), progress notifications from a long call, and the in-flight duplicate-id error. A scripted session answers one request before sending the next.
- Terminal-only content input: stdin is always a pipe, and an inherited empty pipe counts as a source, so almost every sources case that names files ends with an empty `stdin` row. A run with files alone, and the "Expected at least 1 readable source" failure, need a terminal stdin and appear in no case.
- Self-update, services, and background plugins, which none of the applications install.

## Running the harness

Run these commands from `rust/` to build the binaries of the applications under `rust/conformance/apps/` and check their output. On a shared machine, first set `TMPDIR` and keep the job cap, as the scratch rule in [rust/AGENTS.md](../rust/AGENTS.md#conventions) says. The script builds one binary for each folder under `rust/conformance/apps/`, and the harness, and passes its other arguments to Cargo. Right after `cargo test --workspace --all-features` in the same target directory, its build matches that command's feature unification, so only the application and harness binaries compile and link. On its own it also builds the workspace's test targets, so a standalone run passes `--standalone`, which builds the application and harness packages alone:

```sh
./scripts/build-conformance.sh -j 4
"${CARGO_TARGET_DIR:-target}/debug/conformance-harness"
```

The harness reads the shared inputs and compares stdout, stderr, the exit code, and produced files. Options go after the binary (or after `cargo run -p conformance-harness --`):

- `--bin-dir <dir>` names the folder that holds the binaries. The default is `$CARGO_TARGET_DIR/debug` when that variable is set, or `rust/target/debug` from the repository root.
- `--only <id-prefix-or-group>` runs the cases in the named group or with the given id prefix.
- `--show <id>` runs one case and prints a unified diff for each differing part, with control characters shown as escapes (`\x1b`, `\t`, `\r`).
- `--json <file>` writes the totals and per-group counts, including failing ids with their differing parts and stale ids.
- `--jobs <n>` sets the number of workers.
- `--write-behind <file>` writes a candidate behind list from a full run. The harness still reports the verdict using the committed lists.
- `--check-growth <folder> --changed <file>` runs no case. The folder holds a base branch's `behind.json` and `accepted.json`. The check compares the committed behind list with the base's and names each case the list adds or widens, with the added parts, whose files under `conformance/expected/<id>/` the change leaves unchanged. A case may also join the behind list with the parts the base's `accepted.json` lists for it, because those parts were already known to differ. `--changed` names a file of the repository-relative paths the change touches, each ended by a NUL, as `git diff -z --name-only` writes them. It exits 0 when no growth is unexplained, 1 when some is, and 2 if the check cannot run.

The table reports passed, failed, accepted, behind, and stale cases. The harness exits 0 when every case passes, is accepted, or is behind. It exits 1 if a case fails or is stale, and 2 if the harness cannot run.

[accepted.json](../rust/conformance/accepted.json) lists intentional Rust differences. Each entry gives the case id, the differing parts, a snippet from its row in [the deviation register](../rust/docs/deviations.md), and a reason.

[behind.json](../rust/conformance/behind.json) lists cases where Rust has yet to match the shared expectations. Each entry gives the case id and the exact set of differing parts. Rust work only shrinks the list. Remove the parts that now match, or remove the entry once every part matches. A TypeScript change that intentionally alters expected output adds the new differences in the same change. On a pull request, the `rust_linux` CI job runs `--check-growth` against the base branch, so a case can join the list or gain a part only in the change that alters its expected files, or move there with the parts the base's `accepted.json` lists for it. Run with `--write-behind` to generate a candidate list with the exact differing parts for each case outside `accepted.json`. It refuses to run while either list names a case that no longer exists, so a change that renames or removes a case edits that entry by hand first. Rust's plugin test `rust/crates/loomcli-plugins/tests/suite/completion_scripts.rs` also compares each printed completion script with the expected stdout of its `projections-completion-script-*` case, outside the parts the two lists name, so `cargo test` fails when a script and its case disagree.

Both lists use the part names `stdout`, `stderr`, `exit`, and `files`. In either list, any difference outside the listed parts fails the case. A case counts as accepted while it differs in one or more parts listed in `accepted.json`. An accepted case that matches in full is stale. A case counts as behind when its differing parts are exactly the parts listed in `behind.json`. If the remaining differences cover fewer parts than the entry lists, the entry is stale.

`cargo test -p conformance-harness -- --ignored` runs the same check after the application binaries have been built.
