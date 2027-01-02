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
| A plugin setting, a view or an encoder an author supplies | A trait implementation chosen by type, or a parameter of the plugin's layer. Never a stored function |
| An application's `main` | `provide { loom.Host, Live, plugins.. } { loom.main_with_args() }`, which lists everything the program may touch |
| `finally` blocks and `signal` under Ctrl-C | `loom.main_on_signals()`, which cancels the run's scope, and `defer`. `main_with_args` ends at once, as every Blood program does |
| Aborting one run | Cancelling the `scope` it runs in. An action fails with `loom.Failure.cancelled()` |
| The host | The narrowest `std.sys.*` service, replaced in tests with its `Capture`, `Test` or `MemFs` layer |

Never work around the language to copy a TypeScript or Rust shape. Find the Blood form that gives the same safety, and record a difference an operator or author can see in [docs/deviations.md](docs/deviations.md).

## Writing a plugin

- Add options with `g.add_globals`, `c.attach`, or the typed `g.add_global_options<T>` and `g.attach_options<T>`. Add Commands with `g.add_commands` or `g.add_plugin_commands<T>`. They keep every page in the reference's order.
- Read your own options by the names you declared, with `loom.own_options<T>`, `inv.held` or `inv.option`. An application may have renamed or removed them, which `loom.Edits` does.
- An application lists the outermost plugin last: `provide { loom.Host, Live, .., loom.format.Plugin(..), loom.help.Plugin(..), loom.Edits([..]) }`. That is the reference's order reversed.
- `judge` sees the finished graph, `claim` takes an unknown long option, `answer` runs ahead of a fault, `prepare` settles the view, `check` reports inputs, `dispatch` wraps the action, and `configure` fills options from a file. Forward with `..` or by calling the layer inside first.
- `loom.call` runs a Command by name and returns what it wrote. `loom.locate` places a half-typed word.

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
