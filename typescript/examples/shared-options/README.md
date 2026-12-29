# Share options across selected commands

Declare a small set of options once, and give it to the Commands you choose.

**Entry point:** [`src/main.ts`](src/main.ts) declares `filter`, an `optionSet()` with `--done` and `--owner`. The `list` and `search` Commands apply it with `options(filter)`, so each declares both options as its own local options, and its action reads them under `options`. The `add` Command does not apply the set, so it has neither option. The `help()` plugin adds `--help`.

## Run it

After the [setup](../README.md#set-up-once), run these from `typescript/examples/shared-options`.

The help page of `list` shows both options, and the command exits with 0. The page of `search` shows the same two:

```sh
bun src/main.ts list --help
```

```text
tasks list · List tasks.

USAGE
  tasks list [options]

OPTIONS
      --done           Include finished tasks.
      --owner <owner>  Only tasks of this person.

GLOBAL OPTIONS
  -h, --help  Show this help.
```

The help page of `add` shows neither, and the command exits with 0:

```sh
bun src/main.ts add --help
```

```text
tasks add · Add a task.

USAGE
  tasks add <title> [options]

ARGUMENTS
  title  What to do.

GLOBAL OPTIONS
  -h, --help  Show this help.
```

A run of `list` reads both options and exits with 0:

```sh
bun src/main.ts list --owner ada --done
```

```text
List tasks: owner=ada, done=true
```

`search` reads them too. Without `--done`, its value is `false`:

```sh
bun src/main.ts search report --owner ada
```

```text
Search for report: owner=ada, done=false
```

`add` rejects an option of the set. It writes two lines to standard error and exits with 2:

```sh
bun src/main.ts add report --done
```

```text
tasks: Unknown option "--done". Supply a declared option, or pass it as an argument after "--".
Run "tasks add --help" to see the usage.
```

## Try this

In the `filter` declaration in `src/main.ts`, change `description: 'Only tasks of this person.', type: 'string'` to `description: 'Only tasks of this person.', short: 'o', type: 'string'`. Run `list --help` and `search --help`. Both Commands now accept `-o`, and both pages show it in this line:

```text
  -o, --owner <owner>  Only tasks of this person.
```

`list -o ada` and `search report -o ada` now work, and you did not edit the code of either Command.

## Reference

[Several options: an option set](../../../docs/core/options.md#several-options-an-option-set) describes `optionSet()` and `options()`, and the [help plugin](../../../docs/plugins/help.md) describes `--help`.
