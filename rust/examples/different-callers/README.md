# Give command-line and MCP callers different choices

Decide, for each option, whether the command line, an MCP tool's caller, both, or neither may supply it.

`desk` reads support tickets from a fake service that lives in memory. There is no account, credential, network, or file. Each ticket is in one workspace, and the service alone decides what each profile may read:

| Profile   | Workspace `inbox`        | Workspace `archive-2026`   |
| --------- | ------------------------ | -------------------------- |
| `support` | `T-14` `Missing export`  | `T-18` `Change of address` |
| `billing` | `B-03` `Refund for March` | `B-07` `Two invoices`     |
| `archive` | The service refuses every read. | The service refuses every read. |

A read that names no workspace gets both. Every Command requires a profile, so a run that gets none from its caller or the host fails before it opens the service.

The application has three Commands that are MCP tools, one for each case, and one that is not:

| Command  | Connection (profile)                 | Workspace                                                   |
| -------- | ------------------------------------ | ----------------------------------------------------------- |
| `list`   | Closed to the command line and tools | Removed                                                     |
| `browse` | Closed to the command line and tools | Named `folder`, and a tool's caller alone may choose it     |
| `review` | The command line alone may choose it | On the command line only, and excluded from the tool        |
| `count`  | Anyone at a command line             | Anyone at a command line. `count` is no tool.               |

**Entry points:**

- [`src/app.rs`](src/app.rs) declares the application. Each Command takes the same two selectors from an [option set](../../../docs/core/options.md#several-options-an-option-set) and edits them.
- [`src/service.rs`](src/service.rs) is the fake service.
- [`src/main.rs`](src/main.rs) runs the application.

The service counts how often it is opened and read. With `DESK_TRACE=1`, `desk` writes those counts to standard error when the process ends. This is a teaching aid, not something a real application would print.

## Set up the shell

After the [setup](../README.md#set-up-once), run everything from `rust`, in Bash. The commands use [`jq`](https://jqlang.org).

```sh
unset DESK_WORKSPACE
export DESK_CONNECTION=support DESK_TRACE=1
cargo build -q -p different-callers
```

`mcp` serves the tools over standard input and output. These two functions send one request to a new server process. `ask` sends any request, and `call` calls a tool with its arguments and keeps the part of the answer that differs:

```sh
ask() { (printf '{"jsonrpc":"2.0","id":1,"method":"%s","params":{%s"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}\n' "$1" "$2"; sleep 1) | cargo run -q -p different-callers -- mcp; }
call() { ask tools/call "\"name\":\"$1\",\"arguments\":$2," | jq -c '.error // (.result | {isError, text: .content[0].text})'; }
```

`sleep 1` keeps the input open while the answer arrives, because the server stops when its input ends. No request here lists the tools before it calls one, so each call is also what a client that skips discovery can do. Build before you send a request, as above: a server that `cargo run` still has to compile starts after the input has closed.

## Compare the two interfaces

The command line's help names the options it accepts. `tools/list` names the arguments a tool's caller may supply:

```sh
ask tools/list '' | jq -c '.result.tools[] | {name, keys: (.inputSchema.properties | keys)}'
```

```text
{"name":"list","keys":[]}
{"name":"browse","keys":["folder"]}
{"name":"review","keys":[]}
service: opens 0, reads 0
```

`count` has no `MCP_COMMAND` value, so it is not listed, and calling it by name is a protocol error:

```sh
call count '{}'
```

```text
{"code":-32602,"message":"Unknown tool \"count\". Call tools/list for the tool names."}
service: opens 0, reads 0
```

On the command line it is an ordinary Command:

```sh
cargo run -q -p different-callers -- count
```

```text
2
service: opens 1, reads 1
```

## Case 1: the tool inherits what the command line may not choose

`list` takes the connection off the command line with [`cli(false)`](../../../docs/core/options.md#options-supplied-by-the-host). [`disable()` removes](../../../docs/core/options.md#removing-an-option) the workspace. A tool's caller follows the command line unless an option says otherwise:

```rust
.options(&Selectors::with_options(|edits| {
    edits.connection.cli(false);
    edits.workspace.disable();
}))
```

```sh
cargo run -q -p different-callers -- list --connection billing
```

```text
desk: Unknown option "--connection". Supply a declared option; prefix a hyphenated path with "./".
Run "desk list --help" to see the usage.
service: opens 0, reads 0
```

It exits with 2. The tool's schema is `{"type":"object","properties":{},"additionalProperties":false}`, and a call that names the connection is refused before the action runs:

```sh
call list '{"connection":"billing"}'
```

```text
{"isError":true,"text":"Tool \"list\" takes no argument \"connection\". Use a property its input schema lists."}
service: opens 0, reads 0
```

A call that omits it reads the profile the server's host selected:

```sh
call list '{}'
```

```text
{"isError":false,"text":"T-14\tMissing export\tinbox\nT-18\tChange of address\tarchive-2026\n"}
service: opens 1, reads 1
```

With `DESK_CONNECTION=billing call list '{}'`, the same call returns `B-03` and `B-07`.

## Case 2: a choice for the tool's caller alone

`browse` takes the workspace off the command line, then [allows it to a tool's caller](../../../docs/plugins/mcp.md#who-may-supply-an-option). The same edit gives it the public name `folder`:

```rust
edits
    .workspace
    .cli(false)
    .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Allow))])
    .rename("folder");
```

```sh
call browse '{"folder":"archive-2026"}'
```

```text
{"isError":false,"text":"T-18\tChange of address\tarchive-2026\n"}
service: opens 1, reads 1
```

The declaration's name is no argument:

```sh
call browse '{"workspace":"inbox"}'
```

```text
{"isError":true,"text":"Tool \"browse\" takes no argument \"workspace\". Use a property its input schema lists."}
service: opens 0, reads 0
```

The same choice on the command line is refused before the action, and exits with 2:

```sh
cargo run -q -p different-callers -- browse --folder archive-2026
```

```text
desk: Unknown option "--folder". Supply a declared option; prefix a hyphenated path with "./".
Run "desk browse --help" to see the usage.
service: opens 0, reads 0
```

`--workspace` is unknown too. The host can still choose for a caller that names nothing: with `DESK_WORKSPACE=inbox`, both `cargo run -q -p different-callers -- browse` and `call browse '{}'` return `T-14` alone.

## Case 3: a choice for the command line alone

`review` leaves the connection on the command line and denies it to a tool's caller:

```rust
edits
    .connection
    .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Deny))]);
```

Changing it on the command line changes the records:

```sh
cargo run -q -p different-callers -- review
```

```text
T-14	Missing export	inbox
T-18	Change of address	archive-2026
service: opens 1, reads 1
```

```sh
cargo run -q -p different-callers -- review --connection billing
```

```text
B-03	Refund for March	inbox
B-07	Two invoices	archive-2026
service: opens 1, reads 1
```

The tool still uses the host's connection, and refuses another:

```sh
call review '{"connection":"billing"}'
```

```text
{"isError":true,"text":"Tool \"review\" takes no argument \"connection\". Use a property its input schema lists."}
service: opens 0, reads 0
```

```sh
call review '{}'
```

```text
{"isError":false,"text":"T-14\tMissing export\tinbox\nT-18\tChange of address\tarchive-2026\n"}
service: opens 1, reads 1
```

### Return to inheritance

In [`src/app.rs`](src/app.rs), change the choice to `Inherit`, so the tool follows the command line again:

```diff
-    .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Deny))]);
+    .extend([MCP_INPUT.value(McpInputFacts::exposed(McpExposure::Inherit))]);
```

Build again:

```sh
cargo build -q -p different-callers
```

The next server lists the connection for `review`:

```sh
ask tools/list '' | jq -c '.result.tools[] | select(.name == "review") | .inputSchema'
```

```text
{"type":"object","properties":{"connection":{"type":"string","description":"The connection profile to read with."}},"required":["connection"],"additionalProperties":false}
service: opens 0, reads 0
```

And the next call may choose it:

```sh
call review '{"connection":"billing"}'
```

```text
{"isError":false,"text":"B-03\tRefund for March\tinbox\nB-07\tTwo invoices\tarchive-2026\n"}
service: opens 1, reads 1
```

The schema says `required`, because the option is required and the command line can spell it. A client that follows the schema now names a profile in every call. The server still accepts `call review '{}'` and reads the host's profile. `list` does not change, because its connection has no command-line spelling to inherit.

Change the line back to `Deny` and build again before you continue.

## Denied, excluded, and removed

| The option                                | Command-line word | Host variable, command line | Tool argument   | Host variable, tool call |
| ----------------------------------------- | ----------------- | --------------------------- | --------------- | ------------------------ |
| Denied: `review`'s connection             | Yes               | Yes                         | No              | Yes                      |
| Excluded: `review`'s workspace            | Yes               | Yes                         | No              | No                       |
| Removed: `list`'s workspace               | No                | No                          | No              | No                       |
| `cli(false)`, inherited: `list`'s connection | No             | Yes                         | No              | Yes                      |
| `cli(false)`, allowed: `browse`'s workspace  | No              | Yes                         | Yes, `folder`   | Yes                      |

A denied option and an excluded one both leave the schema. They differ in what the server's host can still supply:

```sh
DESK_WORKSPACE=inbox cargo run -q -p different-callers -- review
```

```text
T-14	Missing export	inbox
service: opens 1, reads 1
```

```sh
DESK_WORKSPACE=inbox call review '{}'
```

```text
{"isError":false,"text":"T-14\tMissing export\tinbox\nT-18\tChange of address\tarchive-2026\n"}
service: opens 1, reads 1
```

[`disable()` removes the option](../../../docs/core/options.md#removing-an-option), so no route supplies it:

```sh
cargo run -q -p different-callers -- list --workspace inbox
```

```text
desk: Unknown option "--workspace". Supply a declared option; prefix a hyphenated path with "./".
Run "desk list --help" to see the usage.
service: opens 0, reads 0
```

```sh
DESK_WORKSPACE=inbox call list '{}'
```

```text
{"isError":false,"text":"T-14\tMissing export\tinbox\nT-18\tChange of address\tarchive-2026\n"}
service: opens 1, reads 1
```

`call list '{"workspace":"inbox"}'` is refused with no opens and no reads.

## What to tell a coding agent

> People who run this application at a terminal and agents that call it as MCP tools must not have the same choices. Write down, for each Command and each option that selects a connection or a workspace, who may supply it: the command line, a tool's caller, only the host, or nobody. Then make the application match, and keep every Command that is not a tool out of MCP.
>
> Before you edit, compare what the command line accepts with what an MCP client can supply: read each Command's help and the `inputSchema` of each tool in `tools/list`. Afterwards, prove each refusal by running it. Call a tool with an argument its schema does not list, without listing the tools first, and check that the service was never called. Do not write your own check of the command line or of the environment. Say who can still change each choice.

## What an operator asks for

For the command line:

> Using `desk`, list the billing tickets that were archived in 2026.

For an agent that has the MCP server's tools:

> With the `desk` tools, show me which tickets were archived in 2026.

Neither request names a command or an option. To test discovery, give a fresh agent the installed executable and one request, without this page or the source. The host sets `DESK_CONNECTION` for the agent, and starts the MCP server as `desk mcp`. To build the executable:

```sh
cargo build --release -p different-callers
mkdir -p target/trial
cp target/release/different-callers target/trial/desk
```

## What the evidence should show

The output in this page is from Rust 1.100.0 and jq 1.8.2 on x86-64 Linux, over MCP `2026-07-28`, with `loomcli-core` and `loomcli-plugins` built from this repository. `cli(false)`, removing an option, and `exposure` are newer than the published 0.23.0.

### Help names what the command line accepts

`desk list --help` and `desk browse --help` show no selector. `review` and `count` show both:

```sh
cargo run -q -p different-callers -- review --help
```

```text
desk review · List the tickets for a review.

USAGE
  desk review --connection <connection> [options]

OPTIONS
      --connection <connection>  The connection profile to read with.  (required; env: DESK_CONNECTION)
      --workspace <workspace>    The workspace to read: inbox or archive-2026. All of them by default.  (env: DESK_WORKSPACE)

GLOBAL OPTIONS
  -h, --help  Show this help.
service: opens 0, reads 0
```

### The service decides access

A profile or a workspace is a choice of what to ask for. The service answers whether it may be read:

```sh
cargo run -q -p different-callers -- review --connection archive
```

```text
The "archive" profile may not read tickets. Ask its owner for access.
service: opens 1, reads 1
```

It exits with 1. A tool call under `DESK_CONNECTION=archive` returns the same sentence with `isError` set to `true`.

```sh
call browse '{"folder":"nope"}'
```

```text
{"isError":true,"text":"The desk service does not know that workspace. Use \"inbox\" or \"archive-2026\".\n"}
service: opens 1, reads 1
```

### Calls and counts

Each row is one process, with `DESK_CONNECTION=support` and no `DESK_WORKSPACE` unless the row says otherwise.

| Call                                            | Records or failure | Opens | Reads |
| ----------------------------------------------- | ------------------ | ----- | ----- |
| `tools/list`                                    | Three tools        | 0     | 0     |
| `count`                                         | `2`                | 1     | 1     |
| Tool `count`                                    | Unknown tool       | 0     | 0     |
| `list --connection billing`                     | Unknown option     | 0     | 0     |
| Tool `list`, `connection` or `workspace`        | Refused argument   | 0     | 0     |
| Tool `list`                                     | `T-14`, `T-18`     | 1     | 1     |
| Tool `browse`, `folder: archive-2026`           | `T-18`             | 1     | 1     |
| Tool `browse`, `workspace`                      | Refused argument   | 0     | 0     |
| `browse --folder archive-2026`                  | Unknown option     | 0     | 0     |
| `review`                                        | `T-14`, `T-18`     | 1     | 1     |
| `review --connection billing`                   | `B-03`, `B-07`     | 1     | 1     |
| Tool `review`, `connection` or `workspace`      | Refused argument   | 0     | 0     |
| Tool `review`                                   | `T-14`, `T-18`     | 1     | 1     |
| `review --connection archive`                   | `access-denied`    | 1     | 1     |

### Limits

- **Exposure decides who may name a value. It authorizes nothing.** The service decides what a profile may read, and it must check every call, whoever chose the profile.
- **Whoever controls the server's environment chooses what the host supplies.** A denied or closed option still reads `DESK_CONNECTION` and `DESK_WORKSPACE`.
- **A restriction on tools does not restrict the command line.** An agent that can run shell commands can use `review --connection`, or set a variable. Give such an agent only the MCP server if the choice matters.
- `exposure` does not change [`invoke()`](../../../docs/core/invocation.md#invocation-by-name): code in the same process supplies any option the Command still has.
- The service is fake. This lesson has no sign-in, credential store, or grant, and nothing here is secret. Do not put a secret in an option.
- The counts cover one process. A server that answers several calls reports their total when it stops.

## Reference

[Who may supply an option](../../../docs/plugins/mcp.md#who-may-supply-an-option) describes `exposure` and exclusion, [Options supplied by the host](../../../docs/core/options.md#options-supplied-by-the-host) describes `cli(false)`, and [Removing an option](../../../docs/core/options.md#removing-an-option) describes `disable()`. [Expose a command through the manifest and MCP](../manifest-and-mcp/README.md) introduces MCP tools.
