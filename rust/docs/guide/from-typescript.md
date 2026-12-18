---
description: For someone who knows the TypeScript Loom CLI. How each package and concept maps to the Rust port, the authoring differences, and the deviations register in summary.
binds: rust
---

# Coming from TypeScript

Rust and TypeScript implement the same [operator contract](../../../docs/README.md). Keep the command grammar and the experience of using help, results, failures, completion and agent tools when moving an application to Rust. Use Rust’s builders, derives and traits to express those choices.

The [shared cases](../../../conformance/README.md) compare stdout, stderr, exit codes and written files byte for byte. The [deviation register](../deviations.md) explains intentional differences. [`behind.json`](../../conformance/behind.json) tracks cases Rust has yet to match.

## Packages and crates

| TypeScript package | Rust crate | Notes |
| --- | --- | --- |
| `@loomcli/core` | `loomcli-core` | The crate root re-exports every public name, as the reference's one barrel does. Core [owns its parser](../principles.md#5-one-system-per-concept) so routing and completion share a grammar. |
| `@loomcli/core` (`style`) | `loomcli-style` | Re-exported by core as `loomcli_core::style`. |
| TypeScript's inference | `loomcli-derive` | `#[derive(Inputs)]` and `#[derive(Failure)]`, re-exported by core. |
| `@loomcli/validators` | `loomcli-validators` | |
| `@loomcli/plugins` | `loomcli-plugins` | One module and one Cargo feature per plugin in place of one subpath each. |
| `@loom/mcp` (private) | `loomcli-mcp` | |
| `@loomcli/prompts` | `loomcli-prompts` | |
| `@loomcli/testing` | `loomcli-testing` | |
| `@loomcli/loom` | `@loomcli/loom` | One `loom` serves both languages: its Rust language adapter builds a Rust package with cargo, scaffolds it, and writes its version into `Cargo.toml` (see [Shipping](shipping.md#the-loom-toolchain)). |
| `@loomcli/eslint-plugin` | none | Its rules become compile errors, call faults, a `clippy.toml`, and a test (see [Lint rules](#lint-rules)). |

## Concepts

| TypeScript | Rust |
| --- | --- |
| `new Application(name, { description, version, plugins })` | `Application::new(name).plugins((…)).description(…).version(…)`. Each call consumes the value and returns the next one. `plugins` comes first and once. |
| `new Command(name, {...})`, `argument()`, `option()`, `command()`, `action()` | `Command::new(name)` with the same calls. A Command with an action may declare arguments and attach children in either order. After `action()`, only `extend()` and, for a declared result, `views()` remain available. |
| `args` and `options` inferred from the chain | A struct with `#[derive(Inputs)]`, applied by `inputs::<I>()` and read as `context.inputs`. The builder calls stay available, read by name with `context.option::<T>(name)`. |
| `globalOption()` and `Register` | `global_option()`, or `globals::<G>()` with a derived struct, read back with `context.globals::<G>()`. |
| The option config object (`type`, `short`, `env`, `required`, …) | One builder per kind, `Opt::string()`, `Opt::boolean()`, `Opt::count()`, `Opt::content()`, each with the setters its kind takes. |
| A Standard Schema validator | The `Validator` trait: `validate(&str, &ValidationContext) -> Result<Output, Vec<Issue>>`, plus `input_schema()`. Validators are synchronous. Implement `validate_os` for [native paths](application.md#native-paths). |
| An async action | An `async fn` or closure taking `Context<I, R>` and returning `Outcome`, `Result<(), Error>`, on Tokio. |
| `run()` | `run(RunOptions)`; `main()` builds a runtime and returns `std::process::ExitCode`; `main_async()` runs inside a runtime the program owns. |
| `invoke()` | `Application::invoke(path, values, options, process)` and `context.invoke(path, values, options)`. Values are JSON. |
| `result({ views })`, `rows({ views })` | `.result(ResultViews::new().view(…))` and `.rows(RowViews::new().view(…))`. The value or row type is `Serialize`. |
| `views(replacements, { default, piped })` | `.views(RowViews::new().view(…).default_view(…).piped_view(…))`, the same record type the declaration takes. |
| `view(identity, def)`, `override(key, view)` | `view(identity, View::new(…))` and `override_view(key, view)`. |
| The application's `views` option | `Application::overrides([...])`. |
| A failure class and its prototype chain | A struct with `#[derive(Failure)]` holding its parent class in a `#[failure(base)]` field. `failure.is::<F>()` and `downcast_ref::<F>()` walk the chain as `instanceof` does. |
| A thrown foreign error and a translator | An `Err` of any `std::error::Error`, converted by `?`, and `translate(|_: &E, cause| Some(MyFailure::new(cause)))`, which matches that exact type. The translator borrows the error, and `cause` is a handle on it that a failure keeps as `{ cause: error }` does; `None` passes the error on. |
| `plugin(identity, definition)` | `Plugin::new(identity)` with one setter per capability; a factory function returns it. |
| `extension(identity, { schema, target })` | `Extension::new(identity)` or `Extension::collecting(identity)`, a constant typed by its target and its `Serialize + DeserializeOwned` value type, with `.check(fn)` for value rules. |
| A middleware loaded lazily on activation | A function registered with `middleware(Activation, handler)`. Nothing loads; the activation still decides whether it joins the chain. |
| `next()`, called at most once | `next.run().await`, which consumes `next`. |
| `AbortSignal` and `cancel()` | `context.signal` (a `RunSignal` over a `CancellationToken`) and `context.cancel()`. |
| `onShutdown`, `onSuspend`, `onResume` | `context.on_shutdown`, `on_suspend`, `on_resume`; handlers are synchronous. |
| `mockProcess` and the context builders | `mock_process(MockFields)`, `action_context`, `middleware_context`, `failure_hook_context`, `provider_context`, `view_context`. |
| `assertAssembles` | `assert_assembles(&app)`, plus `assert_described(&app)` for the `undescribed` rule. |
| `assertSkillsMatch` | `assert_skills_match(&app, directory, skills).await`, with `loomcli-testing`'s `skills` feature. |
| A provider and module mocking in tests | `Provider::new` or `Provider::persistent`, shared through a factory function, and `RunOptions::substitute(&provider, opener)` in tests. |
| `__LOOM_RELEASE__` | `LOOM_RELEASE`, set by `loom build` and baked by core's build script. |
| A skills folder baked in by `loom build` | Embedded data: `SkillFile::embedded(path, include_bytes!(…))`. |

Rust casing and reserved words rename a few calls: `override` is `override_view`, the pack's `box` view is `boxed`, `globalOption` is `global_option`, and `new DeclarationError(sentence)` is `DeclarationError::sentence_only(sentence)`. The [core API design](../design/core-api.md#naming-differences) lists them.

## Lint rules

| ESLint rule | Rust form |
| --- | --- |
| `discarded-declaration` | `#[must_use]` on every builder, so the compiler warns. |
| `name-shape` | A declaration fault at the call, and a compile error from the derive for a literal name or alias. |
| `host-bypass` | A `clippy.toml` `disallowed-methods` list, a managed file that `loom init` writes in a Rust package. |
| `undescribed` | `loomcli_testing::assert_described`, a test the application keeps. |
| `strict-configuration-schema` | serde's default, which ignores unknown keys. |
| `unrooted-configuration` | The root markers live in `config::Scope::Project { root }`, so the choice shows at the call. Settings with no `scopes` call read the project scope with no marker, and nothing warns about it. |

## Deviations in summary

The register, [docs/deviations.md](../deviations.md), holds one row per deviation with its reason. A difference that exists only at a limit of the language, such as an integer beyond 2^53 that keeps its digits, has no row, and a difference that is a defect is listed apart with its fix. Its themes:

- **Rust-only diagnostics.** The eight rules are `@loomcli/core/passthrough-declared-twice`, `@loomcli/core/terminal-need-declared-twice`, `@loomcli/core/option-config`, `@loomcli/core/plugin-option-name`, `@loomcli/core/input-read`, `@loomcli/core/handler-registered-twice`, `@loomcli/core/entry-point`, and `@loomcli/core/result-transform`. Rust checks some rules at declaration or read time that TypeScript checks at compile time. `entry-point` checks how the application starts its runtime, and `result-transform` checks a typed transform when the result is emitted. A persistent provider using an ephemeral one still fails at compile time. Some faults become unreachable (`command-attached-twice`, `foreign-value`, `foreign-graph`).
- **A declaration fault panics.** A fault at an authoring call panics at the author's line with the whole Developer Diagnostic as the message, and the process exits 101 under Rust's panic header, where the reference's uncaught throw exits 1. Build faults still render through `run()` and exit 1.
- **Diagnostics speak Rust.** A finding rebuilds the declaration as Rust builder calls, and a defect's evidence is the Rust error chain and a captured backtrace.
- **Futures run when awaited.** An output call writes when it is awaited (a streamed message is the exception: it starts at the call and runs to the end, as a TypeScript promise does, so a timeout belongs on its stream), a `Next` future decides its liveness when first polled, and a panic in author code is Rust's own report, which core does not catch.
- **Validators are synchronous**, and `text().pattern` compiles with the `regex` crate after translating the ECMAScript classes, so lookaround and backreferences are faults.
- **Data is serde's.** Extension values, results, log fields, and configuration files are serde data. A number such as `1e400` and nesting past 128 levels cannot be held, so MCP answers such a line with a parse error and jsonkit reports such a document as invalid JSON.
- **The host.** `publish_env` adds to a table every real handle reads rather than writing the process environment, so a library that reads `std::env` itself does not see a published variable: the author gives it the value from `host.env` through the library's own configuration, and `set_exit_code` writes nothing because a Rust process exits with what `main` returns.
- **Shipping.** The same `loom` serves a Rust package and reads `Cargo.toml`; `loom build` builds with cargo and writes `SHA256SUMS` beside the binary; `init` writes `clippy.toml` and no TypeScript configuration; malformed release facts fail the build; skills are embedded data.
- **Plugins' settings are builders.** A factory takes a builder in place of an options object, and a finding rebuilds the setter call that took the bad value.
