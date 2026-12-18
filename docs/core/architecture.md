---
description: How the command graph, plugins and host turn a declaration into a run, and which responsibilities each implementation shares.
binds: all
---

# How Loom runs an application

Consider a Command called `get` that requires a path. A person asks for `get --help` without supplying a path. A shell wants completions before the word is finished. An MCP client wants to call `get` without assembling a command line. Each needs the same answer about what `get` accepts. Only the tool call needs to run the action.

## What belongs on the graph

An [Application](application.md) owns an unnamed root Command, global options, plugins and view overrides. Commands form a tree. A child has one parent and one canonical path. An alias gives the operator another way to reach the same node. A plugin can contribute a Command to the root, where the ordinary naming and routing rules apply.

Graph build assembles the declarations and applies attachment hooks throughout the tree before dispatch. A plugin can [judge the finished graph](lifecycle-hooks.md#judging-the-built-graph), for example to reject two paths that become the same tool name. It cannot then change what another plugin inspected.

[Inspection](graph-inspection.md) exposes a read-only description. Execution also needs code, including actions and validators. Serializing the description would lose that code, so [building the application](../toolchain/build.md) leaves graph assembly to the application process. The same Application can [reuse a successful graph](graph-inspection.md#reusing-the-built-graph) within a build. A failed build leaves nothing to reuse. An assembly check builds afresh to report faults.

| If the fact describes… | Put it here | Example |
| --- | --- | --- |
| The Command or an input, independent of any one reader | On the graph | An option marked [control](commands.md#control-options) affects how a caller uses the Command. MCP can omit it without knowing which plugin declared it. |
| A particular plugin's policy or presentation | In an [extension](extensions.md) the plugin defines | The manifest accepts examples from several contributors through a collecting extension. |
| This invocation or its surroundings | In the run | Which options were supplied, the current working directory and the destination's live width. |

Help, completion, the manifest and MCP project what the built application offers. No one has to install the manifest for another projection to learn a fact. For example, the [input schema](validation.md#input-schema) describes what a caller can supply, which may differ from what a validator hands to the action. An unavailable schema leaves the constraint unknown.

## Where a plugin participates

The author chooses plugins explicitly. Installation order makes precedence visible. The [plugin contract](plugin-contract.md) defines how each contribution combines with others. See [how plugins work together](../plugins/README.md#how-plugins-work-together) for examples.

- A [lifecycle hook](lifecycle-hooks.md) acts at a point core owns, such as preparing the environment or observing a log event.
- [Middleware](middleware.md) wraps an invocation. It can answer instead of dispatching or continue and handle the outcome as the chain unwinds.
- A [provider](providers.md) supplies a value to an action that opted in. Open it at dispatch, so asking for help need not open the action's database. Its scope determines when to close it.

## From words to an outcome

[Routing](commands.md#global-consumption-and-routing) selects the Command. Parsing assigns words to declared inputs. [Input sources](input-sources.md) fill eligible options and [validation](validation.md) produces the values the action reads. Partial input uses the parser's own grammar through [word location](graph-inspection.md#locating-a-word). Completion can offer the next word without dispatching the action.

Core can hold an input fault until the dispatch boundary. In the example, a missing path would stop the action, but the installed help plugin can answer first. If the chain continues to dispatch, core raises the held fault. The [invocation reference](invocation.md) specifies precedence, including which middleware can run when the command itself is unknown.

An [invocation by name](invocation.md#invocation-by-name) supplies a path and named values. An embedded caller or an MCP tool uses the same input, middleware and dispatch machinery. The adapter can restrict which options are exposed. Exclusion also prevents environment and configuration lookup for that option, so a setting outside the tool cannot silently supply it.

A [result](results.md) is the value for the consumer. A view presents it, whether the reader is at a terminal or receiving captured output. Progress, warnings and logs have separate jobs. A named call captures output and messages and reports a structured outcome. A caller need never extract an exit code from prose. A [failure](failures.md#the-ordinary-failure-path) that author code catches and recovers from stays handled. Cancellation is a separate state of the run.

## What belongs to a run

The [process handle](host.md) connects core to the process. A run captures host facts through it and directs process effects through it. This lets tests supply their own process without replacing globals shared with another run. An action's nested call shares its graph and inherits host facts, with a separate set of inputs and captured streams.

A run can be cancelled without ending the process. A [shutdown](signals.md) coordinates runs sharing a signal source and gives them a bounded opportunity to unwind and restore the terminal. The application chooses its own deadlines for ordinary work.

## What implementations share

For the same application, arguments, environment and files, operators get the same look and feel and features. That covers help, completion, results, failure messages, exit status and the machine interfaces agents depend on. Authors get the same capabilities through native APIs.

TypeScript is the reference implementation. Features enter there first. Use the shared behavioral reference, the reference implementation's public tests and the [shared cases](../../conformance/README.md) to check a port. If the reference is wrong, correct it first. A TypeScript signature or a JavaScript runtime detail in a shared example applies to TypeScript alone.

A language may have a genuine limit, such as the range of integers it can represent exactly. A chosen dependency's limit still belongs to Loom. Record an intentional departure needed to avoid surprising authors in that language with its reason, as in the [Rust deviations](../../rust/docs/deviations.md). Keep known gaps distinct from deliberate differences.
