# Migrate one command and keep its callers working

Move one command of an existing program to Loom when the program already uses an option name that Loom's formatter wants.

`reel` lists the screenings of a film festival. It routes commands by hand, takes `--day` before the command word, and already uses `--format` for film stock. A projectionist's script, [`booth.sh`](src/booth.sh), reads the tab-separated rows and matches one error line exactly. The migration moves `shows` and its alias `ls` to Loom and leaves every other route alone.

**Entry points:**

- [`src/reel.ts`](src/reel.ts) is the original router, in this repository's formatting. Only the `shows` and `ls` route changed: it loads Loom and hands over the command word and the words after it, and `main` waits for it.
- [`src/shows.ts`](src/shows.ts) is the new Command. It installs the stock formatter as `format().withOptions({ format: { name: 'output' } })`, so `--output` and `--fields` select JSON. Its `InputError` view keeps the line the script matches, and `.views({}, { piped: 'tsv' })` names the tab-separated rows as the [piped view](../../../docs/glossary.md#output).
- [`src/programme.ts`](src/programme.ts) and `src/booth.sh` are unchanged.

## What to tell a coding agent

> Use Loom to make `reel shows` easier for agents to use. People and scripts already rely on it. Keep their calls working, including when they pipe the output. Leave the other commands alone.
>
> Before you edit, find the scripts that call the command and record what they read: output at a terminal and in a pipe, empty results, exit statuses, and every message they match. Check whether an option the program already has collides with `--format`, `--fields`, `--manifest`, or `--help`.

The steps this migration took:

1. Keep the router. Give Loom the command word as typed and the words after it, with `run({ process: processHandle({ argv }) })`. The router keeps `--day`.
2. Pass the day into the Command as a value. An option named `day` would make `reel shows --day sat` succeed, and it has always failed.
3. Rename the formatter's option with `withOptions()`. The program's `--format` keeps its meaning, and no argument is rewritten.
4. Declare the old listing as the views of a rows result, and name the pipe's view with `piped`. Escape the text with `style.escape`, because a view returns marked text.
5. Override the `InputError` view so a rejected film format still prints `reel: unknown film format`.
6. Say in `helpCommand` details where `--day` goes and which fields the rows hold.

## What an operator asks for

> Using `reel`, give me one command that returns Saturday's 35mm start times and screen identifiers, one JSON object per line. The display runs the command as it is. Verify the output. No post-processing.

To test discovery, give a fresh agent the installed executable and this request, without this page or the source.

## What the evidence should show

After the [setup](../README.md#set-up-once), run these from `typescript/examples/migrate-a-command/src`. The output below is from Bun 1.5.0 on Linux, with `@loomcli/core`, `@loomcli/plugins`, and `@loomcli/validators` built from this repository. Renaming a plugin's option is newer than the published 0.23.0.

### The new call

```sh
bun reel.ts --day sat shows --format 35mm --output jsonl --fields start,screen
```

```text
{"start":"17:10","screen":"02"}
{"start":"19:20","screen":"01"}
```

It exits with 0 and writes nothing to standard error. Screen identifiers are strings, so `02` keeps its zero.

A misspelled field on a day with screenings prints what it can, warns on standard error, and still exits with 0, so a caller checks standard error too:

```sh
bun reel.ts --day sat shows --format 35mm --output jsonl --fields start,scren
```

```text
⚠ Option "--fields" names "scren", which the first row does not hold. The first row holds start, title, screen, format.
{"start":"17:10"}
{"start":"19:20"}
```

Sunday has no screenings, so `bun reel.ts --day sun shows --output jsonl --fields start,screen` prints nothing and exits with 0.

`--fields` needs a JSON view. Without `--output` the call exits with 2 and names the option to add:

```sh
bun reel.ts --day sat shows --fields start
```

```text
reel: Option "--fields" applies only to the json and jsonl output the formatter provides. Remove the option, or select json or jsonl with "--output".
Run "reel shows --help" to see the usage.
```

### The old calls

At a terminal the listing reads as before:

```sh
bun reel.ts --day=sat ls --format 35mm
```

```text
17:10  A Small Planet · Screen 02 (35mm)
19:20  Back Roads · Screen 01 (35mm)
```

In a pipe it is tab-separated, and `sh booth.sh sat 35mm` cuts the first two columns:

```text
17:10	02
19:20	01
```

An empty day prints `No screenings.` at a terminal and nothing in a pipe. A film stock the program does not know prints the line the script matches and exits with 2, so `sh booth.sh sat jsonl` still exits with 4:

```sh
bun reel.ts shows --format vhs
```

```text
reel: unknown film format
```

The day still goes before the command. `reel shows --day sat` exits with 2 at a terminal and in a pipe:

```text
reel: Unknown option "--day". Supply a declared option; prefix a hyphenated path with "./".
Run "reel shows --help" to see the usage.
```

### What differs from the original

| Call | Before | Now |
| --- | --- | --- |
| `shows -h`, `shows --help` | A two-line usage note | Loom's help page, with less on it for `-h` than for `--help` |
| `shows -- --help` | The usage note, status 0 | `shows` accepts no arguments, status 2 |
| `shows -f=35mm` | Unknown film format, status 2 | The 35mm rows, status 0 |
| Other mistakes, such as `shows --bad`, `ls stray`, or `shows --format` | `reel: run reel shows --help for usage` | Loom names the mistake and points at `--help`, status 2 still |
| An error from `shows` at a terminal | Red | Plain text |
| `shows --manifest`, `shows --output json` | Status 2 | The [manifest](../../../docs/plugins/manifest.md), or JSON |
| The reader closes the pipe before the first write | Status 1, with a stack trace | Status 141, silent |

A script that depends on a row of this table needs a change, or the command is not ready to switch. With `--output json` or `--output jsonl`, a failure is one JSON line on standard error and does not use the `InputError` view, so a new caller that passes `--output` reads that line. `reel --manifest` and `reel --help` still belong to the old router.

## Try this

Add a screening to Saturday in `src/programme.ts`, `{ start: '09:05', title: 'Morning, Again', screen: '07B', format: '35mm' }`, and run the new call again. It prints the screen as `07B`, and `sh booth.sh sat 35mm` prints it too:

```text
{"start":"09:05","screen":"07B"}
{"start":"17:10","screen":"02"}
{"start":"19:20","screen":"01"}
```

## Reference

[Editing a plugin's options](../../../docs/core/plugin-contract.md#editing-a-plugins-options) describes `withOptions()`, the [formatter plugin](../../../docs/plugins/format.md) describes `--fields` and the JSON failure line, and [failure views](../../../docs/core/failure-views.md) describes `override`.
