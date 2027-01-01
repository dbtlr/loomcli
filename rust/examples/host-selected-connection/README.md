# Let the host choose the connection

Give a command-line application a connection that the host selects, and that no command line can name.

`desk` reads support tickets from a fake service that lives in memory. There is no account, credential, network, or file. The service has three profiles, and it alone decides what each one may read:

| Profile   | Tickets                                          |
| --------- | ------------------------------------------------ |
| `support` | `T-14` `Missing export`, `T-18` `Change of address` |
| `billing` | `B-03` `Refund for March`, `B-07` `Two invoices` |
| `archive` | None. The service refuses every read.            |

A call that names no profile gets the service's default, `support`.

**Entry points:**

- [`src/lib.rs`](src/lib.rs) declares the application. `list` reads with a required `--connection` option, and `inbox` is a Command whose selector the application removed.
- [`src/profiles.rs`](src/profiles.rs) is a plugin that adds the global `--profile` option and the `ids` Command, with the [provider](../../../docs/core/providers.md) that opens its connection.
- [`src/service.rs`](src/service.rs) is the fake service. [`src/desk.rs`](src/desk.rs) is the provider that `list` and `inbox` reach it through.
- [`src/main.rs`](src/main.rs) runs the application, and [`src/bin/direct.rs`](src/bin/direct.rs) calls it from code.

The service counts how often it is opened and read. With `DESK_TRACE=1`, `desk` writes those counts to standard error when the run ends. This is a teaching aid, not something a real application would print.

## Build it in four steps

The source is the finished application. Each step below shows the change that gets there. To see a step's starting point, undo its change in the source and run the same command.

After the [setup](../README.md#set-up-once), run everything from `rust`. Start with none of the three variables set, then ask for the counts:

```sh
unset DESK_CONNECTION DESK_PROFILE
export DESK_TRACE=1
```

The outputs are what a pipe receives. At a terminal, `list` and `inbox` print a table with the same rows.

### 1. An ordinary option

`list` starts with a required option that a variable can supply:

```rust
#[derive(Inputs)]
struct ListInputs {
    /// The connection profile to read with.
    #[option(env = "DESK_CONNECTION")]
    connection: String,
}
```

A `String` field with no default is a required option.

Anyone who types a command chooses the profile, whatever the variable says:

```sh
DESK_CONNECTION=support cargo run -q -p host-selected-connection -- list --connection billing
```

```text
B-03	Refund for March
B-07	Two invoices
service: opens 1, reads 1
```

### 2. Take the option off the command line

Add `cli = false`:

```diff
     /// The connection profile to read with.
-    #[option(env = "DESK_CONNECTION")]
+    #[option(cli = false, env = "DESK_CONNECTION")]
     connection: String,
```

The option keeps its name, variable, and validation. It has no spelling, so the same call is now an unknown option and opens nothing:

```sh
DESK_CONNECTION=support cargo run -q -p host-selected-connection -- list --connection billing
```

```text
desk: Unknown option "--connection". Supply a declared option; prefix a hyphenated path with "./".
Run "desk list --help" to see the usage.
service: opens 0, reads 0
```

The option is still required. With no variable, the run stops before the action and names the variable:

```sh
env -u DESK_CONNECTION cargo run -q -p host-selected-connection -- list
```

```text
desk: Option "connection" is required. Set "DESK_CONNECTION" in the environment.
Run "desk list --help" to see the usage.
service: opens 0, reads 0
```

Both calls exit with 2.

### 3. The same restriction on a plugin's global option

The `profiles` plugin declares `--profile`, so the application does not own the declaration. It [edits the option](../../../docs/core/plugin-contract.md#editing-a-plugins-options) where it installs the plugin:

```diff
-profiles(),
+profiles().with_options(|edits| {
+    edits.profile.cli(false);
+}),
```

`with_options` on a plugin comes from the `EditOptions` trait, which the application imports.

Before the change, `DESK_PROFILE=support cargo run -q -p host-selected-connection -- ids --profile billing` prints `B-03 B-07`. After it:

```sh
DESK_PROFILE=support cargo run -q -p host-selected-connection -- ids --profile billing
```

```text
desk: Unknown option "--profile". Supply a declared option; prefix a hyphenated path with "./".
Run "desk ids --help" to see the usage.
service: opens 0, reads 0
```

A global option is not required: the plugin declares `profile` as an `Option<String>`. The provider opens nothing when the option has no value, and the `ids` action reports it:

```sh
env -u DESK_PROFILE cargo run -q -p host-selected-connection -- ids
```

```text
desk: Option "profile" is required. Set "DESK_PROFILE" in the environment.
Run "desk ids --help" to see the usage.
service: opens 0, reads 0
```

Both calls exit with 2. The plugin needs its own variable, because one variable cannot supply both a global option and the option of `list`.

### 4. Remove a selector completely

`inbox` takes its selector from an [option set](../../../docs/core/options.md#several-options-an-option-set) that other Commands could share. It is optional, and starts like this, with the `OptionSetInputs` trait imported:

```rust
#[derive(Inputs)]
#[inputs(option_set)]
struct Selector {
    /// The connection profile to read with.
    #[option(env = "DESK_CONNECTION")]
    connection: Option<String>,
}
```

```rust
.options(&Selector::option_set())
// ...
.action(|context: Context<_, RowsResult<Ticket>>| async move {
    let connection: Option<String> = context.option("connection")?;
    let connection = context.provided(&desk())?.open(connection.as_deref())?;
    context.out.results(connection.read()?).await
})
```

`DESK_CONNECTION=billing cargo run -q -p host-selected-connection -- inbox` prints the `billing` tickets. With `.options(&Selector::with_options(|edits| { edits.connection.cli(false); }))`, it still prints them, because the host's variable still supplies the option.

[`disable()` removes the option](../../../docs/core/options.md#removing-an-option). The action no longer reads it, so the service applies its default:

```diff
-.options(&Selector::option_set())
+.options(&Selector::with_options(|edits| {
+    edits.connection.disable();
+}))
 // ...
-    let connection: Option<String> = context.option("connection")?;
-    let connection = context.provided(&desk())?.open(connection.as_deref())?;
+    let connection = context.provided(&desk())?.open(None)?;
     context.out.results(connection.read()?).await
```

```sh
DESK_CONNECTION=billing cargo run -q -p host-selected-connection -- inbox
```

```text
T-14	Missing export
T-18	Change of address
service: opens 1, reads 1
```

The variable no longer contributes to `inbox`, and it still supplies `list`. Removing a selector grants and refuses nothing: the service checks the read of its default profile like any other. A plugin's option is removed the same way, with `disable()` in `with_options` on the plugin. The plugin's own code then reads the option [as omitted](../../../docs/core/plugin-contract.md#a-removed-option), so remove it only where the plugin works without a value. `ids` does not: it would fail on every run, even with `DESK_PROFILE` set.

## What to tell a coding agent

> Let the host of this application choose which connection it reads with. Someone who runs a command must not be able to choose another one on the command line. Keep the application's direct callers able to name one. Do the same for a connection option that comes from a plugin.
>
> Before you edit, find every option that selects a connection, and which commands receive it. Decide for each whether the host chooses it, or whether nobody does and the service's default applies. Do not write your own check of the command line or of the environment. Check that help, a rejected call, and a missing value open no connection. Say who can still change the choice.

## What an operator asks for

> Using `desk`, list the tickets you can read, one JSON object per line.

The request names no option. To test discovery, set `DESK_CONNECTION` for a fresh agent, and give it the installed executable and this request, without this page or the source. To build one:

```sh
cargo build --release -p host-selected-connection
mkdir -p target/trial
cp target/release/host-selected-connection target/trial/desk
```

Then switch the variable and repeat the request word for word.

## What the evidence should show

The output in this page is from Rust 1.100.0 on x86-64 Linux, with `loomcli-core` and `loomcli-plugins` built from this repository. `cli(false)` and removing an option are newer than the published 0.23.0.

### The same call, two hosts

```sh
export DESK_CONNECTION=support
cargo run -q -p host-selected-connection -- list
```

```text
T-14	Missing export
T-18	Change of address
service: opens 1, reads 1
```

```sh
export DESK_CONNECTION=billing
cargo run -q -p host-selected-connection -- list
```

```text
B-03	Refund for March
B-07	Two invoices
service: opens 1, reads 1
```

Both exit with 0. The call did not change. The records show which profile the host supplied.

`--format json` asks for JSON:

```sh
DESK_CONNECTION=support cargo run -q -p host-selected-connection -- list --format json
```

```text
[
  {
    "id": "T-14",
    "subject": "Missing export"
  },
  {
    "id": "T-18",
    "subject": "Change of address"
  }
]
service: opens 1, reads 1
```

### Discovery names no selector

Help and the manifest leave a restricted option out:

```sh
cargo run -q -p host-selected-connection -- list --help
```

```text
desk list · List the tickets.

USAGE
  desk list [options]

OPTIONS
      --format <format>  Select the output format, table on a terminal and tsv otherwise. One of: table, tsv, json, jsonl.
      --fields <fields>  Select top-level fields of json and jsonl output, as a comma list.  (repeatable)

GLOBAL OPTIONS
  -h, --help      Show this help.
      --manifest  Print this command's manifest as JSON.
service: opens 0, reads 0
```

The names of the options in the manifest hold neither `connection` nor `profile`. This uses [`jq`](https://jqlang.org):

```sh
cargo run -q -p host-selected-connection -- list --manifest | jq -c '[.globals[].name, .command.options[].name]'
```

```text
service: opens 0, reads 0
["help","manifest","format","fields"]
```

### Bad input opens nothing

```sh
cargo run -q -p host-selected-connection -- list extra
```

```text
desk: Command "list" accepts no arguments. Remove the supplied values.
Run "desk list --help" to see the usage.
service: opens 0, reads 0
```

It exits with 2. The provider is built only when an action is about to run, so help and rejected input never reach the service.

### A denied read is not a missing connection

A missing connection is an input failure: status 2, and nothing is opened, as in step 2. A denied read is the service's answer about a connection it did open: status 1.

```sh
DESK_CONNECTION=archive cargo run -q -p host-selected-connection -- list
```

```text
The "archive" profile may not read tickets. Ask its owner for access.
service: opens 1, reads 1
```

A program reads the difference from the failure code. With `--format json`, the denied read reports `access-denied`, where a missing connection reports `invalid-input`:

```sh
DESK_CONNECTION=archive cargo run -q -p host-selected-connection -- list --format json
```

```text
{"error":{"code":"access-denied","exitCode":1,"message":"The \"archive\" profile may not read tickets. Ask its owner for access.","hints":[]}}
service: opens 1, reads 1
```

A profile the service does not know fails at open, with code `unknown-profile` and status 1:

```sh
DESK_CONNECTION=nobody cargo run -q -p host-selected-connection -- list
```

```text
The desk service does not know that profile. Use "support" or "billing".
service: opens 1, reads 0
```

### A direct call may name the connection

`cli(false)` restricts command-line words. Code that calls [`invoke()`](../../../docs/core/invocation.md#invocation-by-name) passes the option by name, and its value wins over the variable:

```sh
DESK_CONNECTION=support cargo run -q -p host-selected-connection --bin direct
```

```text
B-03	Refund for March
B-07	Two invoices
service: opens 1, reads 1
```

A removed option has no name to pass. Rust names the options of `invoke()` with strings, so a call that names `connection` on `inbox` compiles. It fails with `Unknown option "connection". Supply the name of a declared option.` and opens nothing.

### Calls and counts

Each row is one run. The plugin's rows read `DESK_PROFILE`, and the others read `DESK_CONNECTION`.

| Host value | Call                          | Records or failure       | Status | Opens | Reads |
| ---------- | ----------------------------- | ------------------------ | ------ | ----- | ----- |
| `support`  | `list`                        | `T-14`, `T-18`           | 0      | 1     | 1     |
| `billing`  | `list`                        | `B-03`, `B-07`           | 0      | 1     | 1     |
| `support`  | `list --connection billing`   | Unknown option           | 2      | 0     | 0     |
| None       | `list`                        | `invalid-input`          | 2      | 0     | 0     |
| `support`  | `list --help`                 | The help page            | 0      | 0     | 0     |
| `archive`  | `list`                        | `access-denied`          | 1      | 1     | 1     |
| `nobody`   | `list`                        | `unknown-profile`        | 1      | 1     | 0     |
| `billing`  | `ids`                         | `B-03 B-07`              | 0      | 1     | 1     |
| `support`  | `ids --profile billing`       | Unknown option           | 2      | 0     | 0     |
| None       | `ids`                         | `invalid-input`          | 2      | 0     | 0     |
| `billing`  | `inbox`                       | `T-14`, `T-18`           | 0      | 1     | 1     |
| `billing`  | `inbox --connection billing`  | Unknown option           | 2      | 0     | 0     |

### Limits

- **Whoever controls `DESK_CONNECTION` chooses the profile.** `DESK_PROFILE` is the same for `ids`. An agent that writes its own shell commands can set either one. The restriction holds against such an agent only when the host controls the environment that `desk` runs in, and the agent cannot change it.
- **Hiding an option authorizes nothing.** `cli(false)` and removal decide where a value may come from. The service decides what a profile may read, and it must check every call, whoever chose the profile.
- The service is fake. This lesson has no sign-in, credential store, or grant, and nothing here is secret. Do not put a secret in an option, because a failure or an output could show what an action does with it.
- The counts cover one process. They are zero again on the next run.

## Reference

[Options supplied by the host](../../../docs/core/options.md#options-supplied-by-the-host) describes `cli(false)`, [Removing an option](../../../docs/core/options.md#removing-an-option) describes `disable()`, [A plugin's provider](../../../docs/core/providers.md#a-plugins-provider) describes how a provider reads a plugin's option, and [Environment bindings](../../../docs/core/input-sources.md#environment-bindings) describes `env`.
