---
description: How to write a third-party Loom plugin crate from scratch. Identity, options, middleware and activation, Commands, hooks, extensions ordinary and collecting, views and overrides, and failure hints, with two plugins, explain and doctor, built in full as worked cases.
binds: rust
---

# Writing a plugin

A plugin is a value. A crate that depends on `loomcli-core` exports a factory function that builds one with `Plugin::new(identity)`, and an application lists it in `Application::plugins` beside the first-party ones. The first-party plugins use this same public builder and nothing more, so a plugin crate can do anything they do.

This guide builds plugin crates part by part. Every example compiles and runs as a doctest. Two plugins are the worked cases: explain adds a global option, an extension, a middleware, and a failure hint, and doctor attaches one Command. To run the smallest version of each, see the lessons [Add a command through a plugin](../../examples/plugin-command/README.md) and [Activate middleware with an option](../../examples/middleware-option/README.md). The [plugin contract section](../design/core-api.md#8-the-plugin-contract) of the core API design states every rule.

## The crate and its identity

A plugin crate depends on `loomcli-core` and `serde`, and on `loomcli-plugins` only to supply values to a first-party plugin's extensions, through that plugin's `-extension` feature:

```toml
[dependencies]
loomcli-core = "0.21"
serde = { version = "1", features = ["derive"] }

[dev-dependencies]
loomcli-testing = "0.21"
tokio = { version = "1", features = ["macros", "rt"] }
```

A plugin's identity is its package name, or `<package>/<plugin>` when a package ships several, such as `@loomcli/plugins/help`. Every extension and declared view the plugin defines takes its identity as a prefix, such as `@loom/explain/command`. An application that installs one identity twice fails at the `plugins()` call.

The factory function returns the plugin, or a settings builder that converts into one. It reads no environment: everything a run needs arrives through the contexts core hands the plugin's functions.

## Options

A plugin declares global options, with `options::<O>()` for a derived struct or `option(name, opt)` one at a time. They are global options in every respect: accepted anywhere on the command line, listed under GLOBAL OPTIONS in help, and published by the manifest. The application's own options cannot reuse their names or spellings. Mark an option `control` when it says how the run behaves rather than what the Command works on, as `--help`, `--format`, and `--explain` do; MCP tools leave control options out.

A factory that lets the application choose a spelling applies it to one of the plugin's global options, after the declaration, with `Plugin::short(name, letter)` or `Plugin::env(name, variables)`. A local option has its settings where its option set or the hook declares it, so a factory applies the application's choice there, as `format().short('o')` does.

An option that belongs to some Commands is a local option, which the plugin [attaches](#attaching-an-option-set).

An application can rename every option you contribute, so a factory needs no setting for a long spelling. [Your names stay yours](#the-names-your-code-reads).

## Middleware and activation

A plugin holds at most one middleware, and its activation decides whether the middleware joins the chain for a run. `Activation::Always` joins every run; `Activation::options(["explain"])` joins only when one of the listed options was supplied, by a token, a variable, or the configuration file, but never by a declared default.

The middleware receives a `MiddlewareContext<O>`, whose `options` field holds the plugin's own options, typed, and a `Next`. `next.run().await` runs the rest of the chain and the action, and resolves `ChainOutcome::Dispatched`, `TakenOver`, or `Cancelled`, or the failure the rest raised. Dropping `next` takes the invocation over: the action never runs, and the held faults of the routed Command's inputs are never raised. `Next::run` consumes `next`, so a second call does not compile.

```rust
use std::time::Instant;

use loomcli_core::{
    Activation, Application, Context, Inputs, MiddlewareContext, Next, Outcome, Plugin,
    RunOptions,
};
use loomcli_testing::{MockFields, mock_process};

/// The timing plugin's options.
#[derive(Inputs)]
pub struct TimingOptions {
    /// Report how long the command took.
    #[option(control)]
    pub timing: bool,
}

async fn time_the_run(context: MiddlewareContext<TimingOptions>, next: Next) -> Outcome {
    let started = Instant::now();
    next.run().await?;
    let elapsed = started.elapsed().as_millis();
    context.out.info(&format!("Took {elapsed} ms.")).await
}

/// The timing plugin: `--timing` reports the run's duration on stderr.
pub fn timing() -> Plugin<TimingOptions> {
    Plugin::new("@acme/timing")
        .options::<TimingOptions>()
        .middleware(Activation::options(["timing"]), time_the_run)
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let app = Application::new("hello")
        .plugins((timing(),))
        .description("Say hello.")
        .action(|context: Context| async move { context.out.print("Hello.").await });
    let process = mock_process(MockFields::new().argv(["--timing"]));
    app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(process.stdout_text(), "Hello.\n");
    assert!(process.stderr_text().starts_with("ℹ Took "));
}
```

The middleware can also read the routed Command (`context.command`), the graph, the request's arguments and local options by name (`context.request`), the spelling the operator typed for each of its options (`context.spellings`), and the host. `context.select_view(name)` chooses the result view, which is how the formatter's `--format` works.

### Options on an unknown command

Install the formatter before an alias middleware that can fail. The formatter reads its own `--format` and sets `context.media_type()`. Return the alias failure through the ordinary failure path. The formatter writes one error line for JSON or JSONL.

An always-active middleware can read any explicitly supplied global option, plus local options its own plugin attached to the last Command reached. For a string global such as `--scope`, use `context.routing_option::<Option<String>>("scope")?`. Read a repeated string as `Vec<String>`. A name your plugin declares or attaches means its own option, even when the application has a global option of that name. The first read validates the option and caches the outcome for this invocation. Omitted, faulted and rejected options read as absent. Reading no option runs no invocation validator.

The parser recognizes declared spellings before and after the unknown word up to the first bare `--`. The original words in `context.unknown_command` stay intact for forwarding. An invocation by name stops before lowering, so this operation returns no value there.

## Commands

`commands(list)` attaches ordinary Commands to the root of the application that installs the plugin, ahead of the application's own. They are declared like any other Command. Doctor is the whole case: one Command that renders a few checks through the pack views.

```rust
use loomcli_core::{Application, Command, Context, Outcome, Plugin, RunOptions};
use loomcli_plugins::boxed::{BoxConfig, boxed};
use loomcli_plugins::heading::{HeadingConfig, heading};
use loomcli_plugins::list::{ListConfig, list};
use loomcli_plugins::rule::rule;
use loomcli_testing::{MockFields, mock_process};

/// Reports the checks: a heading, a list of two checks, a rule, and the verdict in a box.
async fn check_host(context: Context) -> Outcome {
    let Context { host, out, .. } = context;
    let output = if host.terminal.stdout().is_tty {
        "a terminal"
    } else {
        "not a terminal"
    };
    out.render("Host checks", &heading(HeadingConfig::new())).await?;
    let checks = vec![
        format!("Platform: {}", host.platform),
        format!("Output: {output}"),
    ];
    out.render(&checks, &list(ListConfig::<String>::new())).await?;
    out.render("", &rule()).await?;
    out.render("All checks passed.", &boxed(BoxConfig::new().title("Result")))
        .await
}

/// A plugin that attaches one ordinary Command to the root of the Application that installs it.
pub fn doctor() -> Plugin {
    Plugin::new("@loom/doctor").commands([Command::new("doctor")
        .description("Check the host this application runs on.")
        .action(check_host)])
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let app = Application::new("notes")
        .plugins((doctor(),))
        .description("Keep notes.")
        .action(|context: Context| async move { context.out.print("notes").await });
    let process = mock_process(MockFields::new().argv(["doctor"]));
    app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(
        process.stdout_text(),
        concat!(
            "Host checks\n",
            "───────────\n",
            "● Platform: linux\n",
            "● Output: not a terminal\n",
            "────────────────────────────────────────────────────────────────────────────────\n",
            "╭─ Result ───────────╮\n",
            "│ All checks passed. │\n",
            "╰────────────────────╯\n",
        )
    );
}
```

The mock process reports the platform `linux` on every host, so the test reads the same bytes everywhere. A root with an action may declare arguments beside a plugin's Commands: an exact child name or alias routes to the child, and the root handles other plain words itself.

## Hooks

A plugin registers at most one handler per hook; a second registration panics at the call under `@loomcli/core/handler-registered-twice`.

| Hook | Called | Returns |
| --- | --- | --- |
| `on_command_attach(Fn(&mut AttachedCommand))` | At graph build, once per Command, root first, depth first. | `Result<(), Error>`. The hook edits the Command in place: `option`, `attach_options`, `argument`, the group calls, `views`, and `extend`. |
| `on_graph_built(Fn(&CommandGraph))` | Once the graph is built and frozen. | `Ok(())`, or a `DeclarationError` that rejects the graph. |
| [`on_unknown_option(Fn(UnknownOption))`](#handling-an-unknown-long-option) | During parsing, for each otherwise unknown long option on the routed Command. | `Result<Option<OptionClaim>, Error>`. The first claim or failure ends the calls. |
| `on_failure(Fn(&dyn Failure, &FailureHookContext))` | Once per rendered failure, before its view. | Hint lines: `()`, `Option<String>`, `String`, `Vec<String>`, or a `Result` of one. |
| `on_log(Fn(&LogEvent, &LogDestination))` | Once per log event. | `()` or a `Result`. |
| `on_live_regions(Fn(LiveRegionsState, &Arc<LiveRegionsHookContext>))` | Twice per span of drawn output: `Drawn` before the first live region frame, unfinished streamed row, or unfinished terminal print line, and `Closed` after the write that leaves none of them. Every call in a run borrows the same context. | `()` or a `Result`. Core reports the run's first error once, and later hooks still run. |
| `on_environment(Fn(EnvironmentContext) -> Future)` | Once per run, before any input validates. | The variables to add, `EnvironmentAdditions`. A variable the environment already holds wins. An addition is text, so a hook that builds one from a variable reads `context.env_os(name)` and refuses a value whose `to_str()` is `None`. |

An attach hook's calls return their declaration fault instead of panicking, so the hook propagates it with `?` as a build fault or handles it and continues. A build fault exits 1, with the Developer Diagnostic in a development build and the generic message in a distributed one.

```rust
use loomcli_core::{
    Application, AttachedCommand, CommandGraph, Context, DeclarationError, DiagnosticParts,
    DiagnosticRule, EnvironmentAdditions, EnvironmentContext, Error, Opt, Plugin, diagnostic_rule,
};

/// The rule the graph check reports under.
const RESERVED_NAME: DiagnosticRule = diagnostic_rule(
    "@acme/stamp/reserved-name",
    "A Command uses a name the stamp plugin reserves.",
    "The stamp plugin attaches nothing named stamp, but its operators read stamp as its own word.",
);

/// Declares `--stamp` on every Command that has an action.
fn add_stamp(command: &mut AttachedCommand) -> Result<(), Error> {
    if command.has_action() {
        command.option("stamp", Opt::string().description("A label for this run's log events."))?;
    }
    Ok(())
}

/// Rejects a graph with a Command named stamp.
fn judge(graph: &CommandGraph) -> Result<(), Error> {
    if graph.root.children.iter().any(|child| child.name.as_deref() == Some("stamp")) {
        return Err(DeclarationError::new(
            RESERVED_NAME,
            DiagnosticParts::new("Command \"stamp\" uses a name the stamp plugin reserves.")
                .correction("Rename the Command."),
        )
        .into());
    }
    Ok(())
}

/// Supplies a default for `STAMP_ZONE` when the environment does not set it.
async fn zone(_context: EnvironmentContext) -> Result<EnvironmentAdditions, Error> {
    Ok(EnvironmentAdditions::from([("STAMP_ZONE".to_owned(), "UTC".to_owned())]))
}

pub fn stamp() -> Plugin {
    Plugin::new("@acme/stamp")
        .on_command_attach(add_stamp)
        .on_graph_built(judge)
        .on_environment(zone)
        .on_log(|event, _destination| {
            // An on_log hook observes every event; the logging plugin writes them to a file.
            let _ = (&event.level, &event.message);
        })
}

let app = Application::new("hello")
    .plugins((stamp(),))
    .description("Say hello.")
    .action(|context: Context| async move { context.out.print("Hello.").await });
let graph = app.inspect().unwrap();
assert_eq!(graph.root.options[0].name(), "stamp");
```

### Attaching an option set

A plugin whose options belong to Commands declares them as a typed set, a struct marked `#[inputs(option_set)]`, and names it in the factory's return type. `Plugin::typed(identity)` reads the declaration from that type:

```rust
use loomcli_core::{
    Activation, Application, Command, Context, Inputs, InvokedBy, MiddlewareContext, NoOptions,
    Plugin, RunOptions, reported_spelling,
};
use loomcli_testing::{MockFields, mock_process};
use loomcli_validators::one_of;

/// The options the stamp plugin attaches.
#[derive(Inputs)]
#[inputs(option_set, requires("log-group", "stamp"))]
pub struct StampOptions {
    /// Label this run.
    #[option]
    pub stamp: Option<String>,
    /// Group related runs.
    #[option(validate = one_of(["build", "deploy"]))]
    pub log_group: Option<String>,
}

/// The stamp plugin: it asks for a label on each run that has none.
pub fn stamp() -> Plugin<StampOptions> {
    Plugin::typed("@acme/stamp").middleware(
        Activation::Always,
        |context: MiddlewareContext<NoOptions>, next| async move {
            next.run().await?;
            // `None` on a Command that did not receive the option.
            let Some(option) = context.own_option("stamp") else {
                return Ok(());
            };
            if context.own_options.option::<Option<String>>("stamp")?.is_none() {
                let name = match context.invoked_by {
                    InvokedBy::Argv => reported_spelling(&option),
                    InvokedBy::Name => option.name().to_owned(),
                };
                context.out.info(&format!("Supply {name} to label this run.")).await?;
            }
            Ok(())
        },
    )
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let notes = Application::new("notes")
        .plugins((stamp().with_options(|edits| { edits.stamp.rename("label"); }),))
        .description("Keep notes.")
        .command(
            Command::new("list")
                .description("List the notes.")
                .action(|context: Context| async move { context.out.print("No notes.").await }),
        );
    let process = mock_process(MockFields::new().argv(["list"]));
    notes.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(process.stderr_text(), "ℹ Supply --label to label this run.\n");
}
```

- **Where the set goes.** Core attaches it to every Command that registers an action and that the application or this plugin contributed. A group receives nothing, and neither does another plugin's Command.
- **Choosing the Commands.** An `on_command_attach` hook replaces that placement: core then attaches nothing, and the hook calls `command.attach_options(&StampOptions::option_set())` where the set belongs, with the `OptionSetInputs` trait imported. `command.other_plugin()` is the identity of the plugin that contributed the Command, or `None` for a Command of the application or of your own plugin. A hook can also build an `OptionSet` for the Command it received, such as a validator over the result's views.
- **Both kinds of option.** A plugin with global options and a local set returns `Plugin<Globals, Locals>`, and its middleware takes a `MiddlewareContext<Globals>`. A plugin with a local set alone takes a `MiddlewareContext<NoOptions>`.

The [shared contract](../../../docs/core/lifecycle-hooks.md#attaching-an-option-set) states each rule, and [editing a plugin's options](../../../docs/core/plugin-contract.md#editing-a-plugins-options) states what an application can edit.

### The names your code reads

An application can change the name, CLI exposure, short spelling, aliases, or extension values of any option you contribute with `with_options`, or remove the option: a global option, an attached one, or one of your Commands'. Your code needs no change, because it reads your own options by the names it declares, whatever the application chose:

```rust
use loomcli_core::{
    Application, Command, Context, Error, Inputs, Opt, Plugin, Provider, ProviderContext,
    RunOptions, reported_spelling,
};
use loomcli_testing::{MockFields, mock_process};

const IDENTITY: &str = "@acme/database";

#[derive(Inputs)]
pub struct DatabaseOptions {
    /// Connect to this database.
    #[option]
    database_url: Option<String>,
}

/// The provider states its plugin, so it reads `database-url` too.
pub fn acme_pool() -> Provider<String> {
    Provider::new("acmePool", |ctx: ProviderContext| async move {
        let options: DatabaseOptions = ctx.globals()?;
        Ok::<_, Error>(options.database_url.unwrap_or_default())
    })
    .plugin(IDENTITY)
}

pub fn database() -> Plugin<DatabaseOptions> {
    let migrate = Command::new("migrate")
        .option("config", Opt::string())
        .uses([&acme_pool()])
        .action(|ctx: Context| async move {
            let config: Option<String> = ctx.option("config")?;
            let url = ctx.provided(&acme_pool())?;
            // A sentence names the option as this application spells it.
            let spelling = ctx.own_option("config").map(|node| reported_spelling(&node));
            ctx.out
                .print(&format!("{url} {config:?} {spelling:?}"))
                .await
        });
    Plugin::typed(IDENTITY).commands([migrate])
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let app = Application::new("kit")
        .plugins([database().with_options(|edits| {
            edits.database_url.rename("db");
            edits.named("config").rename("plan");
        })])
        .global_option("config", Opt::string());
    let words = ["migrate", "--db", "pg://kit", "--plan", "all", "--config", "ci"];
    let process = mock_process(MockFields::new().argv(words));
    app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(
        process.stdout_text(),
        "pg://kit Some(\"all\") Some(\"--plan\")\n"
    );
}
```

- **Where your names hold.** A middleware's `options`, `own_options`, `spellings`, and `routing_option`; `Activation::options`; a source's `options`; a hook's `option` and group calls, and a remap word, which also takes each alias, set name, and short letter your code gave the option, whatever the application's edit left of them; a validator's `input.name` and `supplied`; the action of your own Command; and a provider that calls `.plugin(identity)`.
- **Where public names hold.** `command.options()`, `request`, the graph, a source's `requests`, and `invoke`. An application's action reads public names too.
- **Name your option through its node.** `own_option(name)` returns the graph's node for your option, supplied or not, on each of those contexts, and `own_option_on(name, &command)` looks on another Command. Print `reported_spelling(&node)` on argv and `node.name()` for an invocation by name, and take a spelling you start a command with from the node. A sentence that names an option takes the spelling as a parameter, and leaves out a step whose option `own_option` does not find. A validator's issue names its input by `context.public_name`.
- **A removed option.** `edits.named("config").disable()` takes your option out of the application, and frees its name, spellings, and bindings for another one. Your code still reads it, as an operator who leaves it out would: its default, `None`, an empty list, `0`, or a Boolean's absent value. It never sees the option that takes the name, `own_option` finds nothing, and the option activates no middleware. An application cannot remove an option your Command requires, or one a group still needs. [A removed option](../../../docs/core/plugin-contract.md#a-removed-option) states each rule.
- **Keep spellings out of fixed text.** A description, `details`, and an example print as written, because core cannot tell which words name an option. Say an option's spelling where code runs, through its node.
- **The editor.** The derive gives an application one field per option of your options struct, or `edits.globals` and `edits.locals` when your plugin has both kinds. A struct that implements `GlobalInputs` by hand keeps compiling and takes edits by `named(...)` through `WithOptions`. To give its plugin the inherent call, implement `EditGlobals` with `type Editor = OptionEdits`.

[A plugin's own names](../../../docs/core/plugin-contract.md#a-plugins-own-names) states the rule for each reader.

### Handling an unknown long option

A search application can let an operator write `find --type note` or `find --type=note` for `find --eq=type:note`. Declare `eq` as a repeatable string option. The hook can then supply each filter in place, so the same validator and action see every spelling in order.

```rust
use std::ffi::OsString;
use loomcli_core::{OptionClaim, Plugin};

fn filters() -> Plugin {
    Plugin::new("filters").on_unknown_option(|option| {
        if option.path != ["find"] || option.spelling == "--fields" {
            return Ok(None);
        }
        let mut word = OsString::from(format!("--eq={}:", &option.spelling[2..]));
        if let Some(value) = option.value {
            word.push(value);
        }
        Ok(Some(OptionClaim::string().remap([word])))
    })
}
```

The hook sees the canonical path and the long spelling, including `--`. The candidate value is an `Option<&OsStr>`. When `attached` is true it holds everything after the first `=`, even an empty value. Otherwise it holds the next word if a string option could take it. `OptionClaim::string()` requires a value. `OptionClaim::flag()` rejects an attached value and leaves the following word alone. Omit `remap` to handle the occurrence directly. A replacement must be a complete option word, with any value attached. It cannot call the hook again or change a setting already applied, such as verbosity.

Return `Ok(None)` to let the next plugin try, or `Err(error)` to hold a failure. If every plugin declines, the usual error stands. Declared spellings keep precedence, and so does an option that a visible Command below the routed one declares. A bare `--` ends option parsing. Completion and invocation by name never call the hook. The application can describe its syntax in help. See the [shared hook contract](../../../docs/core/lifecycle-hooks.md#handling-an-unknown-long-option).

## Extensions

An extension is a typed fact a plugin defines, which a Command, an option, or an argument carries, and which the graph publishes under the extension's identity. The value type is plain data, `Serialize + DeserializeOwned`, so the graph and the manifest can hold it. The descriptor is a constant in a module of declarations alone, so a crate can supply values without installing the plugin:

```rust
use loomcli_core::{Collecting, CommandTarget, Extension, Issue};
use serde::{Deserialize, Serialize};

/// What `--explain` prints for a Command beside its description.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExplainFacts {
    /// The explanation.
    pub details: String,
    /// Example command lines.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub examples: Option<Vec<String>>,
}

/// One value per Command.
pub const EXPLAIN_COMMAND: Extension<CommandTarget, ExplainFacts> =
    Extension::new("@loom/explain/command");

fn one_word(tag: &String) -> Result<(), Vec<Issue>> {
    if tag.is_empty() || tag.contains(char::is_whitespace) {
        return Err(vec![Issue::new("Supply one word as a tag.")]);
    }
    Ok(())
}

/// A collecting extension: the author and every plugin may add values, which read back as a list.
pub const TAGS: Extension<CommandTarget, String, Collecting> =
    Extension::collecting("@acme/tagger/tags").check(one_word);
```

- `DESCRIPTOR.value(v)` makes a value, and a declaration carries it through `extend([...])`. The descriptor's `check` judges it at that call, so a rejected value panics at the author's line, or returns the fault from a hook's `extend`.
- A plugin lists the descriptors it defines in `Plugin::extensions([...])`.
- `read_extension(&node, &DESCRIPTOR)` reads a value back typed: `Option<V>` for an ordinary extension, and `Vec<V>` for a collecting one, the author's values first.
- A collecting extension is how one plugin supplies facts to another's projection. The help plugin adds each Command's details and examples to the manifest's `MANIFEST_COMMAND` from its attach hook, so the manifest carries them without depending on help.

```rust
use loomcli_core::{Application, Collecting, Command, CommandTarget, Context, Extension, Plugin, read_extension};

pub const TAGS: Extension<CommandTarget, String, Collecting> =
    Extension::collecting("@acme/tagger/tags");

/// Tags every Command that has an action with `cli`.
pub fn tagger() -> Plugin {
    Plugin::new("@acme/tagger")
        .extensions([TAGS])
        .on_command_attach(|command| {
            if command.has_action() {
                command.extend([TAGS.value("cli".to_owned())])?;
            }
            Ok(())
        })
}

let app = Application::new("notes")
    .plugins((tagger(),))
    .description("Keep notes.")
    .command(
        Command::new("add")
            .description("Add a note.")
            .extend([TAGS.value("write".to_owned())])
            .action(|context: Context| async move { context.out.print("added").await }),
    );
let graph = app.inspect().unwrap();
let add = graph.command(&["add"]).unwrap();
assert_eq!(read_extension(&*add, &TAGS).unwrap(), vec!["write", "cli"]);
```

## Views and overrides

Every byte a plugin writes goes through a view, so an application can restyle it. A plugin declares a view under an identity with `view(identity, View::new(...))`, lists it in `Plugin::views([...])`, and renders through it with `out.render`. An application replaces it with `override_view(&declared, replacement)` in `Application::overrides`; the first override in installation order wins, the application's ahead of every plugin's.

```rust
use loomcli_core::{
    Activation, Application, Context, DeclaredView, Inputs, MiddlewareContext, Next, Outcome,
    Plugin, RunOptions, View, override_view, view,
};
use loomcli_testing::{MockFields, mock_process};

/// The line `--whoami` prints, declared so an application can restyle it.
pub fn whoami_line() -> DeclaredView<str> {
    view("@acme/whoami/line", View::new(|name: &str, _| format!("You are {name}.\n")))
}

/// The plugin's options.
#[derive(Inputs)]
pub struct WhoamiOptions {
    /// Print who runs the application and exit.
    #[option(control)]
    pub whoami: bool,
}

async fn print_user(context: MiddlewareContext<WhoamiOptions>, _next: Next) -> Outcome {
    let name = context.host.env.get("USER").cloned().unwrap_or_default();
    context.out.render(name.as_str(), &whoami_line()).await
}

pub fn whoami() -> Plugin<WhoamiOptions> {
    Plugin::new("@acme/whoami")
        .options::<WhoamiOptions>()
        .views([whoami_line()])
        .middleware(Activation::options(["whoami"]), print_user)
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let app = Application::new("notes")
        .plugins((whoami(),))
        .description("Keep notes.")
        .overrides([override_view(
            whoami_line(),
            View::new(|name: &str, _| format!("user: {name}\n")),
        )])
        .action(|context: Context| async move { context.out.print("notes").await });
    let process = mock_process(MockFields::new().argv(["--whoami"]).env("USER", "ada"));
    app.run(RunOptions::new().process(process.clone())).await;
    assert_eq!(process.stdout_text(), "user: ada\n");
}
```

A plugin may also override another plugin's declared view, or a failure class's view with `override_view(failure::<F>(), FailureView::new(...))`, and register translators and failure encoders for a media type, as the formatter does for `application/json`.

## The explain plugin: options, an extension, middleware, and a hint

`--explain` explains the routed Command from its description and the `EXPLAIN_COMMAND` value it carries, and takes the invocation over without validating anything else. Its failure hook points an operator who typed an unknown option at that explanation. A crate can keep the extension in a module of its own, such as `explain::extension`, so an application's Command modules supply values to it. Here is the whole plugin in one block, with a run:

```rust
use loomcli_core::{
    Activation, Application, Command, CommandGraph, CommandNode, CommandTarget, Context, Error,
    Extension, Failure, FailureHookContext, Inputs, InvokedBy, MiddlewareContext, Next, Outcome,
    Plugin, RunOptions, UnknownOptionError, read_extension,
};
use loomcli_testing::{MockFields, mock_process};
use serde::{Deserialize, Serialize};

/// What `--explain` prints for a Command beside its description.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExplainFacts {
    /// The explanation.
    pub details: String,
    /// Example command lines.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub examples: Option<Vec<String>>,
}

/// `@loom/explain/command`.
pub const EXPLAIN_COMMAND: Extension<CommandTarget, ExplainFacts> =
    Extension::new("@loom/explain/command");

/// The plugin's options.
#[derive(Inputs)]
pub struct ExplainOptions {
    /// Explain the selected command and exit.
    #[option(short = 'e', control)]
    pub explain: bool,
}

/// The routed path, the description, then the details and examples the declaration carries.
fn lines(command: &CommandNode, graph: &CommandGraph) -> Result<Vec<String>, Error> {
    let routed = !command.path.is_empty();
    let description = if routed {
        command.description.clone()
    } else {
        graph.description.clone()
    };
    let mut lines = vec![if routed {
        format!("{} {}", graph.name, command.path.join(" "))
    } else {
        graph.name.clone()
    }];
    lines.extend(description);
    if let Some(explanation) = read_extension(command, &EXPLAIN_COMMAND)? {
        lines.push(explanation.details);
        lines.extend(
            explanation
                .examples
                .unwrap_or_default()
                .into_iter()
                .map(|example| format!("  {example}")),
        );
    }
    Ok(lines)
}

/// Explains the routed Command and drops `next`, which takes the invocation over.
async fn explain_command(context: MiddlewareContext<ExplainOptions>, _next: Next) -> Outcome {
    for line in lines(&context.command, &context.graph)? {
        context.out.print(&line).await?;
    }
    Ok(())
}

/// Points an operator who typed an unknown option at the explanation of the Command they reached.
fn explain_hint(failure: &dyn Failure, context: &FailureHookContext) -> Option<String> {
    if !failure.is::<UnknownOptionError>() || context.invoked_by != InvokedBy::Argv {
        return None;
    }
    let command: Vec<&str> = std::iter::once(context.application.as_str())
        .chain(context.path.iter().map(String::as_str))
        .chain(std::iter::once("--explain"))
        .collect();
    Some(format!("Run \"{}\" to explain this command.", command.join(" ")))
}

/// The explain plugin.
pub fn explain() -> Plugin<ExplainOptions> {
    Plugin::new("@loom/explain")
        .options::<ExplainOptions>()
        .extensions([EXPLAIN_COMMAND])
        .middleware(Activation::options(["explain"]), explain_command)
        .on_failure(explain_hint)
}

fn notes() -> Application<loomcli_core::NoInputs, loomcli_core::NoResult> {
    Application::new("notes")
        .plugins((explain(),))
        .description("Keep notes.")
        .command(
            Command::new("add")
                .description("Add a note.")
                .extend([EXPLAIN_COMMAND.value(ExplainFacts {
                    details: "The note's text is one argument.".to_owned(),
                    examples: Some(vec!["notes add \"Buy milk\"".to_owned()]),
                })])
                .action(|context: Context| async move { context.out.print("added").await }),
        )
        .action(|context: Context| async move { context.out.print("notes").await })
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let process = mock_process(MockFields::new().argv(["add", "--explain"]));
    notes().run(RunOptions::new().process(process.clone())).await;
    assert_eq!(
        process.stdout_text(),
        "notes add\nAdd a note.\nThe note's text is one argument.\n  notes add \"Buy milk\"\n"
    );

    let process = mock_process(MockFields::new().argv(["add", "--quiet"]));
    let code = notes().run(RunOptions::new().process(process.clone())).await;
    assert_eq!(code.get(), 2);
    assert_eq!(
        process.stderr_text(),
        concat!(
            "notes: Unknown option \"--quiet\". Supply a declared option; prefix a hyphenated path with \"./\".\n",
            "Run \"notes add --explain\" to explain this command.\n",
        )
    );
}
```

Points the case shows:

- **Activation.** The middleware joins the chain only when `--explain` is supplied, so every other run pays nothing for it.
- **Taking over.** The middleware never runs `next`, so the action does not run and the Command's own inputs are never validated: `jsonkit get --explain` explains `get` without the document `get` requires.
- **Reading an extension.** `read_extension` returns the stored value typed, or `None` for a Command that carries none. A stored value of another type is a declaration fault on the ordinary failure path.
- **The hint.** The hook receives every rendered failure, keys on its class with `is::<UnknownOptionError>()`, which walks the class chain, and interpolates only declared names, never a word the operator typed. An invocation by name, such as an MCP tool call, gets no hint.

## Testing a plugin

Test a plugin on a small application of its own, through `run` on a mock process, as the blocks above do. `loomcli_testing::assert_assembles` catches a declaration fault the plugin's hooks raise, and `middleware_context`, `failure_hook_context`, and `provider_context` build the context for one function when a unit test is clearer.

The [help Command tests](../../crates/loomcli-plugins/tests/suite/help_command.rs) check where a plugin attaches a Command and what it prints. The [localization tests](../../crates/loomcli-plugins/tests/suite/localization.rs) show how to set the operator's language on a mock process and check both output streams.
