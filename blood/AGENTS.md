---
description: What the Blood implementation ports, how Loom's concepts map onto Blood, and the conventions every change under blood/ follows.
---

# Loom CLI for Blood

An experimental port of Loom CLI. Start with the repository's [AGENTS.md](../AGENTS.md) and [principles](../docs/principles.md). The shared reference under `../docs/` and the cases under `../conformance/` define what an operator sees. Blood's own practice decides the API: read the Blood skill first, at `~/.blood/default/share/skill/SKILL.md`.

## How the concepts map

| Loom | Blood |
| --- | --- |
| Typed inputs | `@derive` on a struct |
| A Command tree and its actions | `@derive` on an enum, and an exhaustive `match` that calls ordinary functions |
| A plugin, its middleware and its hooks | A `layer` of the service `loom.App` that forwards the rest with `..` |
| A provider | A service provided inside the `match` arm that needs it, as in `testing/provider/` |
| A validator | The `loom.Value` trait on the type an input reads. `@derive(loom.Value)` on an enum is a closed set of words |
| An option that takes several words | A field whose type is a tuple, such as `Option<(u64, u64)>` |
| A declaration mistake | The compiler, within one type. `core/rules.blood`, across the layers of an application, before anything runs |
| A plugin setting, a view or an encoder an author supplies | A trait implementation or a layer parameter. Stored functions support pure, noncapturing behavior without declared failures |
| An application's `main` | `provide { loom.Host, Live, plugins.. } { loom.main_with_args() }`, which lists everything the program may touch |
| `finally` blocks and `signal` under Ctrl-C | `loom.main_on_signals()`, which cancels the run's scope, and `defer`. `main_with_args` ends at once, as every Blood program does |
| Aborting one run | Cancelling the `scope` it runs in. An action fails with `loom.Failure.cancelled()` |
| The host | The narrowest `std.sys.*` service, replaced in tests with its `Capture`, `Test` or `MemFs` layer |

Never work around the language to copy a TypeScript or Rust shape. Find the Blood form that gives the same safety, and record a difference an operator or author can see in [docs/deviations.md](docs/deviations.md).

## Writing a plugin

Each phase runs through the same `loom.App` layers. Forward operations you do not implement with `..`. The last layer in `provide` wraps the earlier ones. That determines middleware precedence. Every layer can participate in a tool call on either side of `loom.mcp.Plugin`.

1. In `declare`, call the inner operation first, then add Commands and globals with `g.add_commands` and `g.add_globals`. Declare once per graph.
2. In `attach`, contribute options and views across the complete tree **before** calling the inner operation. `g.attach_options<T>` and `c.attach` append in this order. An inner formatter then sees views added by outer layers.
3. In `edit`, call the inner operation first so the last layer has the final say. Apply changes such as `loom.Edits` and `g.order_commands` here. Read options by their original names with `loom.own_options<T>`, `inv.held` or `inv.option`.
4. In `judge(g, mut faults)`, inspect the finished graph by borrow and append findings before calling the inner operation. Check configuration links, service routes and projection conflicts here. A faulty graph ends the run before environment preparation, parsing or early answers.

At run time, `environment` prepares variables, `claim` takes an unknown long option, `configure` fills options from a file, `prepare` settles the view, `answer` can respond ahead of an input fault, and `check` reports input issues. `loom.locate` places a half-typed word.

Use `loom.App.dispatch(inv, invoke)?` to continue the current invocation. To start another Command, an action or middleware calls the scoped `invoke: loom.Call -> loom.Reply` it received at dispatch. This starts at the outermost layer with the assembled graph and prepared environment. The child has its own inputs, output capture and failure, and shares the enclosing cancellation scope. A serial MCP server uses this same callback. `Call.caller_input` adjusts who can supply a missing option in this call's messages alone.

An embedding host calls `loom.call` with the complete application in scope. It checks the assembled graph and prepares the environment as a command-line run does. Plugins save and restore per-run state in `begin_call` and `end_call`. These surround every command-line and named run after graph checks, before environment preparation and through failure reporting, including early answers and cancellation. Enter outer layers first and leave them last. Nested calls within an action run synchronously.

## Serving tools

The MCP plugin runs tool calls concurrently by default over stdio and HTTP. Supply a layer of `loom.mcp.Worker` at the application boundary. Define the application once in a function that provides its layers and runs the entry it receives. Use that function for both the command line and each worker. Keep state that has to outlive one call, such as a connection pool, in a shareable service outside the function. Install the same middleware for both paths, including layers outside MCP. For an application whose services must stay on the serving task, explicitly provide `loom.mcp.Serial` instead of a worker. It runs one call at a time in arrival order. CLI-only applications need neither.

See [the agents application](conformance/apps/agents/main.blood) for the wiring. Its `Tools` layer provides `loom.mcp.Local` and `loom.mcp.Snapshot(entry)` before calling the same `application(entry)` as `loom.mcp.main_with_args`. The compiler requires a worker or an explicit `Serial` wherever the plugin is installed. `Local` supplies `Serial` inside an individual tool. For the logging plugin, provide `loom.logging.Live` on the server, wrap its `Records` with `loom.logging.PerCall` inside the worker and install `loom.logging.Log` and `loom.logging.Plugin` in the common function.

To keep graceful signal handling, give `application` a second parameter, `unwind: bool = false`. In `main`, use `loom.mcp.main_with_args({ e => application(e, true) })`. The worker still calls `application(entry)`. Inside the shared `provide` block, select the signal-aware entry only for the host process.

```blood
if unwind {
    return loom.Reply { exit: loom.main_on_signals(), out: "", err: "", failure: .None }
}
entry.run()
```

A concurrent worker gets the assembled graph, prepared environment and outer log destination and verbosity. `Snapshot` supplies `std.sys.Env` from a read-only copy of the prepared environment, including variables a plugin imported. Read `inv.env` for the same values in CLI, serial and concurrent calls. A named call has no terminal. Create fresh invocation layers for output capture, configuration and the call's own log scope. Share the outer run's file plan, fallback, one-time announcements and warnings, and last write error. The worker skips graph assembly and environment preparation. Nested Commands use the worker's full stack. Each tool owns its progress token, captured streams and cancellation scope. A client may reuse an id after cancellation. A late event or result from the earlier call cannot reach the new one.

Answer calls as they finish. Loom imposes no concurrency limit or action deadline. Cancellation follows the [MCP transport rules](../docs/plugins/mcp.md) for each revision. The cancelled call sends no further progress or reply. Cancellation wakes cooperative waits and leaves other calls running. A serial call cancelled before it starts never dispatches. Over stdio, cancel unfinished calls immediately on EOF, join them, close subscriptions and exit 0. HTTP ignores stdin. On server shutdown, cancel all calls, tear down open subscriptions on both transports and join work within the existing process shutdown policy.

## Rules

- **The bytes are the product.** Operator output matches `../conformance/expected/` exactly. The Rust port under `../rust/crates/` is the closest source to read, and its sentences are the reference's.
- **Operator-reachable code fails, it never traps.** Guard indexing, slicing and arithmetic on anything an operator supplies. A word may not be UTF-8.
- **A message never repeats an input value**, which may be a secret, and escapes every name it does repeat.
- **A sentence core or a plugin in `sentences()` says is a `loom.Sentence`**, so a phrasebook can translate it. Say it with `.say().with(..)`, and never build it from parts.
- **Packages hold no host access.** Every package here is `caps: []`, except `loom.self_update`, whose `http` dependency asks for more, and `test_caps` names what its tests replace. A layer or function names the `std.sys.*` service it uses in `needs`, and the application's `main` supplies it. Never add `allow_ffi`.
- **Use `std` and Blood's packages first.** Write our own only where theirs cannot match the expected bytes, and say why in a comment.
- **Comments and docs are plain.** `///` states the contract. A `//` comment explains a constraint the code cannot show.

## Checks

```sh
export PATH="$HOME/.blood/bin:$PATH" BLOOD_CC=/path/to/clang   # Clang 16 or newer
blood check && blood lint && blood test                        # from blood/
./scripts/conformance.sh --only group-options-                 # one application by its case prefix, or no argument for all
```

Other agents work on this machine at the same time. Keep scripts and scratch files in this checkout's `.scratch/` or a folder from `mktemp -d`, never at a fixed path in `/tmp`.

Test a whole application with `loom.testing`: provide `loom.testing.World` and its layers, then call `loom.testing.run("show a")`. Only `core` itself cannot use it. What needs a real terminal is in `prompts/pty/check.sh`, which takes case names and runs in about ten seconds.

Put tests in a sibling `*_tests.blood`. Test behavior through public functions: the main path, the likely failures, and exact bytes for output.
