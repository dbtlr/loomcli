# Share options across selected commands

Declare a small set of options once, and give it to the Commands you choose.

**Entry point:** [`src/main.rs`](src/main.rs) declares `Filter`, a `#[derive(Inputs)]` struct marked `#[inputs(option_set)]` with `--done` and `--owner`. The inputs of the `list` and `search` Commands hold it in a field marked `#[inputs(flatten)]`, so each declares both options as its own local options, and its action reads them from that field. The inputs of `add` do not hold `Filter`, so `add` has neither option. The `help()` plugin adds `--help`.

## Run it

After the [setup](../README.md#set-up-once), run these from `rust`.

The help page of `list` shows both options, and the command exits with 0. The page of `search` shows the same two:

```sh
cargo run -q -p shared-options -- list --help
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
cargo run -q -p shared-options -- add --help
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
cargo run -q -p shared-options -- list --owner ada --done
```

```text
List tasks: owner=ada, done=true
```

`search` reads them too. Without `--done`, its value is `false`:

```sh
cargo run -q -p shared-options -- search report --owner ada
```

```text
Search for report: owner=ada, done=false
```

`add` rejects an option of the set. It writes two lines to standard error and exits with 2:

```sh
cargo run -q -p shared-options -- add report --done
```

```text
tasks: Unknown option "--done". Supply a declared option, or pass it as an argument after "--".
Run "tasks add --help" to see the usage.
```

## Try this

In the `Filter` struct in `src/main.rs`, change the `#[option]` above `owner: Option<String>` to `#[option(short = 'o')]`. Run `list --help` and `search --help`. Both Commands now accept `-o`, and both pages show it in this line:

```text
  -o, --owner <owner>  Only tasks of this person.
```

`list -o ada` and `search report -o ada` now work, and you did not edit the code of either Command.

## Reference

[Sharing local options](../../docs/guide/application.md#sharing-local-options) describes option sets and `#[inputs(flatten)]`, and [Help](../../docs/guide/plugins.md#help) describes `--help`.
