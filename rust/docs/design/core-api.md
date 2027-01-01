---
description: The core API design of Loom CLI for Rust. How each reference concept takes its Rust form, the rules each one enforces and where, the run lifecycle, the host, the crate layout, and the feature map. The crates' code is the source of truth for signatures.
binds: rust
---

# Core API design

The [shared architecture](../../../docs/core/architecture.md) explains how the parts of Loom fit together. This page describes the Rust API of `loomcli-core` and its companion crates, including where each rule is enforced. For exact signatures, see the crates’ rustdoc. The [deviation register](../deviations.md) explains intentional differences from the TypeScript reference.

Conventions that hold everywhere below:

- **Builders consume and return.** Every authoring call takes `self` and returns the next value. Builder types carry `#[must_use]`, so a dropped result is a compiler warning (the reference's `discarded-declaration` lint).
- **Output types are `#[non_exhaustive]`.** A type Loom builds and the author reads has public fields and cannot be constructed outside Loom. A type the author builds is a builder.
- **Handlers are `Send + Sync + 'static` and return `Send` futures.** An action is `Fn(Context<I, R>) -> impl Future<Output = Outcome> + Send`, so `async fn` items and closures that capture nothing, `async |ctx| { ... }`, fit. A handler that captures state clones it into the future it returns: `move |ctx| { let shared = shared.clone(); async move { ... } }`. Stable Rust gives an `async move` closure that captures state no `Fn` impl whose future is `Send`, so that form does not compile.
- **A declaration fault at the author's call or attach panics** with `#[track_caller]`, at the author's line, with the whole Developer Diagnostic (80 columns) as the message: the Rust form of the reference's throw while a module evaluates, which never reaches `run()`. Every public method that can raise one carries `#[track_caller]`. A fault at build is returned: `inspect()` returns `Err(DeclarationError)`, `check()` collects every one, and `run()` renders it by build. A lifecycle hook's own calls never panic: each returns its `DeclarationError`, which the hook propagates as a build fault or handles ([section 8](#8-the-plugin-contract)).
- **Author code returns its failures.** A view, a failure view, an encoder, and the `on_failure`, `on_log`, and `on_live_regions` hooks return `Result` or a value that converts into one (`IntoRendered`, `IntoHints`, `IntoOutcome`), so the reference's fallback paths for a broken view, encoder, or hook have a source. A plain `String`, `()`, or hint value converts as `Ok`.
- **Names** keep the glossary's vocabulary in Rust casing. Where Rust forbids or a name is taken, the [naming table](#naming-differences) gives the substitute.

## 1. Authoring

### The model

`Application<I, R, S>` and `Command<I, R, S>` are the builders used by both dynamic declarations and derived inputs. `I` is the inputs struct the action reads (`NoInputs` until `inputs::<I>()`), `R` the declared result (`NoResult`, `ValueResult<V>`, `RowsResult<Row>`), and `S` the authoring state. Defaults make a finished declaration short to name: `Command<GetInputs>` is `Command<GetInputs, NoResult, Done>`.

| State | Reached by | Calls it offers |
| --- | --- | --- |
| `Configuring` | `Application::new` | `plugins()`, and every call `Fresh` offers |
| `Fresh` | `Command::new`; any call on `Configuring` | arguments, children, options, globals, results, action |
| `Group` | `command()` | arguments, children, options, results, action |
| `Done` | `action()` | `extend()`; `views()` when a result is declared |

`Open` and `TakesGlobals` are sealed marker traits over the states, each with a `#[diagnostic::on_unimplemented]` message that names the rule. Arguments and children are available in every open state. `Group` records that an explicit child was attached. The finished declaration determines whether the Command is a group. Both `argument()` and `inputs::<J>()` return a builder in `<S as State>::Declared`, preserving `Group` after a child is attached.

### Application

| Reference | Rust | Available in |
| --- | --- | --- |
| `new Application(name)` | `Application::new(name)` | |
| `options.plugins` | `.plugins(list)` | `Configuring` only, so once and first |
| `options.description` | `.description(text)` | open states |
| `options.version` | `.version(text)` | open states |
| `options.extensions`, `extend()` | `.extend(list)` | every state |
| `options.views` | `.overrides(list)` | open states |
| `options.translators` | `.translators(list)` | open states |
| `options.uses` | `.uses(list)` | open states |
| `options.log.redact` | `.log_redact(paths: &[&str])` | open states |
| `options.shutdown.timeout` | `.shutdown_timeout(ms: u32)` | open states |
| `options.rendering` | `.rendering(RenderingPolicy)` | open states |
| `argument(name, config)` | `.argument(name, Arg::…)` | open states |
| `option(name, config)` | `.option(name, Opt::…)` | open states |
| `options(set)` | `.options(&set)` | open states |
| `globalOption(name, config)` | `.global_option(name, Opt::…)` | `TakesGlobals` |
| (types of globals) | `.globals::<G: GlobalInputs>()` | `TakesGlobals` |
| (inferred inputs) | `.inputs::<I>()` | `I = NoInputs`, open states |
| `exclusive`, `oneRequired`, `requiredTogether` | `.exclusive(&[..])`, `.one_required(&[..])`, `.required_together(&[..])` | open states |
| `requires(option, ...needed)` | `.requires(option, &[..])` | open states |
| `stdin(config)` | `.stdin(Stdin::new()…)` | open states |
| `passthrough(config?)` | `.passthrough(Passthrough::new()…)` | open states |
| `needsTerminal()` | `.needs_terminal()` | open states |
| `command(child)` | `.command(child)` | open states |
| `result({views})`, `rows({views})` | `.result(ResultViews)`, `.rows(RowViews)`; `ValueResult<V>` carries views when `V: Serialize + 'static` | `R = NoResult`, open states |
| `views(replacements, {default, piped})` | `.views(ResultViews or RowViews)`, default and piped view inside the record | `R: CarriesResult`, every state |
| `action(handler)` | `.action(handler)` | open states |
| `name`, `inspect()`, `check()`, `run()`, `invoke()` | `.name()`, `.inspect()`, `.check()`, `.run(RunOptions) -> BoxFuture<'static, ExitCode>` (the run takes its place in its signal lane at the call, as the reference's `run()` does before its first await), `.invoke(path, values, options, process)` | every state |
| (no runtime of its own) | `.main()` builds a current-thread runtime, runs on the real process, then calls the real process's exit listeners with the code; on a thread that already drives a tokio runtime it panics with the `@loomcli/core/entry-point` diagnostic | every state |
| (a runtime of its own) | `.main_async()`, awaited inside the author's runtime (`#[tokio::main] async fn main() -> ExitCode { app().main_async().await }`): `run` on the real process, then the exit listeners, as `.main()` does. Awaiting `run` alone calls no exit listener, so a process-scoped `on_shutdown` handler would not run at a normal end | every state |

A `list` is `impl IntoList<T>`: an array or `Vec` of one type, or a tuple of up to 32 mixed types, each element `Into<T>`. A tuple is how `plugins((help().command(true), version(), …))` holds settings builders of different types; a longer mixed list is a `Vec` of converted values, `vec![help().into(), version().into(), …]`.

Each state bound sits in the method's `where` clause rather than the impl header, so a call the state removes, such as `.command(x).global_option(..)` or `.action(h).option(..)`, reports the bound's `#[diagnostic::on_unimplemented]` message (E0277) instead of a bare "method exists but its trait bounds were not satisfied" (E0599). A return type names no projection through a bounded trait: the state after a call that removes nothing is `<S as State>::Declared`, which every state defines (`Done`'s is `Done`), so the projection resolves before the `Open` bound is judged. The result calls are bounded the same way: `result()` and `rows()` by `R: NoResultYet`, `views()` by `R: CarriesResult`, each with its own message, and `compile_fail` doctests on the three traits keep the messages reachable. A function that returns a group Command with no action names it `GroupCommand<I, R>`, an alias for `Command<I, R, Group>`, and a group Application `GroupApplication<I, R>`, an alias for `Application<I, R, Group>`.

### Command

| Reference | Rust |
| --- | --- |
| `new Command(name)` | `Command::new(name)` |
| `options.description` | `.description(text)` |
| `options.hidden` | `.hidden()` |
| `options.deprecated` | `.deprecated(message)` |
| `options.extensions`, `extend()` | `.extend(list)` |
| `options.uses` | `.uses(list)` |
| `alias(...names)` | `.alias(name)`, once per alias |
| `visibleAlias(...names)` | `.visible_alias(name)`, once per alias |
| every other call | as on Application, minus `global_option`, `globals`, `plugins`, and the Application-only facts |

A named `Command` builder in an `Open` state takes either alias setter. `.alias("dir")`
declares an unadvertised alias. `.visible_alias("ls")` declares a visible alias that help,
the man page, completion, and the manifest can show beside the canonical name. Both take
one `&str` per call. A repeat of the Command's own name adds nothing. When both setters
declare a name, it is visible and keeps its place from the first call. A visible alias is
an alias in every other respect. The routed path, diagnostics, the validation context,
and the candidate list of a routing error hold canonical names alone.

Each setter checks the portable-name rule at its call. Attaching a child checks its name
and both kinds of aliases against the names and aliases of its siblings. A fault marks
the single name in `.alias(name)` or `.visible_alias(name)`, using the visible form for
a sibling collision on a name declared by both setters.

A Command with an action may declare arguments and attach children in either order. The root may also declare arguments beside a plugin's Commands. A group has children and no action. Its declaration may carry local options, and any argument, stdin, passthrough mode, or terminal need is a `command-without-action` fault. Attach checks a child, and graph build checks the root and hook contributions.

### Passthrough and terminal need

`Passthrough::new()` declares the mode. `.description(text)` on that builder supplies the optional description for help, man pages, and the manifest. `passthrough(Passthrough::new().description(text))` sets that declaration on the Command or the root. Each setting applies only to the declaration that sets it. Both setters require an open declaration and fault on a second call. A typed input may declare passthrough through `#[passthrough]`. The terminal need is declared through `needs_terminal()`.

The default passthrough requires valid UTF-8. `Passthrough::new().native()` accepts every OS word. A derived `#[passthrough]` field remains text-only. The native setting affects which OS words a run accepts, leaving the JSON shape unchanged.

The first bare `--` ends routing and option parsing. With passthrough enabled, every later word reaches the action in `Context::passthrough` in order, including any empty word or later `--`. With the mode off, the parser reads those words as positional arguments. A word that has no argument slot raises `UnexpectedArgumentError` with exit 2. When the routed Command has arguments and the mode is off, `UnknownOptionError` suggests passing the word as an argument after `--`.

`needs_terminal()` requires terminal stdin and stderr outside CI. A redirected stdout or the operator's choice to turn questions off has no effect on that requirement. A Command that needs a terminal always fails with `TerminalUnavailableError` on an invocation by name, even when the calling action runs at a terminal. Help and the man page include the requirement, and opting the Command in as an MCP tool raises `@loomcli/plugins/mcp/tool-needs-terminal` during graph build.

### Options

`Opt::string()`, `Opt::boolean()`, `Opt::count()`, and `Opt::content()` return `StringOpt`, `BooleanOpt`, `CountOpt`, and `ContentOpt`. Each has only the setters its kind takes, so `type`-dependent key exclusions are type errors.

| Reference key | Rust setter | Kinds |
| --- | --- | --- |
| `type` | the constructor | all |
| `description` | `.description(text)` | all |
| `cli` | `.cli(bool)` | all |
| `hidden` | `.hidden()` | all |
| `deprecated` | `.deprecated(message)` | all |
| `control` | `.control()` | all |
| `short` | `.short(letter)` | all |
| `shortOnly` | `.short_only()` | all |
| `aliases` | `.aliases(names)` | all |
| `visibleAliases` | `.visible_aliases(names)` | all |
| `extensions` | `.extend(list)` | all |
| `env` | `.env(names)` | all |
| `envDelimiter` | `.env_delimiter(text)` | string, content |
| `envAllowEmpty` | `.env_allow_empty()` | string |
| `required: true` | `.required()` | string, content |
| `required: 'non-interactive'` | `.required_when_non_interactive()` | string |
| `multiple` | `.multiple()` | string, content |
| `arity` | `.arity(words: usize)` | string |
| `lastWins` | `.last_wins()` | scalar string |
| `default` | `.default(value: impl Into<DefaultValue>)` | string |
| `implied` | `.implied(text)` | string |
| `validate` | `.validate(validator)` | string |
| `validateOmitted` with `validate` | `.validate_omitted(validator: impl OmissionValidator)` | string |
| `polarity` | `.polarity(Polarity::…)` | Boolean |
| `interaction` | `.interaction()` | Boolean |
| `color` | `.color()` | Boolean |
| `plain` | `.plain()` | Boolean |
| `verbose` | `.verbose()` | count |
| `quiet` | `.quiet()` | count |
| `background` | `.background()` | string |
| `stdin` | `.stdin()` | content |
| `min`, `max` | `.min(n)`, `.max(n)` | content |

`option()` takes `impl Into<OptionDecl>` (all four builders). `global_option()` and a plugin's `option()` take `impl Into<GlobalOptionDecl>`, which `ContentOpt` does not implement.

`.aliases(["mb"])` sets the list of unadvertised aliases. `.visible_aliases(["minimum"])`
sets the list of visible aliases. Each setter accepts `impl IntoIterator<Item = impl Into<String>>`
and replaces its own list. Both work wherever the option builder is accepted, including
local, global, plugin, and lifecycle hook declarations and entries in an `OptionSet`.
Each alias binds the same option with the long forms its polarity generates. A Boolean
with `Polarity::Both` accepts `--colour` and `--no-colour` for `colour`, and one with
`Polarity::Negative` accepts just `--no-colour`. `locate()` resolves aliases of both
kinds as routing and parsing do. Validation reports the option's own spelling.

Loom considers unadvertised names first, then visible names, in each list's order. A name
in both lists is visible and keeps its first place. An alias whose first long form the
option already accepts adds nothing. For a `Both` option named `color`, `no-color` is
such a repeat and adds no `--no-no-color`. If an alias's first form is new and a later
form already belongs to the same option, the alias stays and the shared spelling keeps
its existing binding.

The declaring call checks each alias against the declared-name rule. For options a
lifecycle hook contributes, that check runs at graph build. The ordinary scope checks
cover both lists and their generated forms. Names in `.aliases(...)` are
checked before names in `.visible_aliases(...)`, and the first bad name is marked in its
list. A spelling collision on a visible alias marks its first occurrence in
`.visible_aliases(...)`, including when both lists carry the name. A declaration with
`.short_only()` faults when either alias list is non-empty. The derive rejects either
attribute beside `short_only`.

The plain mark is `Opt::boolean().plain()` or `#[option(plain)]` on one global Boolean option. The marked option takes positive long spellings. It carries neither an environment or configuration binding nor a color or interaction mark. The `plain` Cargo feature exposes `loomcli_plugins::plain::{plain, PlainOptions}`, which declares the `--plain` control option.

### Option value arity

`Opt::string().arity(2)` declares an option whose occurrence takes two separate words.
The same builder works for local, global, plugin, and hook declarations. An arity is a `usize`
of at least 2. The declaring call reports `@loomcli/core/option-arity` for a smaller count.
`implied`, `validate_omitted`, `background`, and `env_allow_empty` are incompatible with `arity`.
A scalar arity option may bind an environment variable with `env` and `env_delimiter` together.
A multiple arity option takes no environment binding. The declaring call uses `option-config`
for incompatible setters and `env-delimiter` for an empty delimiter.

```rust
use loomcli_core::{Command, Context, Opt};
use loomcli_validators::integer;

let draw = Command::new("draw")
    .option("resize", Opt::string().arity(2).validate(integer()))
    .option("point", Opt::string().arity(2).multiple().validate(integer()))
    .action(|ctx: Context| async move {
        let resize = ctx.option::<Option<Vec<i64>>>("resize")?;
        let points = ctx.option::<Vec<Vec<i64>>>("point")?;
        ctx.out.print(&format!("{resize:?} {points:?}")).await
    });
```

The by-name accessor reads one `Vec<T>` per occurrence. `T` is `String` or the validator's
`Output` for one word. A scalar option reads as `Option<Vec<T>>`, even when required or defaulted.
`InputValues::required_option::<Vec<T>>(name)` reads the required value directly. A multiple
option reads as `Vec<Vec<T>>` in occurrence order. The outer vector is empty when the option
is omitted and has no default. These shapes use the existing accessors for runtime arities.
Derived fields use fixed-size arrays so the action can destructure a group at its declared size.

`#[option(arity)]` takes the count from the array field type. The explicit flag also lets an
unmarked field keep reading an array that its validator returns for a single word.

```rust
use loomcli_core::Inputs;
use loomcli_validators::integer;

#[derive(Inputs)]
struct DrawInputs {
    #[option(arity, last_wins, validate = integer())]
    resize: Option<[i64; 2]>,
    #[option(arity, short = 'p', required, validate = integer())]
    point: Vec<[i64; 2]>,
}
```

A bare `[T; N]` is required unless it declares a default. `Option<[T; N]>` is optional,
with `non_interactive` available for conditional presence. `Vec<[T; N]>` declares `multiple`,
and `required` means at least one occurrence. The derive expands to `.arity(N)` and reads the
same validated vectors as the by-name accessor, converting each to `[T; N]`. The reverse
conversion in `Inputs::into_values` writes the same vector shapes so a test context supports
both reads. The derive checks the field shape, the validator's output type per word, and
incompatible facts at compile time. It rejects a literal count below 2. The declaring call
checks a count from a constant expression.

Defaults hold raw strings. Use `.default(["800", "600"])` or a `Vec<String>` for one
occurrence and `.default([["0", "0"], ["3", "4"]])` or a `Vec<Vec<String>>` for multiple
occurrences. `DefaultValue::Many` holds one group and `DefaultValue::Tuples` holds several.
The declaring call checks the default's shape and the length of each group under `option-config`.
The derive takes the same arrays as `default = ["800", "600"]` or `default = [["0", "0"]]`
and checks literal lengths when the field's count is a literal. A default's words pass the
validator in the default phase, even on runs that supply the option.

Each occurrence reads exactly its declared count after a long spelling or a value letter that
ends a short group. An attached value raises `UnexpectedValueError`. An option word, the bare
`--`, or the end of the line before the count raises `MissingValueError`. Routing rebinds an
occurrence to a child's option only when the value classes match, including the arity count.
The [arity rules](../../../docs/core/options.md#option-value-arity) govern usage grouping, default
display, environment fact, and man-page binding lines. MCP uses a fixed-length array of the
one-word schema, wrapped in an outer array for a multiple option.

### Last occurrence wins

`Opt::string().last_wins()` and `#[option(last_wins)]` let a scalar string option keep its
latest argv occurrence across all spellings. The flag works with arity, with an implied value,
or on the background-marked option. The `multiple` builder combination is an `option-config`
fault. The derive rejects `last_wins` on a collected field or an input of another kind.
Without the flag, a repeated scalar option raises `RepeatedOptionError`.

The winning occurrence supplies the whole value, including all words of an arity option. Core
validates and records the winner and discards superseded occurrences without logging their values.
Declared implied values still validate in the default phase. An implied-value note belongs to
its occurrence. A later occurrence that replaces it clears the note. Every occurrence reads
its words and keeps its structural faults. A faulted occurrence supplies nothing, and any such fault
leaves the option absent from a plugin middleware's `own_options`. The middleware's `spellings`
records the winning spelling. The background choice also follows the winner, including when
its value leaves the choice to the ordinary background detection. Input-source precedence and
the rules for invocation by name stay the same.

Routing ignores `last_wins` when comparing value classes. A parent's own option rebinds to the
routed Command's option of the same spelling and value class. The routed declaration decides
whether a later occurrence replaces or repeats. A global last-wins option keeps the last
occurrence before the first bare `--` across all routing layers.

`locate` reads a later occurrence the way it reads the first. Its `typed` words hold the latest
completed occurrence followed by any words of the open occurrence. Completion offers the option
again after a completed occurrence. Help, man pages, and MCP use the scalar option's ordinary shape.
See [Last occurrence wins](../../../docs/core/options.md#last-occurrence-wins).

### Option sets

`OptionSet::new()` starts an empty local option set. Its `option(name, Opt::…)` call takes
the same builders as `Command::option`. Its `exclusive`, `one_required`, `required_together`,
and `requires` calls relate options already declared in the set. `exclusive` allows at most
one member to claim the group. `one_required` needs at least one supplied member, and
`required_together` needs all members whenever one is supplied. `requires` has a single
trigger. Each call consumes and returns the set, which is `Clone` and `#[must_use]`.
Cloning a set lets an author add options or groups to one copy while retaining the original
declaration. [Option-set reference](../../../docs/core/options.md#sharing-options)

```rust
let output = OptionSet::new()
	.option("json", Opt::boolean())
	.option("yaml", Opt::boolean())
	.exclusive(&["json", "yaml"]);
let list = Command::new("list").options(&output);
let show = Command::new("show").options(&output);
```

`Command::options(&set)` and `Application::options(&set)` borrow the reusable value. Each call
declares the set's options in their declaration order, followed by its groups in group order,
at the position of the call. Each Command gets its own declarations. An empty set adds no
declarations. A later group call can relate a set member to another local option. The action
can read the values by their declared names. Each Command, including a parent or child that
shares a set, applies it explicitly. Every projection reads the resulting options and groups
as if they had been declared one at a time. [Typed option sets](#typed-option-sets)

A set holds local options, including a content option that claims stdin. Arguments, standalone
stdin, passthrough, and globals have their own declarations. `options(&set)` has the same
authoring states as `option()`. A hook applies a set with `AttachedCommand::attach_options(&set)`.

`set.with_options(|edits| …)` returns a set with options edited, under
[the shared rules](../../../docs/core/options.md#editing-a-sets-options). The closure receives an
`OptionEdits`, whose `named(declared_name)` returns the `OptionEdit` for one option. Each setter
states one property and returns the edit, so calls chain and the closure's body is a block:

```rust
let labels = stamp_options.with_options(|edits| {
	edits.named("stamp").rename("label").short('l').aliases(["legacy"]);
});
```

| `OptionEdit` method | Reference |
| --- | --- |
| `cli(bool)` | `cli` |
| `rename(impl Into<String>)` | `name` |
| `short(char)` | `short: 'l'` |
| `remove_short()` | `short: false` |
| `aliases(impl IntoIterator<Item = impl Into<String>>)` | `aliases`, an empty list included |
| `visible_aliases(impl IntoIterator<Item = impl Into<String>>)` | `visibleAliases`, an empty list included |
| `extend(list)` | `extensions`, one layer per `with_options` call |
| `disable()` | `false` in place of the edit, which [removes the option](../../../docs/core/options.md#removing-an-option) |

`disable()` returns nothing, so no call chains after it. In one closure it wins over every property stated before it, and a property stated after it is the `option-already-removed` fault, as an edit in a later `with_options` is. A typed field stays on the editor after a removal, because the editor's type does not change, so that fault is raised at the call and not by the compiler.

The builder and the edit both take a Boolean so an edit can restore [CLI input](../../../docs/core/options.md#options-supplied-by-the-host) with `.cli(true)` after an earlier `.cli(false)`.

Of `short` and `remove_short` in one closure, the later call wins. A letter outside ASCII is the
`option-config` fault of `Opt::short`, raised where the edit is judged.

A builder knows its names only at run time, so a name the set never declared is the
[call-time `option-edit-unmatched` fault](../../../docs/core/declaration-faults.md#at-the-call).

The set checks each entry as it is added, with the option name checked before its settings.
Ordinary local option faults apply within the set, including duplicate names, spellings,
variables, and stdin claims, invalid extension values, and conflicting extension descriptor
identities. Group calls use the same checks as a Command, with `An option set` as the diagnostic
subject. They require at least two distinct local options. An exclusive group cannot contain
an individually required option, including a content option with a positive minimum. Applying
a set checks each entry against the receiver's options and its stdin claim,
extension descriptors, and, on the root, its globals. A set member that shares a name with a
Command's own option or an existing global raises `option-declared-twice` at the call that
brings them together. The TypeScript reference's primary signal is a compile error at
`options()`. Rust applies the existing derive rule that duplicate names are call faults.
Attach and build check the applied options as local options. A finding
on a set entry shows that entry alone, with the applying `options` call and Command when
applicable. Validators judge defaults and implied values at run start, and a fault identifies
the Command that applied the entry being checked. A set from an incompatible copy of
`loomcli-core` has a different Rust type, so the compiler rejects it at the call.

### A one-way requirement

`.requires("password", &["user", "host"])` requires both `user` and `host` when `password`
is supplied. Either needed option can be supplied independently of `password`. Each name is a
declared local option name, including when the call appears on the root, an attached Command,
an option set, or the `Declarations` builder used by `Inputs`. The same declaration can be
written as `#[inputs(requires("password", "user", "host"))]`. A requirement leaves option
values and their Rust types as declared. [One-way requirement reference](../../../docs/core/options.md#a-one-way-requirement)

`option-group` faults at the declaring call cover an empty needed slice, an undeclared local
option, repeated names, and an option named among its own requirements. The call checks each
name in order. Repeating the first name reports a self-requirement. An exclusive group and a
requirement that share any two members conflict whichever comes first. A repeated requirement,
two requirements that need each other's option, and a requirement of an individually required
option are allowed. A hook's call returns the same declaration fault without adding a group.

An option supplied by argv, the environment, or the configuration source triggers its
requirement. A Boolean at its absent value does not trigger it. Every supplied needed option
counts, including a supplied `false`, zero, or empty list. Invocation by name uses its normal
lowering rules before the check. Defaults and automatically attached stdin do not supply
options, and a value that stays supplied despite a validation issue still counts. Input tiers
are independent across the two sides. If an exclusive group withdraws any member of the
requirement, core skips the whole requirement. An unanswered configuration request leaves that
option unknown and suppresses a missing-option report for that member.

Core reports each broken requirement after individual input problems, in group declaration
order, as a group problem with reason `requires` in the exit-2 `InputError`. The `inputs` and
`spellings` list the option first and then every needed option, and `supplied` lists the members
that were supplied. Argv failures use reported spellings. Named invocations use public names.
The sentence names only the needed options still lacking, and labels the triggering option's
source when it came from the environment or configuration.

```text
Option "--password" requires option "--user". Supply it as well, or remove "--password".
```

Inspection publishes `{ "kind": "requires", "option": "password", "requires": ["user"] }`.
The manifest publishes the same entry, and help and the man page print
`Use --password only with --user.` The manifest, help, and the man page omit a group that
includes a hidden member or an option without CLI input. Inspection publishes every group.
The man page prints the same group sentences as help, each in its own paragraph after the
option entries, with the piped-stdin caveat when a member claims stdin. Completion continues
to suppress siblings only for exclusive groups.

An MCP tool projects a requirement in `allOf` when it exposes every member and the members
have no environment binding or potentially binding extensions. MCP's own extensions and
completion's `COMPLETION_INPUT` value hint do not bind values. The constraint uses
`dependentRequired` when the trigger is a scalar string or content option and each needed
option is one too or a Boolean of `both` polarity. Otherwise it uses `anyOf` with the negated
trigger claim and an `allOf` of the needed options' named-value presence predicates.
Excluding the trigger removes the constraint.
Excluding a needed option while keeping the trigger raises
`@loomcli/plugins/mcp/required-input-excluded` at graph build, even when the trigger is hidden
and can be supplied by the server's sources.

### Arguments and stdin

`Arg::string()` and `Arg::content()` return `StringArg` and `ContentArg`.

| Reference key | Rust setter | Kinds |
| --- | --- | --- |
| `description` | `.description(text)` | both |
| `variadic` | `.variadic()` | both |
| `required: true` | `.required()` | both |
| `required: 'non-interactive'` | `.required_when_non_interactive()` | string |
| `default` | `.default(DefaultValue)` | string |
| `validate` | `.validate(validator)` | string |
| `validateOmitted` | `.validate_omitted(validator)` | string |
| `extensions` | `.extend(list)` | both |
| `stdin`, `min`, `max` | `.stdin()`, `.min(n)`, `.max(n)` | content |

An argument builder has no `hidden`, `deprecated`, `control`, `env`, or spelling setter, so the reference's `ArgumentKeyConstraint` is a type error. A standalone `stdin()` takes `Stdin::new().description(text).required()`.

Without a variadic, words fill arguments from the start in declaration order. After a variadic, only unconditionally required scalar string arguments are allowed. Core fills those arguments from the end first, then fills the arguments before the variadic from the start. The variadic receives the words between. The required-before-optional rule applies through the variadic, so an optional variadic can precede a required scalar argument.

### Completion value hints

`loomcli_plugins::completion::extension` exposes two single-value descriptors with the
`completion-extension` feature. `COMPLETION_INPUT` is an
`Extension<OptionTarget, CompletionInputHint>` with identity `@loomcli/plugins/completion/input`.
`COMPLETION_ARGUMENT` is an `Extension<ArgumentTarget, CompletionArgumentHint>` with identity
`@loomcli/plugins/completion/argument`. A Command library can declare either hint with the
extension feature alone. `completion()` registers both descriptors when installed. Help and
MCP depend on the extension feature for the Command argument hint and the option descriptor's
identity, respectively.

Both hint types are `#[non_exhaustive]` enums. Each value selects one variant.

| Variant | Extension value in `inspect()` | What completion offers |
| --- | --- | --- |
| `Files` | `{ "files": true }` | File and directory names, as with an input that declares no hint |
| `Extensions(Vec<String>)` | `{ "extensions": ["json", "yaml"] }` | Directory names and file names ending in a dot followed by a listed extension. The match is case-sensitive. |
| `Directories` | `{ "directories": true }` | Directory names |
| `Nothing` | `{ "none": true }` | No words or file names for the input |
| `Commands` (argument only) | `{ "commands": true }` | The listed children of the Command the argument's earlier words reach |
| `Values(String)` | `{ "values": "task" }` | Values the named completer returns at Tab time |

`CompletionInputHint::extensions(names)` and `CompletionArgumentHint::extensions(names)`
each take `impl IntoIterator<Item = impl Into<String>>`. An extension list contains at least
one name. Each name omits its leading dot and starts
with an ASCII letter or digit. The rest may contain ASCII letters, digits, `.`, `_`, `+`, and
`-`, as in `tar.gz`. An empty list or malformed name raises `@loomcli/core/invalid-extension-value`
at the declaration that carries it. The compiler rejects a descriptor on the wrong target or
`Commands` as an option's hint.

```rust
use loomcli_core::{Arg, Command, Opt};
use loomcli_plugins::completion::extension::{
	COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint, CompletionInputHint,
};

let load = Command::new("load")
	.option("config", Opt::string().extend([COMPLETION_INPUT.value(
		CompletionInputHint::extensions(["json", "yaml"]),
	)]))
	.argument("folder", Arg::string().extend([
		COMPLETION_ARGUMENT.value(CompletionArgumentHint::Directories),
	]));
```

For derived inputs, `extensions = [...]` on the field takes the same descriptor values.
The hint applies to each word of an arity option. A closed set in the input's schema takes
precedence over the hint. When a word can start either an argument or a child Command, matching
children take precedence over a file extension or directory filter.

`Commands` starts at the application root and routes through the words `locate` has already
assigned to that argument. Canonical names and aliases route, including those of hidden or
deprecated Commands. An unknown word yields no matches. The offered children follow the
ordinary Command completion rules for visibility, aliases, and prefix matching.
When the position also offers children of the current Command, those come first and each word
appears once.
`help().command(true)` adds `CompletionArgumentHint::Commands` to its `command` argument,
so installing both plugins completes a Command path after `help`.

The hint affects shell completion only. It leaves input validation and binding alone and is
inert without the completion plugin. `inspect()` reports it as an ordinary extension value,
and the manifest omits it. [Value hints reference](../../../docs/plugins/completion.md#value-hints)

### Named completers

With the `completion` feature, `loomcli_plugins::completion::completion()` returns a
`Completion` settings builder. `completion().completer(name, handler)` registers a named completer. Calls
for different names accumulate, and the last registration for a name supplies its handler.
`Completion` converts into `AnyPlugin` for `Application::plugins`, and `.plugin()` builds
the `Plugin` directly.
An input refers to the function by name with `Values(name)` on either hint type. The graph
stores the name as plain data, so a Command library needs only `completion-extension` to
declare the hint.

```rust
use loomcli_core::{Application, Arg, Command, Opt};
use loomcli_plugins::completion::{CompleterContext, CompletionValue, completion};
use loomcli_plugins::completion::extension::{COMPLETION_ARGUMENT, CompletionArgumentHint};

let show = Command::new("show")
	.option("project", Opt::string())
	.argument("id", Arg::string().extend([
		COMPLETION_ARGUMENT.value(CompletionArgumentHint::Values("task".into())),
	]))
	.action(|_| async { Ok(()) });
let completion = completion().completer("task", |ctx: CompleterContext| async move {
	let project = ctx.typed.options.get("project").and_then(|words| words.first());
	let value = match project.and_then(|word| word.to_str()) {
		Some("cli") => CompletionValue::new("T-1").description("Fix the build."),
		_ => CompletionValue::new("T-2"),
	};
	Ok([value])
});
let app = Application::new("tasks").plugins((completion,)).command(show);
```

A handler is `Fn(CompleterContext) -> Fut + Send + Sync + 'static`. `Fut` implements
`Future<Output = Result<I, Error>> + Send + 'static`. `I` implements `IntoIterator`, and
its item type implements `Into<CompletionValue>`. `String` and `&str` convert to values
without descriptions. `CompletionValue::new(value)` takes text convertible to `String`.
Its optional `.description(text)` sets the text displayed beside the value.
The `#[non_exhaustive]` `CompleterContext` owns `word: String`, `typed: TypedInputs`,
`host: Arc<Host>`, and `signal: RunSignal`. `word` is the position's prefix, so `--id=ab`
gives `ab`. `typed` includes the previous words of the input being completed and of other
inputs, as [locate](#locating-a-word) reports them. The host and signal belong to the run.

Only `__complete` calls a named completer, for an option value or an argument, including
an argument that shares its position with child Commands. A closed set in the input's
schema takes precedence. The answer offers values starting with `word`, under the same
exact-or-omitted rules as a closed set. Empty values are omitted before the lead is attached.
Matching child Commands come first, followed by the raw completer values in iteration order.
The answer offers a word once and ends with directive `4`, including when the handler returns
an empty collection.

A handler that returns `Err` supplies no values and emits the `warn` event
`A completer failed, so completion offered no values.` with fields `completer` and `error`.
When the answer has no matching child Commands, a failed completer yields
directive `1`. When children match, the answer offers them with directive `4`. Run cancellation
ends the wait and yields the same answer without a warning.

A `Values` hint takes any nonempty name. An empty name raises
`@loomcli/core/invalid-extension-value`. When the plugin is installed, a hint that names an
unregistered completer raises `@loomcli/plugins/completion/unknown-completer` at graph build,
even if the input has a closed set. The build reports the first undefined name. It checks
global options, then the root Command's options and arguments, then each child Command's
options and arguments in graph order. The sentence names the input and ends with
`names completer "<name>", which the completion plugin does not register.`
The correction reads `Register a completer named "<name>" with completion().completer, or name one it registers.`
[Named completers reference](../../../docs/plugins/completion.md#named-completers)

### Input sources

Precedence is the reference's: a token, then the environment, then the configuration source, then the declared default. An environment binding is the `env` setters above, read under the reference's rules: the first name holding a non-empty value (or, under `env_allow_empty`, the first defined name), a string as it is, a multiple option's value split at its delimiter, a Boolean through the `true`/`false`/`yes`/`no`/`y`/`n`/`on`/`off`/`1`/`0` grammar, and a count as ASCII digits; a value outside its grammar is the option's `invalid` problem, naming the variable. The configuration source is the single slot a plugin claims with `Plugin::source(ConfigurationSource::new(&BINDING, resolver).schema(schema))`; the binding is an option-target extension descriptor and the resolver answers `BTreeMap<String, SourceAnswer>` (`SourceAnswer::new(value, label).directory(dir)`) by option name. Core reaches the slot through `inputs::sources::SourceSlot`, the erased form a `ConfigurationSource` takes once `Plugin::source` claims it: the resolver receives a `SourceContext<O>` whose `options` are the claiming plugin's own validated options extracted as `O`, and whose `out` and `log` are the run's, the log tagged with the plugin. A resolver's foreign error is offered to the translators before it becomes the plugin's `foreign-throw` fault. The hidden `__private::install_source(app, plugin, &BINDING, own, resolver)` installs a source with untyped options for a test. Option groups withdraw lower-tier members before validation.

`SourceAnswer::new(value, label).strict()` sets the answer's `pub strict: bool` field, which defaults to
`false`. With the flag off, core drops a rejected answer, logs the rejection at debug, and
applies the option's fallback.
With the flag on, a validator rejection or an unreadable content path produces an ordinary
`invalid` input problem and exit code 2. The diagnostic names the option and the source label,
with the issue's item or word position where applicable. A strict answer produces no `-v` line.
Core validates the answer once in the ordinary input pass, using the answer's directory when
supplied. An exclusive group can still withdraw a strict answer before validation. [Reference input sources](../../../docs/core/input-sources.md#configuration-sources)

For a scalar arity option, the environment splits on the declared delimiter, preserves empty
items and whitespace, and requires exactly `arity` items. An empty variable is unset. A
nonempty value with the wrong count produces an `invalid` problem that names its variable.
A configuration source uses `SourceValue::List(Vec<String>)` for one group and
`SourceValue::Tuples(Vec<Vec<String>>)` for multiple groups. The wrong shape or a group of the
wrong length raises `source-answers`. The configuration plugin accepts arrays in these shapes
and converts each string or number by its ordinary string rule. For a wrong-shaped non-strict
value, the source logs a debug line such as `Use an array of 2 strings or numbers.` and the
option falls through without an answer. If the validator rejects one word of a non-strict
answer, the whole answer drops. Either failure fails the run in [strict mode](../../../docs/plugins/config.md#the-strict-setting).
See [Linking an option](../../../docs/plugins/config.md#linking-an-option) for the accepted shapes.

### Configuration plugin

`config::configuration(settings)` returns the configuration plugin and its `Provider<T>`.
The plugin answers options bound with `CONFIG_INPUT` and shares one lazy read per run with the
provider. `ConfigurationSettings::<T>::new(schema)` takes the file's input-side JSON Schema
or `None`. The schema describes the file for the manifest, the link check, and unknown-key
reporting. The serde type `T` validates and deserializes the file.

The `config` feature reads JSON and JSONC. The `config-toml` feature exposes
`loomcli_plugins::config::toml::TOML`, and `config-yaml` exposes
`loomcli_plugins::config::yaml::YAML`. Each adds `config` and its own parser dependency.
An application enables the features for the parsers it builds and passes the corresponding
sealed `ConfigurationReader` values to `ConfigurationSettings::formats`, for example
`.formats(&[TOML, YAML])`. Each call sets the full list. Duplicates count once and list order
has no effect. A Cargo feature makes its reader available to the author. Passing the reader
enables its format for that configuration instance. A Cargo dependency graph that enables
`config` alone builds without either parser dependency. The plugin calls a parser only when
the lookup reads a file in its format.

Naming `TOML` with `config-toml` off, or `YAML` with `config-yaml` off, fails to compile.
The `sources` conformance application enables `config-toml` and passes `.formats(&[TOML])`, as
the reference application passes its TOML reader. The `sources-config-bad-toml` conformance case
expects the TOML reader's syntax diagnostic. The examples checked by `rust/docs/check` and
the plugin's own tests enable the features for the readers they use.

Extensions compare as written. A path ending in `.toml` needs `TOML`, and `.yaml` or `.yml`
needs `YAML`. Every other extension and a name with no extension read as JSON with comments
and trailing commas. The `*` file pattern tries `toml`, `yaml`, and `yml` for the readers
passed, followed by `json` and `jsonc`. Brace patterns use the listed order. The `.file()`
setter checks path and pattern syntax. At the `configuration()` call, a literal or brace
candidate that needs an absent reader raises `@loomcli/plugins/config/file-format`. The
diagnostic marks the file pattern and names the first unsupported extension. The correction
for `toml` is `Pass TOML, from loomcli_plugins::config::toml with the config-toml feature, in formats.`
For `yaml` and `yml` it is
`Pass YAML, from loomcli_plugins::config::yaml with the config-yaml feature, in formats.`
[Reference readers](../../../docs/plugins/config.md#readers)

`ConfigOptions::config` and the directory option are `PathBuf` values that keep the path as the
operator wrote it, in its native bytes. The lookup resolves them, so a label shows the path as
written. The configuration variable is read through `Host::env_os`. The options publish no input
schema. [Reference paths](../../../docs/plugins/config.md#lookup)

When `--config` or the configuration variable names an unsupported format, the plugin judges
the extension before it checks for the file. `--config` raises an `InputError` with exit code 2
and lists the accepted formats, starting with JSON. The configuration variable ends lookup
with a warning and an empty configuration, or raises an `InputError` with code 2 when strict
is enabled. Both paths use the same step, such as `Supply a JSON or TOML file.`
[Reference file failures](../../../docs/plugins/config.md#missing-and-broken-files)

Serde reports its first issue in each validation round. A dropped-value line names the
removed value. A strict failure names the issue's path, which can reach inside that value.
Both show zero-based array indices from the file as read, including in later rounds. An issue
past the end of an array shortened by an earlier drop names that array. The unknown-key walk
uses the published JSON Schema and the keys surviving the drop rule. It skips the top-level
`$schema` pointer and shares the link check for object keys. An array item's original index
selects its `prefixItems` entry, with `items` as the fallback. The walk reports unknown keys
after dropped values at `-v`, in depth-first file order. Each gets the fixed issue
`Unknown key. Check its spelling, or remove it.`
An absent JSON Schema leaves unknown keys unchecked. The unknown-key `-v` line and the
strict unknown-key issue alone quote each empty key segment or segment with edge whitespace
or an unseen character. For example, they show `sessions.sources[0]."naU+200Bme"` and
`updates."U+0020chanel"`. Inside quotes, a double quote prints as `\"` and a backslash prints as `\\`.
An unquoted key keeps both characters as written.

An unseen character is a Unicode format character (Cf), a space separator (Zs) other than
U+0020, or whitespace at an edge, including ordinary space. It appears as `U+` with at least
four uppercase hexadecimal digits, except where core already escapes it. A tab, newline,
or line separator at an edge triggers quoting and keeps its `\uXXXX` escape inside the
quotes. ESC and bidirectional controls keep their escapes and leave the key unquoted when
they are the only such characters. [Reference unknown keys](../../../docs/plugins/config.md#naming-unknown-keys)

`ConfigurationSettings::strict` takes `Strict::ALL` to cover the whole file,
`Strict::paths("delivery", &["storage.cache"])` to cover a nonempty list of paths, or
`Strict::OFF`, the default. The first argument to `Strict::paths` supplies the required first
path. The setter checks that each path consists of nonempty object keys separated by dots.
A malformed path raises `@loomcli/plugins/config/strict-path`. At graph build, after
checking links, the plugin checks listed paths against the published JSON Schema. A path the
schema cannot hold or that can only pass through an array raises
`@loomcli/plugins/config/strict-schema-path`. Listing the array's own path covers its items.
With no JSON Schema, listed paths are not checked.

A listed path covers itself and its descendants by whole object keys. A schema rejection is
covered when its issue is at or under a listed path or its removal would discard a value the
file holds at a listed path. A removal of an ancestor also fails the run when the listed
key's immediate parent was an object in the file as read and that object lacked the key,
unless the published JSON Schema shows the key is optional. Publish the JSON Schema to
allow an optional listed key to be absent when an ancestor is removed. The run fails
when the published shape leaves optionality uncertain. If the immediate parent was absent
or held another kind of value, the missing-key rule adds no coverage.

The failure names serde's first issue for the covered removal. When an absent listed key
covers a removal and a prior rejection caused the missing-key issue, the failure names
the original rejection. This can name a rejected sibling where the reference names the
absent listed key. Without a published JSON Schema, an absent optional listed key can
fail the run when an ancestor is removed.

Covered schema rejections and unknown keys become issues on the
file's `config` problem, in removal order followed by unknown-key order. The file's problem
comes first, followed by one problem per covered linked option whose value has the wrong
shape, in request order. When the provider reads first, the failure holds the file's problem
alone. The source marks each usable covered answer with `SourceAnswer::strict()` so core can report a
validator rejection in its own input pass. The source or provider reports one `InputError`
with code 2 for the problems its read finds. A source failure takes precedence over core's
collected input problems. Values outside the setting retain the ordinary drop and debug rules.
Any enabled strict setting also turns an unusable file named by the variable or found by the
lookup into an `InputError` with code 2. Later candidates skipped unread still produce their
warning before the failure. `--no-config` skips the read, and an absent file
follows the ordinary lookup rules. [Reference strict setting](../../../docs/plugins/config.md#the-strict-setting)

### Where each authoring rule is enforced

"Type" means the program does not compile. "Call", "attach", and "build" are the reference's moments; the identity is the reference rule a fault reports under, or a [Rust-only rule](#rust-only-rules).

| Reference rule | Rust enforcement | Identity |
| --- | --- | --- |
| `command()` and `action()` remove `globalOption()` | Type: `TakesGlobals` | (types) |
| `result()`/`rows()` once, `views()` only with a result | Type: `NoResultYet`, `CarriesResult` | (types) |
| `action()` closes every call but `extend()`/`views()` | Type: `Open` | (types) |
| Command aliases, `hidden`, and `deprecated` belong to named Commands | Type: Command builder setters only | (types) |
| An alias setter on a Command takes at least one name | Type: `alias(name)` and `visible_alias(name)` take one each | (types) |
| One statically known name per declaration | Type: a `&str` names one input | (types) |
| An argument has no `hidden`, `deprecated`, `control`, `env`, spelling | Type: argument builders lack the setters | (types) |
| A content option is local | Type: no `From<ContentOpt> for GlobalOptionDecl` | (types) |
| `validateOmitted` needs a validator that takes the omission | Type: `validate_omitted(impl OmissionValidator)` | (types) |
| A validator of several values judges one word | Type: `Validator::validate_os(&OsStr, …)` | (types) |
| A default and an implied value are in the validator's input type | Type: `DefaultValue` and `implied` are raw strings | (types) |
| Plugins install before the application's own declarations | Type: `plugins()` exists on `Configuring` only | (types) |
| Shutdown handlers are synchronous | Type: handlers return `()` | (types) |
| Application names, Command names, and Command aliases are portable | Call | `portable-name` |
| Argument names, option names, and option aliases are declared names | Call. The derive checks literals at compile time. | `declared-name` |
| A global option declares no presence rule | Call (`option-config`); derive: `GlobalInputs` is not implemented, a compile error at `globals::<G>()` or `options::<O>()` under `cargo check` | `option-config` |
| Run-wide marks only on global options | Call | `option-config` |
| `required` excludes `default`; `polarity: 'both'` excludes `shortOnly`; a color mark excludes a short spelling and `env`; a verbose or quiet mark excludes `env`; a multiple option's `env` needs `envDelimiter`; `validateOmitted` excludes `required`, `default`, `multiple` | Call; derive: compile error | `option-config` |
| `shortOnly` excludes both alias lists | Call for a non-empty list. The derive rejects either alias attribute beside `short_only`. | `option-config` |
| Option arity is at least 2 | Call, or a compile error for a literal count in the derive | `option-arity` |
| Arity and last-wins combinations, arity environment bindings, and arity default shape | Call, or a compile error for facts the derive can check | `option-config` |
| An empty `envDelimiter` | Call | `env-delimiter` |
| One mark of each kind per Application | Call | `interaction-mark`, `color-mark`, `plain-mark`, `verbose-mark`, `quiet-mark`, `background-mark` |
| A key, spelling, or variable used twice in one scope | Call | `option-declared-twice`, `spelling-taken`, `variable-bound-twice` |
| A local option that collides with a global, the plugins' included | Call (`option`, `options`, `inputs`), attach (`command`) | same three |
| Only required scalar string arguments follow a variadic. Required arguments precede optional ones up through the variadic. | Call | `argument-after-variadic`, `optional-argument-last` |
| An argument declared twice | Call | `argument-declared-twice` |
| Passthrough declared twice | Call | `passthrough-declared-twice` |
| Terminal need declared twice | Call | `terminal-need-declared-twice` |
| An option group of fewer than two, repeated, or undeclared members, or a self-requirement | Call. The derive also checks the number of names in a requirement and the number and membership for each group on a typed option set. | `option-group` |
| An exclusive group contains a required member, or shares at least two members with a `required_together` group or a requirement | Call | `option-group` |
| Siblings share a name or alias | Attach | `sibling-name-taken` |
| One Command value at two places | Type: `command()` moves the child, and `Command` is not `Clone`, so one value cannot attach twice; `command-attached-twice` is unreachable | (types) |
| A Command with neither children nor an action, or arguments, stdin, passthrough, or terminal need on a group | Attach; build for the root and hook contributions | `command-without-action` |
| Two providers with one name in a `uses` closure | Call (`uses`) | `provider-name-taken` |
| A persistent provider uses an ephemeral one | Type: `Provider<V, Persistent>::uses` takes `PersistentProvider` alone | (types) |
| At most one stdin target per Command | Call: `stdin()`, or `option()`/`argument()` of a content input with `.stdin()`, when another already claims stdin | `stdin-claimed-twice` |
| A missing input names a local option or an argument of the routed Command | Run: `missing_input_error` returns the `DeclarationError` in place of the `InputError` | `missing-input-name` |
| A plugin installed twice; a slot claimed twice; two encoders for one media type | Call (`plugins()`, `failure_encoders()`) | `plugin-installed-twice`, `slot-taken`, `failure-encoder-taken` |
| Two descriptors or declared views under one identity with different types | Call | `two-package-copies` |
| An extension value its rules reject | Call: the `extend()` that carries it; in a hook, `AttachedCommand::extend` returns the fault | `invalid-extension-value` |
| An activation, `short`, or `env` setting names no global option the plugin has declared | Call (`middleware()`, `Plugin::short`, `Plugin::env`) | `plugin-option-name` |
| A plugin registers its middleware or one hook twice | Call: the second setter | `handler-registered-twice` |
| A log redaction path has an empty key | Call (`log_redact`) | `invalid-redact-path` |
| A shutdown budget out of range | Call | `invalid-shutdown-timeout` |
| A hook's call breaks a declaration rule | Build: the call returns its `DeclarationError`; the hook propagates it with `?`, and it reports as itself, or handles it and continues without the declaration | the call's rule (`declared-name`, `option-config`, `invalid-extension-value`, …) |
| A hook's contribution collides | Build, naming the hook's plugin and the Command | the collision rules, `name-shared-across-kinds` |
| A hook returns an error that is not a `DeclarationError` | Build | `broken-attach-hook`, `broken-graph-hook` |
| A default or implied value its validator rejects | Run, after environment preparation and before any token; not `check()` | `invalid-default`, `invalid-implied` |
| A Command's global requirements (`Register`, `AttachmentConstraint`) | Read: `ctx.globals::<G>()` returns the fault | `input-read` |
| A Command's provider requirements (`uses` types `provided`) | Read: `ctx.provided(&p)` returns the fault | `input-read` |
| A provider that a plugin's Command reaches reads a name the application released from that plugin's global option, and states no plugin | Read: the opener's typed read or read by name returns the fault | `provider-plugin` |

## 2. Typed inputs

`#[derive(Inputs)]` implements `Inputs` for a struct whose fields are inputs, and `GlobalInputs` as well when every field may be a global option. One struct per declaration: `Command::inputs::<I>()` for a Command's arguments and local options, `Application::globals::<G: GlobalInputs>()` for global options, `Plugin::options::<O: GlobalInputs>()` for a plugin's options. The same trait reads globals back: `ctx.globals::<G>()`. `Inputs::into_values` is the inverse of `extract`, so a test's context builder turns a typed struct into the by-name values a context reads.

### Attribute grammar

Each field carries exactly one of:

- `#[option(fact, …)]`: an option.
- `#[argument(fact, …)]`: an argument, bound in field order.
- `#[stdin(description = "…")]`: the standalone stdin, on a `Content` or `Option<Content>` field.
- `#[passthrough(description = "…")]` declares the passthrough mode on a `Vec<String>` field. The description is optional and defaults to the field’s doc comment.
- `#[inputs(flatten)]`: a field whose type implements `OptionSetInputs`.

The struct may carry `#[inputs(exclusive("a", "b"), one_required(…), required_together(…), requires("a", "b"))]`.
Each member uses the declared option name, such as `dry-run` for a field `dry_run`.
For a directly declared field the derive rejects the field identifier when the declared name
differs, with `` `dry_run` is the field; a group names the declared name "dry-run" ``. A struct
with an `#[inputs(flatten)]` field gets no such correction at compile time, because the name may
be one the flattened set declares; the declaring call raises `option-group` for a name no option
declares. `requires` takes at least two string literals. For a regular inputs struct, membership is
checked at `inputs::<I>()`, when options declared earlier or through a flattened set are known.

| Fact | Form | On |
| --- | --- | --- |
| `name` | `name = "min-bytes"`; default: the field name with `_` as `-` | both |
| `description` | `description = "…"`; default: the doc comment, lines joined by spaces. Use `description = "…"` when the help text holds `<…>` or `[…]`, which rustdoc reads as HTML or a link | both |
| `cli` | `cli = false` or `cli = true` | option |
| `short`, `short_only` | `short = 'f'`, `short_only` | option |
| `aliases` | `aliases = ["minimum"]` | option |
| `visible_aliases` | `visible_aliases = ["minimum"]` | option |
| `hidden`, `deprecated`, `control` | flags; `deprecated = "Use get instead."` | option |
| `count` | flag; the field is an unsigned integer | option |
| `polarity` | `polarity = "both"` | Boolean option |
| `validate` | `validate = text()` | string input |
| `validate_omitted` | flag; `validate` names an `OmissionValidator` | string input |
| `default` | `default = "8080"`, `default = ["a", "b"]`, or `default = [["a", "b"]]` for a multiple arity option | string input |
| `implied` | `implied = "simple"` | string option |
| `arity` | flag taking the count from `[T; N]`, `Option<[T; N]>`, or `Vec<[T; N]>` | string option |
| `last_wins` | flag | scalar string option |
| `required` | flag, on a `Vec` field alone: at least one value | both |
| `non_interactive` | flag, on an `Option` or `Vec` field: required when the run cannot ask | both |
| `env`, `env_delimiter`, `env_allow_empty` | `env = "ACME_LOG"` or `env = ["A", "B"]` | option |
| `extensions` | `extensions = [HELP_INPUT.value(…)]` | both |
| `stdin`, `min`, `max` | flag; `min = 1` | content input |
| `interaction`, `color`, `plain`, `verbose`, `quiet`, `background` | flags | global option |
| `builder` | `builder = document_input()`: a shared `ContentOpt` that holds every option fact, its description included; beside it the field states only `name` and, on a `Vec`, `required`, `min`, and `max`, and its doc comment documents the Rust field alone; the field type still decides presence | content option |

### Typed option sets

`#[inputs(option_set)]` on a struct deriving `Inputs` makes it a reusable local option set.
The derive implements `OptionSetInputs: Inputs` with `option_set() -> OptionSet` using the
ordinary set builder. The struct uses `#[option]` fields and the same struct-level group
attributes as other inputs. Each group must name at least two of the set's own declared
option names. The derive rejects a non-option field, including an `#[inputs(flatten)]` field,
a run-wide mark, or a group with too few members or a member outside the set.
Repeated members, self-requirements, group conflicts,
and cross-option collisions use the builder's declaration faults.

```rust
#[derive(Inputs)]
#[inputs(option_set, requires("password", "user"))]
struct Credentials {
	#[option]
	user: Option<String>,
	#[option]
	password: Option<String>,
}

#[derive(Inputs)]
struct LoginInputs {
	#[inputs(flatten)]
	credentials: Credentials,
	#[option]
	remember: bool,
}
```

The flattened field contributes the set's declarations at that field's position. Its field
name adds no prefix. The action reads nested Rust fields such as `ctx.inputs.credentials.user`.
The expansion calls `Declarations::options(&set)` to apply each flattened field and uses the
same path when the set struct is passed directly to `inputs::<I>()`. The containing struct's
own groups follow all its fields and can relate a flattened option to another local option.
Extraction reads the set's fields from the same validated option table. `into_values()`
merges them back by declared name. A set or a struct with a flattened set is local and the
derive leaves it ineligible for `GlobalInputs`.

The derive also implements `EditOptions` for a set struct. Its `with_options` gives the closure
an editor with one field per option, named as the struct's fields are, so an editor completes
the names and a misspelled one does not compile. It returns an `OptionSet`, because the struct's
own fields still read the declared names. The action of a Command that applies a renamed set reads
the option by its public name.

```rust
let labels: OptionSet = StampOptions::with_options(|edits| {
	edits.stamp.rename("label");
});
```

### Field types

The field type decides the builder, the presence, and the extraction. The struct never states a fact twice: a non-`Option` scalar is required, so `required` on it is a compile error.

| Field type | Declaration | Presence | Extraction |
| --- | --- | --- | --- |
| `bool` | `Opt::boolean()` | never required | `values.option::<bool>(name)` |
| `u8`…`usize` with `count` | `Opt::count()` | never required | `values.option::<T>(name)` |
| `Content` | `Opt::content()` / `Arg::content()` | `.required()` | `values.required_option::<Content>(name)` |
| `Option<Content>` | content | optional | `values.option::<Option<Content>>(name)` |
| `Vec<Content>` | content, `.multiple()` / `.variadic()` | `required` adds `.required()` | `values.option::<Vec<Content>>(name)` |
| `String`, no `validate` | `Opt::string()` / `Arg::string()` | `.required()` unless `default` | `values.required_option::<String>(name)` |
| `T`, with `validate = v` | string, `.validate(v)`; `T` must be `v`'s `Output` | `.required()` unless `default` or `validate_omitted` | `values.required_option::<T>(name)` |
| `Option<T>` | string | optional; `non_interactive` adds `.required_when_non_interactive()` | `values.option::<Option<T>>(name)` |
| `Vec<T>` | string, `.multiple()` / `.variadic()` | `required` adds `.required()` | `values.option::<Vec<T>>(name)` |
| `[T; N]`, `Option<[T; N]>`, `Vec<[T; N]>` with `arity` | string, `.arity(N)` | scalar, optional, or multiple, respectively | standard by-name vector reads, converted to arrays |

A `bool` field is a Boolean option and is never `Option<bool>` or `Vec<bool>`; a `count` field is `u8`, `u16`, `u32`, `u64`, or `usize`; a `#[stdin]` field is `Content` or `Option<Content>`; `min` and `max` sit on a `Vec` field alone.

`T` must equal the validator's `Output`, and an unvalidated string field must be `String`; the derive proves both at compile time with `assert_validator_output::<T, _>(&validator)` and `assert_string_input::<T>()`, emitted at the field type's span. Both rest on `IsType<T>`, whose `#[diagnostic::on_unimplemented]` says that an input without `validate` reads a `String` and one with `validate` reads the validator's `Output`. All three are public, documented items; a hand-written impl may omit the two assertions.

### Compile errors

The derive rejects at compile time what the builder would reject at the call for one field, each error spanned at the fact's key, the type, or the attribute at fault, and every field's error at once:

- **A fact of another kind**, such as `polarity` on a string option or `short` on an argument: `` `polarity` is not a fact of a string option: it is a fact of a Boolean option``.
- **Presence stated twice**: `required` on a non-`Option` scalar, `required` or `default` on an `Option`, `non_interactive` on a scalar, `validate_omitted` on an `Option` or a `Vec`.
- **The `option-config` rules of one field**: a `short` character literal that is not an ASCII letter, `short_only` with no `short` or beside `aliases` or `visible_aliases`, polarity `"both"` beside `short_only`, a color option's `short` or `env`, a verbose or quiet option's `env`, `verbose` beside `quiet`, a background option's `short`, `env`, `default`, or `implied`, or a `Vec` background option, a multiple option's `env` with no `env_delimiter`, `env_delimiter` with no `env` or off a `Vec`, `env_allow_empty` with no `env` or on a `Vec`, `validate_omitted` with no `validate` or beside `default`, `required` beside `non_interactive` or `default`, `non_interactive` beside `default`, and a list `default` (an array literal) off a `Vec`.
- **A fact beside a shared `builder`** other than `name`, `required`, `min`, and `max`: `` `short` is a fact of the shared builder: set it in the builder or drop `builder` ``.
- **A name outside the `declared-name` grammar**: a `name` literal, a literal in an `aliases` or `visible_aliases` array, or a field name that becomes one, such as `_private` (`-private`).
- **A type no kind reads**: `Option<bool>`, a `bool` argument, a `count` field that is no unsigned integer, a `#[stdin]` field that is not `Content` or `Option<Content>`.
- **The grammar**: an unknown fact (the message lists the facts), a fact named twice, a flag given a value, a valued fact given none, two roles on one field, a field with no role, and a tuple struct or an enum.

The rules that read more than one declaration, a name or a spelling taken twice, a run-wide
mark on a local option, and a presence rule on a struct used as global options stay the
call's faults, subject to the typed option-set checks above. The call also judges values the
derive cannot read as literals, such as `short = SHORT` or `aliases = ALIASES`. A type the
field and its input disagree on is E0277 at the field type through `IsType`. A struct that
is ineligible for global options is E0277 at `globals::<G>()` or `options::<O>()` through
`GlobalInputs`. The derive implements `GlobalInputs` only for a struct with no argument, no
stdin, no passthrough, no content option, no presence rule, no option group, and no option set.

`#[option(visible_aliases = ["minimum"])]` expands to `.visible_aliases(["minimum"])`.
The attribute also takes an expression such as `visible_aliases = NAMES`, in which case
the declaring call checks the alias names. The same attribute applies to an option in a
typed option set. Command aliases are declared on the `Command` builder.

### Expansion contract

The expansion uses only public items so the same declarations work in a downstream crate.

```rust
// Emitted only when every field may be a global option; SelectInputs has a content option.
// impl loomcli_core::GlobalInputs for SelectInputs {}

impl loomcli_core::Inputs for SelectInputs {
    fn declare(declarations: Declarations) -> Declarations {
        let declarations = declarations.option("file", (document_input()).required());
        let declarations = {
            let validator = text();
            loomcli_core::assert_validator_output::<String, _>(&validator);
            declarations.option(
                "field",
                Opt::string().description("A field to keep. Repeat it for several.")
                    .short('F').validate(validator).multiple().required(),
            )
        };
        declarations
    }

    fn extract(values: &InputValues) -> Result<Self, Error> {
        Ok(SelectInputs {
            file: values.required_option::<Content>("file")?,
            field: values.option::<Vec<String>>("field")?,
        })
    }

    fn into_values(self) -> InputValues {
        let values = InputValues::new();
        let values = values.with_option("file", loomcli_core::Required(self.file));
        let values = values.with_option("field", self.field);
        values
    }
}
```

`IntoInputValue` is the inverse of `FromInputValue`: `Option<T>`, `Vec<T>`, `bool`, an unsigned count, and `Required<T>` for a value validation guarantees. Every read returns `Result`: a name the table does not hold, a `T` the declaration does not produce, and a required read of an absent value are the `input-read` fault. `T` is `String` for an input with no validator, the validator's `Output` with one, and `Content` for a content input; a count beyond the integer type's range reads as its largest value.

`Command::inputs::<I>()` applies `I::declare` through the Command's own `argument()`, `option()`,
`options()`, `stdin()`, `passthrough()`, and group calls, in the order `declare` made them,
so every call-time rule applies. `Application::globals::<G>()` applies each option through
`global_option()`. A hand-written `GlobalInputs` impl that lists an argument, stdin,
passthrough, an option set, a group, or a content option faults there under `option-config`.
`I::extract` runs at dispatch over the validated values.

### Globals, plugin options, and dynamic reads

- **Declare.** `Application::global_option(name, opt)` or `.globals::<G>()`; `Plugin::option(name, opt)` or `.options::<O>()`. `globals` and `options` bound `G: GlobalInputs`, so an ineligible struct is an E0277 at the call under `cargo check`, clippy, and rust-analyzer alike.
- **Read typed.** `ctx.globals::<G>()` extracts any struct whose fields name global options, the plugins' included; a middleware reads its own as `ctx.options: Option<O>`. Whose names the fields are depends on the reader, never on `G`: a plugin Command's action, a middleware, and a [provider that states its plugin](../../../docs/core/providers.md#a-plugins-provider) read that plugin's options by its [own names](../../../docs/core/plugin-contract.md#a-plugins-own-names) first, and an application's action reads public names. So an application that renamed a plugin's option reads it by name, as `ctx.option::<T>("chatty")`, or through a struct of its own whose field states the public name. A field that names no global, or a type that does not match the declaration, returns the `input-read` fault.
- **Read by name.** Plugins and hooks read inputs they did not declare: `ctx.option::<T>(name)`, `ctx.argument::<T>(name)`, `middleware.option::<T>(name)`, `own_options.option::<T>(name)`, `request.values.option::<T>(name)`. Every one returns `Result<T, Error>`: absence reads through `T = Option<V>`, and a name the scope does not declare, or a `T` the declaration does not produce, is `input-read`. `T: FromInputValue` is `Option<V>` for one value, `Vec<V>` for several, `bool` for a Boolean option, and an unsigned integer for a counted option. A Boolean or counted option also reads as `Option<bool>` or `Option<u32>` (any unsigned integer), so a record that holds an option only once it validated, such as `own_options`, reads its absence as `None`. While a middleware's `options` is `None`, `middleware.option::<T>(name)` reads every global option as absent, so a middleware that runs on an invocation whose global value did not validate reads a Boolean as `Option<bool>` and a count as `Option<u32>`: a read of an absent value as a type that always holds one (`bool`, `u32`, `String`) is `input-read` with its own sentence, `The inputs read option "peek" as a type that always holds a value, and the run holds none for it.`, whose correction names the `Option` reads.
- **Stdin.** A derived `#[stdin]` field is the typed form of `ctx.stdin`: when an inputs struct claims stdin, `ctx.stdin` is `None`, so one stdin is read one way.
- **Passthrough.** The derive declares the mode with `Declarations::passthrough`, extracts the tail with `InputValues::passthrough()`, and restores it with `InputValues::with_passthrough`. The same words are available through `ctx.passthrough`.

## 3. Validation

```rust
pub trait Validator: Send + Sync + 'static {
    type Output: Clone + Send + Sync + 'static;
    fn validate(&self, input: &str, context: &ValidationContext) -> Result<Self::Output, Vec<Issue>>;
    fn validate_os(&self, input: &OsStr, context: &ValidationContext) -> Result<Self::Output, Vec<Issue>> { /* default checks UTF-8 and calls validate */ }
    fn input_schema(&self) -> InputSchema { None }
}
pub trait OmissionValidator: Validator {
    fn validate_omission(&self, context: &ValidationContext) -> Result<Self::Output, Vec<Issue>>;
}
```

- **Synchronous.** A validator judges one word and returns. Parsing preserves [native argument words](../guide/application.md#native-paths) until validation. Text inputs reject invalid UTF-8 before dispatch. The path validator receives the original word and returns a `PathBuf`. A bound variable reaches the validator the same way: the input-source stage reads it through `Host::env_os` and splits a delimited value by bytes. It holds no state between calls; on a multiple option or a variadic argument it judges each value. `path` probes the file system synchronously.
- **Arity.** One validator judges every word in each supplied occurrence in order. An issue's path starts with the zero-based word position, and a multiple arity option prefixes that with the occurrence position. The same rule applies to default words.
- **Issues.** `Issue { message, path: Vec<PathSegment>, code, params }`, built with `Issue::new(message).at(segment).code(code, params)`. A rejection with no issue reads as core's "rejected without an explanation" issue. `issue_path(&issue)` returns the dotted path. `loomcli-validators` declares typed codes with `issue_code::<P>(code, message)`.
- **Context.** `ValidationContext { phase, host, input, command, passthrough, supplied }`. Phases: `Default` (a declared default or implied value, once per run before any token), `Invocation` (a supplied or filled value), `Question` (a prompt's answer). Outside a run, `validation_context(handle: Arc<dyn ProcessHandle>, ValidationFacts) -> Result<ValidationContext, Error>` builds one, the reference's `validationOptions`: it captures a host of its own from the handle, with the background its terminal states, and returns the `WorkingDirectoryError` a run would report for a working directory the handle cannot read. `ValidationFacts::default_phase(input)` or `::invocation(input)`, then `.command(path)`, `.passthrough(words)`, `.supplied(record)`, which the default phase ignores. The context is a parameter, so the reference's `validationContext(options)` and `validationContextKey` have no counterpart.
- **Absence.** An omitted input with no default calls no validator unless it declares `validate_omitted`. An empty variadic or multiple input is an empty list and calls no validator.
- **Input schema.** `input_schema()` returns `Option<serde_json::Map>`: the published JSON Schema of the token, sound and never stricter than the validator. A content input publishes `{"minLength":1,"type":"string"}`. `with_schema_dialect(schema)` puts the `$schema` member naming `JSON_SCHEMA_DIALECT` (draft 2020-12) ahead of a schema's own members, as the reference's `createValidator` publishes it; every first-party validator publishes through it, and core's own content schema carries no `$schema`. A converter cannot fail by type, so `schema-converter-failed` is unreachable.
- **Identity.** `InputIdentity::new(global, kind, name)` builds the identity a test hands `ValidationFacts`.
- **Problems.** `InputProblem::{Group, Missing, Invalid}` aggregate in authoring order, globals first, the standalone stdin's in its declaration position and the groups' last, into `InputError`, whose message is every problem's lines in core's sentences. `reported_spelling(&option)` names an option as core does.
- **Content.** A content input's sources are prepared before dispatch: counted, probed for existence and readability with no read, and each a lazy `Content` handle. `ContentKind::File { path }` holds the absolute `PathBuf` (the operand joined to the run's `cwd` without normalizing). The display name escapes non-Unicode operands. `text()` and `bytes()` read the rest of the source, a file opened afresh on each read and stdin read on from where it stands; `stream()` hands the stream itself.
- **Linked and missing inputs.** `ValueLink::option(name, message)` or `ValueLink::argument(name, message)` names the input a question links. `validate_linked_value::<T>(ctx, &link, value) -> Result<Result<T, Vec<Issue>>, Error>`, `question_validation_context(ctx, link, message)`, and `missing_input_error(ctx, &link) -> Error` serve the prompts. `validate_linked_value` runs the linked input's declared validator on one value in the question phase: the inner result is the validator's verdict, an input with no validator answers the value as a `String`, and the outer `Err` is the `input-read` fault of a `T` the validator does not produce. `missing_input_error` returns the error to return: core's `InputError`, or, for a link that names no local option or argument of the routed Command, the `missing-input-name` `DeclarationError`.
- **Arity and questions.** The prompts link check refuses an arity option. An action may ask an unlinked question and use `missing_input_error(ctx, &ValueLink::option(name, message))` to report an unanswered option. The missing-input correction names the arity and, for a multiple option, asks for at least one set of that many values.

## 4. The action context

`Context<I, R>` is `#[non_exhaustive]` with public fields and methods.

| Reference field | Rust form |
| --- | --- |
| `args`, `options` | `ctx.inputs: I` (arguments and local options); globals through `ctx.globals::<G>()`; by name through `ctx.argument::<T>()`, `ctx.option::<T>()` |
| `supplied` | `ctx.supplied: SuppliedInputs` (`args`, `options` maps of `SuppliedValue`) |
| `interactive` | `ctx.interactive: bool` |
| `passthrough` | `ctx.passthrough: Vec<OsString>`, empty when the Command leaves the mode off or the invocation supplies no tail |
| `graph` | `ctx.graph: Arc<CommandGraph>` |
| `command` | `ctx.command: Arc<CommandNode>` |
| `out` | `ctx.out: Out<R>` |
| `host` | `ctx.host: Arc<Host>` |
| `signal` | `ctx.signal: RunSignal` (`is_cancelled()`, `cancelled().await`, `reason()`, `token()`) |
| `cancel` | `ctx.cancel()`: the run signal's `Action` cause; under an invocation by name it cancels the call alone |
| `onShutdown` | `ctx.on_shutdown(FnOnce(ShutdownEvent)) -> Registration`, scoped to the run; a panic is the `error` event `A shutdown handler failed.` with the panic message under `error` |
| `onSuspend`, `onResume` | `ctx.on_suspend(Fn())`, `ctx.on_resume(Fn())`, scoped to the run, a panic logged as `A suspend handler failed.` or `A resume handler failed.` |
| `style` | `ctx.style: ContextualStyle` |
| `invoke` | `ctx.invoke(path, InvocationValues, InvokeOptions<M>).await -> InvocationOutcome<M>`; values are JSON (below); `InvokeOptions::new().view(name).failure(\|failure: &dyn Failure, context: &InvokeFailure\| …).signal(token).on_progress(\|event\| …).exclude(names).caller_input(name, bool).time_zone(name)`; `InvocationOutcome::{Completed { output, messages, exit_code }, Failed { failure, form, exit_code, output, messages }, Cancelled { exit_code }}`, `failure` being the mapper's value or, with none, the failure as an `Error`. An observer or mapper that panics makes the call panic once its run settles |
| `log` | `ctx.log: Log` |
| `provided` | `ctx.provided(&provider) -> Result<Arc<V>, Error>` |
| `stdin` | `ctx.stdin: Option<Content>`, `None` when a derived `#[stdin]` field claims it |

An action returns `Outcome = Result<(), Error>`. A handler that captures state clones it into its future:

```rust
let banner: Arc<str> = Arc::from("jsonkit");
Command::new("hello").action(move |ctx: Context| {
    let banner = Arc::clone(&banner);
    async move { ctx.out.print(&banner).await }
})
```

**Reading inputs.** `ctx.inputs` is the routed Command's inputs struct, extracted from the
validated values. `ctx.option::<T>(name)` reads a local option or falls back to a global one.
`ctx.argument::<T>(name)` reads an argument and `ctx.globals::<G>()` extracts a struct of global
options, both under the rules of section 2.

`ctx.supplied` holds the raw values any tier supplied after exclusive group withdrawal.
`SuppliedValue::One` holds one `OsString` and `SuppliedValue::Many` holds a flat list, including
the words of a scalar arity option. `SuppliedValue::Tuples(Vec<Vec<OsString>>)` holds one group
per occurrence of a multiple arity option. A multiple arity option records `Tuples(vec![])`
when omitted or invoked with an empty outer array. An omitted scalar input has no key and
other omitted collected inputs have an empty flat list. A supplied Boolean or count reads as
`Flag` or `Count`.
The same shapes serve `ValidationContext::supplied` and `FailureHookContext::received`.

**Invocation values.** `InvocationValues::new().arg(name, v).option(name, v)` takes any `impl Into<serde_json::Value>` for `v`, such as `"text"`, `5`, `true`, `vec!["a", "b"]`, or the JSON value an agent sent. The MCP plugin passes a tool call's `arguments` through as received. Core applies the reference's lowering table. A finite number lowers to the token JavaScript's `String(number)` writes, such as `5` or `0.5`. An unlowerable value supplies nothing and becomes an `invalid` problem in authoring order. Examples include `null`, an object, a non-finite number, and a Boolean on an argument. For inputs without an arity, a nested array and an array on a scalar input are also unlowerable. An absent key is the reference's `undefined`.

A scalar arity option takes a JSON array of exactly `arity` strings or finite numbers.
A multiple arity option accepts either one such array or an array of such arrays, including
an empty outer array for no occurrences. For example, `.option("point", vec![vec![1, 2], vec![3, 4]])`
supplies two occurrences. Lowering writes occurrences directly, so option-like strings and the
bare `--` can be values in the array.

`InvocationValues::passthrough(words)` takes `impl IntoIterator<Item = impl Into<String>>`. A Command with the mode receives the words in order. A Command with the mode off accepts an empty list and rejects a nonempty list with `UnexpectedArgumentError`, whose `extra()` holds those words and whose `accepted()` holds the Command’s argument count. A crate-private constructor sets the sentence to `Command "get" declares no passthrough. Remove passthrough from the values.` The message module escapes the Command name. Core holds this structural fault behind unknown option keys, excluded names, and argument keys. This applies to both `Application::invoke` and `Context::invoke`.

**Per-call time zone.** Both `Application::invoke` and `Context::invoke` accept
`InvokeOptions::<M>::time_zone(self, name: impl Into<String>) -> Self`. The builder stores the
name for validation when the call assembles its host. A valid name gives the call its own
`Host::time_zone()`. Without the option, `Application::invoke` takes the bound handle's zone and
`Context::invoke` inherits the immediate parent's effective zone. Each override is scoped to that
call and inherited by its descendants until another call supplies its own zone.

An invalid name resolves `InvocationOutcome::Failed` with `InputError`, exit code 2, and an empty
problems list. The message is `invoke() timeZone is not an IANA time zone name this runtime knows. Use a name such as "Asia/Tokyo".`
The capture failure takes precedence if host capture fails. Core reports a bad zone before
declared-value validation, input validation, or middleware, using the default failure view with
no hints. The caller's failure mapper receives the `InputError` and its form.

## 5. Output

`Out<R>` writes through the view registry under the destination's rendering policy.

| Method | Destination | Rules |
| --- | --- | --- |
| `print(message)` | stdout | `print` lane by default |
| `info`, `success` | stderr | hidden at verbosity -1 |
| `warn`, `error` | stderr | every verbosity |
| `render(data, &view)` | stdout | one operation over `Render<Data>`: `&D` with `View<D>`/`DeclaredView<D>`, or `impl Into<RowSource<Row>>` with `RowView<Row>`/`DeclaredRowView<Row>` |
| `draw(&data, &view) -> usize` | stderr | whole views (`WholeView<D>`, `D: 'static`); no newline; returns the terminal rows taken at stderr's real width |
| `text(&data, &view) -> String` | none | the text `render` would write now, for `render`'s destination (`D: 'static`) |
| `region(RegionOptions) -> Region` | stderr | live region; `RegionOptions::new().input()` for a question |
| `lend_terminal(work) -> impl Future<Output = T>` | none | holds live regions while `work` runs; the lend counts from the call |
| `results(value)` | stdout | exists only on `Out<ValueResult<V>>` (takes `V`) and `Out<RowsResult<Row>>` (takes `impl Into<RowSource<Row>>`); once |
| `fatal(message) -> Error` | failure path | the `FatalError` to return: `return Err(out.fatal(…))` |

Every write method returns a future of `Result<_, Error>`. A closed stdout pipe returns the cancellation echo, and the run exits 141. A whole message starts when its future is first polled. A streamed message starts at the call.

**Message level and view.** `print`, `info`, `success`, `warn`, and `error` each take `impl Into<MessageArguments<'a>>`. `Message<'a>` is a builder exported by `loomcli-core`. A borrowed `AsRef<str>` value, such as `&str` or `&String`, converts to a message drawn through the method's lane view. `Message::new(text)` converts its input into an owned `MessageText`. The `.view(&view)` method borrows a bare or declared `WholeView<str>`. `EnvironmentContext::warn` takes the same argument.

A method sets the message's level, which fixes its destination and verbosity. The run skips rendering when the level is hidden. A message with its own view uses that view for its whole layout, including any glyph, gutter, wrapping, or indentation. The view receives the destination's context. A declared view resolves through the registry, including when the message names a different lane's view. A rendering error is returned by the awaited call.

**Message line breaks.** Core appends `\n` when the view's drawn text lacks a final line break. The test ignores control sequences, so an LF inside a style frame and a CRLF both count. Core preserves every line break the view supplied. Empty view text writes one `\n`. The same rule applies to the default lanes, lane overrides, and views a message passes.

**Lane views.** The default `print` view returns the message as given. `info`, `success`, `warn`, and `error` open with their glyph and one space, styled with the matching token. The four guttered lane views indent continuation lines by the measured gutter and, on a terminal, expand tabs and wrap at the context's `columns` less the gutter.

### Streamed messages

`loomcli_core::StreamedMessage::new(chunks)` takes an owned `impl Stream<Item = Result<String, Error>> + Send + 'static`. `loomcli_core::Stream` is the same trait that `RowSource::stream` uses. Each successful item is marked text. Escape raw text with `loomcli_core::escape` or the context's `style.escape` before yielding it. A `String` chunk ends at a Unicode scalar boundary. Apply each style call within one chunk.

The stream of chunks uses the producer's text boundaries and carries its errors as `Err`. An asynchronous reader works in bytes and would require choosing where to decode UTF-8 and how to map I/O errors. A returned writer would require the producer to drive writes and signal the end. The owned stream lets core pull the next chunk once the previous chunk's writes finish and drop the producer promptly when the message stops.

`loomcli_core::MessageArguments<'a>` is `#[non_exhaustive]` and has two variants, `Whole(Message<'a>)` and `Streamed(StreamedMessage)`. Anything that converts into `Message<'a>`, including borrowed text, also converts into `MessageArguments<'a>`. Passing a `StreamedMessage` converts into the streamed variant. A wrapper that forwards both forms takes `impl Into<MessageArguments<'a>>`. The `.view(&view)` builder method belongs to `Message<'a>`. Each streamed message uses its method's lane view, including any registered override. [The reference streamed message contract](../../../docs/core/output.md#a-streamed-message)

```rust
use loomcli_core::{Error, Out, Stream, StreamedMessage};

async fn show_answer(
	out: &Out,
	marked_chunks: impl Stream<Item = Result<String, Error>> + Send + 'static,
) -> Result<(), Error> {
	out.info(StreamedMessage::new(marked_chunks)).await
}
```

**Layout.** The first layout fixes the view context for the message. Before the end, core holds a trailing run of spaces, tabs, and carriage returns, and holds an unfinished escape sequence from its opening byte. Core recognizes escape sequences through decoded frame markup, including a sequence whose bytes appear in separate styled chunks. At the end, the layout follows the joined text and the semantic method's line-break rule, including for an empty source. A lane override receives the whole text laid out so far and owns the consistency of any rows it made final. Core's own views lay out the text after the last safe split with the state it inherits from finished lines. Open frames, SGR attributes, and hyperlinks carry across the split. Under the preserve policy, device-control strings keep their payload and terminator.

**Completed lines.** On a pipe, in a captured run, or on a terminal where redrawing is off, each completed line is one write. This covers terminals under the plain switch, `TERM=dumb`, or CI. An LF completes the line, including when it follows a CR from the previous chunk. Core writes the last line at the end and adds the closing line break when needed. For core's views, the combined bytes match the whole message, including style that spans more than one line. The search for a break in a long unbroken line off a terminal examines incoming text incrementally.

**Terminal writes.** The reference specifies when a streamed `print` appends or writes completed lines, how it closes and reopens styles and hyperlinks at line boundaries, and how it holds writes to the same terminal, including log lines and log-hook records. It also specifies the wrapping lanes' unfinished rows, their order with stdout writes and row sequences, the effect of input regions, lends, suspend, and resize, and the close of the live-region span. On every lane, controls after the last line break take no row and wait for the message to end. [Terminal rules for a streamed message](../../../docs/core/output.md#a-streamed-message)

A stream that captures a cloned `Out` and awaits a write to the terminal its unfinished `print` line holds waits until a stop ends the line. Yield the line break first or spawn the write.

**Order and completion.** The run starts and owns the streamed message at the call. The returned future waits for the source and its writes. Dropping the future, timing it out, or leaving it unpolled leaves the run waiting for the message to finish. Apply a timeout to the source when the application needs the message itself to time out. Each line or terminal update takes its destination's turn when ready. A hidden message drains the source and returns its `Err`, if any, without rendering. A context from `loomcli-testing` uses the same output behavior with its supplied process handle.

**Failures and stops.** A source `Err` finishes the text received so far with the closing line break and returns the original error. If a lane view returns an error while laying out a chunk, core tries the final layout with the full text received. If the final layout fails, core writes the text the last layout left unwritten plus `\n`. Core removes any unfinished row, drops the source, and returns the original view error. A failed write drops the source and returns the write's error without closing writes. A caller that handles a source or view error can finish successfully. The run reports an error through its ordinary failure path if the completion future never returns it to a caller.

A source panic finishes the text received. A lane view panic is a view failure: while laying out a chunk, core tries the final layout with the full text received, and if the final layout panics too, it writes what the last layout left unwritten plus `\n`. A panic during a stop's final layout still closes the row. Core resumes the panic once the closing writes have run and no lock is held, in the waiting caller or, if no caller receives it, when the run settles. A completion future awaited after the run reported its failure fails as well: it resumes a panic for a panic, and returns an error otherwise.

Returning an `Err` from the action stops every open streamed message the action started before its regions close with `Failure`. Every streamed message the action did not start keeps running. When the run cancels, core stops all its streamed messages before it closes regions with `Cancellation`. For the run's own cancellation causes, this happens inside the abort. A stopped message finishes its received text ahead of the regions' closing writes and drops the source without waiting for a pending item. A message issued after cancellation reads no chunk and stops as an empty message. The stopped call returns `Ok(())` once its end is written.

**Process end.** The exit or shutdown drain includes the rest of each open message, with its closing line break, at the place of the message's last write or, if it has written nothing, its call. A held `print` line ends ahead of the writes waiting for it. The drain uses only text already received and flushes only parts still owed to each destination. [The process-end drain](../../../docs/core/output.md#at-the-processs-end)

### Other output operations

**Step view.** The `step` Cargo feature of `loomcli-plugins` enables `loomcli_plugins::step::step`. Its factory `step<D: AsRef<str> + ?Sized + 'static>() -> View<D>` returns a bare view. The input is `str` for a message or a text render call, and can be `String` for a value result. The view draws `Glyph::Pointer` styled `primary`, one space, and the text styled `bold`, preserving the author's styling. On a terminal the view expands tabs and wraps the text at `columns` less the measured gutter, with a minimum of one column. The gutter uses the destination's glyph form. Off a terminal the view keeps the authored lines. Continuation lines align under the text and blank lines stay empty. The view ends a drawn step with `\n` and returns empty text for input that resolves to no characters.

```rust
use loomcli_core::{Error, Message, Out};
use loomcli_plugins::step::step;

async fn show(out: &Out) -> Result<(), Error> {
	out.info(Message::new("Building 3 packages").view(&step())).await?;
	out.success("Built 3 packages").await
}
```

**Destinations and order.** `print`, `render`, and `text` follow the caller's channel: the action of a Command that declares a result writes them to stderr, with stderr's view context, so stdout carries the result alone; every other caller keeps stdout. Each destination has one turn, so writes to it keep the order their calls were made in. A sequence, under `render` with a row view or under `results`, holds its destination's turn from its first piece to its last, requests no row until the previous piece is written, and resolves each piece's `columns` just before its view function runs. A sequence that stops early, at a source's, view's, or write's `Err` or at the run's cancellation, writes no closing piece and holds one line of `incomplete_result()` (`@loomcli/core/results/incomplete`), which the run writes on stderr ahead of its failure report, or at its end; a closed stdout drops it. A stdout write that fails with `BrokenPipe` or `NotConnected` cancels the run with `ClosedPipe`, and that write and every later one to stdout return the cancellation echo, which the run reports nothing for. Any other failed write, and every failed stderr write, is a broken destination: the run reports `broken-destination` through the plain fallback path and exits 1.

**Process end.** At a shutdown's end or a host exit event, core drains writes that have reached the queue. It sends only the parts that have yet to reach their streams, in queue order. On a shared terminal a stdout write's erase and redraw go to stderr as usual. Core restores the terminal cursor before calling shutdown handlers. The drain skips a destination that already failed and ordinarily polls each stream write once. At the end of a Unix signal shutdown, real stdout and stderr pipes and sockets take only the bytes they can accept without waiting. If a Loom write to that destination is in flight or the drain cannot send all of a write, the run drops the rest of that stream's queued output, including writes offered by a later drain. When stdout and stderr share a pipe or socket, the drain checks both write guards without waiting. For a blocking pipe, Linux first tries to reopen it as nonblocking through `/proc/self/fd/1` or `/proc/self/fd/2`. If reopening fails, for a socket, or on other Unix systems, core sets `O_NONBLOCK` on the inherited file description for each drain write and restores the saved flags afterward. Terminals, `/dev/null`, regular files, and block devices take the ordinary blocking write path. A whole message, `render`, or `results` whose future has yet to be polled has no queued write. A streamed message starts at the call, so the drain includes the rest of its received text even if its future has yet to be polled.

**Views.** `View<D: ?Sized>` (`View::new(|data, ctx| …).media_type(…)`), `RowView<R>` (`RowView::new(|row, index, ctx| …).head(…).tail(…)`), and `view(identity, definition)` declares either through `Declare`, returning `DeclaredView<D>` or `DeclaredRowView<R>`. A render function returns `impl IntoRendered`: a `String`, or a `Result<String, E>` whose `Err` is the view's failure, which takes the ordinary failure path from the write site (`out.render` and `out.text` return it). `View<[T]>` and `DeclaredView<[T]>` render a `&Vec<T>` as well as a `&[T]`. `ViewContext { background, columns, style }` with `expand_tabs`, `plain`, `width`, `wrap`, each measuring under the destination's capabilities; `wrap` with `None` or zero columns leaves the text unwrapped. The five semantic methods each have a declared view under `@loomcli/core/lanes/<name>`, such as `lanes::warn()`. `Render::prepare` is hidden: it takes the call's `RenderSite` and answers the write that remains.

**Results.** `.result(ResultViews::new().view("table", v).default_view("table"))` and `.rows(RowViews::new().view("records", records(…)).piped_view("json"))`; `piped_view` names the view that renders when stdout is not a terminal and nothing selects another, and `ResultNode` publishes it as `piped`, the default when none is named; `ResultViews::declared(name, DeclaredView<V>)` adds a declared view, which the result resolves through the overrides; a rows view is `RowViewEntry::Whole(View<[R]>)`, `Row(RowView<R>)`, `DeclaredWhole(DeclaredView<[R]>)`, or `DeclaredRow(DeclaredRowView<R>)`, each `Into<RowViewEntry<R>>`. A result type is `Serialize`, so a hook can add a machine view to any result: `AttachedCommand::views` takes an `AttachedViews` record of erased `ResultView`s (`View<serde_json::Value>` or `RowView<serde_json::Value>`, each `Into<ResultView>`) with the default and the piped view inside, the same shape as `ResultViews`. `RowSource<R>` is any iterator of rows (`out.results(rows)` converts one through `From`, a `Vec` included), an iterator of `Result<R, Error>` rows through `RowSource::try_iter`, or a `Stream` of `Result<R, Error>` rows through `RowSource::stream`, where `loomcli_core::Stream` re-exports `futures_core::Stream`; an `Err` item stops the sequence; `incomplete_result()` is the declared view of the line a stopped sequence writes.

**Result transforms.** `ResultTransform::new` takes a synchronous `FnMut(T) -> Result<T, Error> + Send + 'static` for a result value or a row of type `T`. It keeps that Rust type. For a hook-added view, a typed transform runs before core serializes the result. `ResultTransform::json` takes the same form over `serde_json::Value`. It serves hook-added views and results whose value or row type is `serde_json::Value`. For a hook-added view, core serializes the value or row before the JSON transform runs. The transform may return any JSON shape. Core reports an incompatible transform when the result is emitted. The `@loomcli/core/result-transform` defect names the plugin and the Command, exits 1, and uses the generic message in a distributed build. For state that belongs to one invocation, the middleware constructs the transform inside its handler.

Core applies the transform once to a value and once to each row. A row view receives each transformed row before core requests the next one. For a whole view over rows, core collects every row before it starts transforming them. An `Err` from a transform follows the same path as an `Err` from a view, with its failure class and exit code. A stopped sequence leaves any written rows in place and omits its tail. A whole view writes only after every row transforms successfully. Without an assignment, the result reaches the view unchanged. The transform applies only to `out.results` on a Command that declares a result.

**Row cancellation.** Both a row view and a whole view check cancellation before asking for a row and again before rendering or collecting it. The process signal listener cancels the run on its own thread, so the row loop can see SIGINT at the next check even while the runtime is busy. Each delivered row also consumes Tokio cooperative budget so other runtime tasks can make progress. A row delivered during cancellation counts as yielded and stays unwritten. Core checks again once the source poll returns.

<a name="formatter-views"></a>

**Formatter views.** The `format-views` feature exports `jsonl_rows::<R>()` and `jsonl_rows_mapped::<R, M>(map)` beside the whole `jsonl()` and `jsonl_mapped(map)` views. A row view takes a mapping function over `&R` and writes one compact JSON line per row, including when a mapped row is an array. It declares `application/jsonl`, has no head or tail, and writes nothing for an empty source. The formatter appends a missing `jsonl` as a row view on a rows result and as a whole view on a value result. An author can declare their own `jsonl` to choose how it renders.

**Registry and overrides.** `override_view(key, replacement)` is one operation over `OverrideKey`: a `DeclaredView<D>` takes `View<D>`, a `DeclaredRowView<R>` takes `RowView<R>`, and `failure::<F>()` takes `FailureView<F>`. Resolution is first in wins: the application's `overrides`, then each plugin's `views` in installation order, then the declaring contributor's default; inside one contributor the first override of a key wins. A declared view is its identity and the type of the view it declares (`View<D>` or `RowView<R>`), so an override keyed by a declared view matches every declaration of that identity and type, and a bare view is never overridden. `Application::overrides` checks each key against core's own views and the overrides listed before: one identity with another view type is `two-package-copies` at the call. A result's views are reached by name. A bare view in them, `json()` and every pack view included, carries no identity, so no override reaches it; a declared view added with `ResultViews::declared`, or a `DeclaredView<[R]>` or `DeclaredRowView<R>` given to `RowViews::view`, keeps its identity, and the result resolves it through the registry as `out.render` does. A plugin's `views` list holds `ViewContribution`s: its declared views and its overrides.

**Live regions.** `out.region(options) -> Region`, a `Clone` handle with `live()`, `signal() -> CancellationToken`, `closed_by() -> Option<RegionCloser>`, `on_close(FnOnce(&Region))`, `draw(&data, &view)`, `end(EndState, Option<&str>)` with `EndState::{Ended, Failed, Skipped, Warned}`, and `report(ProgressReport)`. `end` resolves once the close is written and rejects with stderr's failure when stderr refused a write before it or refuses the close; a region that is not live, or already closed, resolves at once. Every open region sits at the bottom of stderr in open order; core erases the stack before every other stderr write, lane, `print` on a result Command, `out.draw`, failure report, incomplete-result line, or an `on_log` hook's record, and draws it again after, and while stdout is a second terminal stream a stdout write issued with a region open joins stderr's order and does the same, unless a sequence holds stdout's order. A region is live when stderr is a terminal and either it takes input and the terminal moves its cursor, or it takes no input, the run's verbosity is 0 or more, and the terminal redraws in place. The terminal moves its cursor when the plain switch is off and `TERM` is not `dumb`. Redrawing also requires `CI` to be unset, empty, or `false`; a region that is not live calls no view and writes nothing. `draw` renders its view at the call with stderr's context and returns a `'static` future that writes the frame, so a frame drawn inside an `on_close` handler, which runs synchronously as the region closes, after `closed_by` is set and before the signal is cancelled, is the region's last frame without being awaited. `RegionCloser::{End, Completion, Failure, Cancellation}`: `end()`; the opener finished with the region open (the action's regions as it returns, every other once the chain has unwound); a failure about to be reported; the run's cancellation, which closes every region at once, waiting ones included, and any region opened or closed after it. An input region holds every other region's frame until it closes, and a second waits to open. `lend_terminal(work)` ends the row the last write left, holds every frame while `work` runs, then writes a line break and draws the stack below what the work wrote; a failure report and the incomplete-result line wait for every lend. A region's close queues its output at the call. A log line or a hook's record takes the same stderr order and uses the immediate write path when the stream is ready and its turn is clear. The next caller to take stderr's turn sends queued writes that have no caller awaiting them, or a task core spawns sends them. The screen model is `output::screen::Screen`, the registry `output::region::Regions`.

**Plain switch.** Core settles the switch at host capture from a marked long spelling before the first bare `--` or a nonempty `ACCESSIBLE` value. The switch and `TERM=dumb` turn off live drawing on both destinations. Terminal input regions still open in order, and their `draw` waits for the turn without calling the view. The prompts crate reads `Region::live` and uses the same raw-key reader in both modes. `loomcli_prompts::views::question_line()` declares the overridable `QuestionLine` view for the pieces of a line-based question.

Core reserves ordered tree close for Loom's own crates through `Out` and `Region` hooks hidden from the documented API. See [Progress lines](#progress-lines) for how `loomcli-prompts` uses them.

**Progress events.** A region's reports build `ProgressEvent { id, state, label, completed, total }`. The first report builds `Started` and later reports build `Updated`. `Region::end` takes `EndState::{Ended, Failed, Skipped, Warned}` and reports the corresponding `ProgressState`. A close for completion, failure, or cancellation reports `Ended`, `Failed`, or `Cancelled`, respectively. `ProgressReport::new().completed(n).total(n).label(text)` keeps the last reported value for each field left unset. The label reads as plain text. A label passed to `Region::end` replaces it on the end event alone. Core delivers each event inside the call that built it to `InvokeOptions::on_progress`. Under `run()` only the hidden test observer `__private::observe_progress(options, observer)` receives events. `ProgressState::as_str()` returns the lowercase name of the event state. The MCP plugin includes skipped and warned states in its progress notifications.

### Progress lines

`loomcli_prompts::progress(&ctx, ProgressSettings::new(label))` opens a root line and returns its `Progress` handle at the call. Action, middleware, and configuration source contexts supply the run's output and terminal facts through `ProgressContext`. `ProgressParts` keeps an `Out` so the root can open regions for its tasks. `Progress` is `Clone + Send + Sync + 'static`. Clones share one line. Dropping any handle leaves its line running until an explicit end, its parent's end, or a core close. Labels, end messages, and units are marked text. Each line keeps its own counts and elapsed time. [Progress reference](../../../docs/libs/prompts.md#progress)

`loomcli-prompts` calls the internal `Out` and `Region` hooks that core uses to close a progress tree in order, write a kept tree as one block, and share one terminal height ledger per run. The public `Region` API offers no ordered close for another library's tree.

**Ending a line.** `skip().await` and `warn().await` use the current label. `skip_with(message).await` and `warn_with(message).await` replace it on the end line and event, as `end_with` and `fail_with` do. A skipped live line is dim with the info glyph. A warned live line uses the warning glyph and token. Off a live region, the two ends write through `out.info` and `out.warn`, respectively. `clear().await` removes the live frame and its tasks without a blank row, leaving frames already committed by a terminal lend in scrollback. In plain output, the start line stays. Clearing reports `Ended` with the last reported label. All explicit ends return `Result<(), Error>` and the first end wins. `track` still chooses success or failure from the work's `Result`.

**Rate and time left.** `ProgressSettings::new(label).total(n).estimate().unit("files")` enables the default view's rate and time left and names the counted unit. The estimate switch defaults to off and the unit is optional. Every update with a `completed` count is a sample, including a repeated count. The opening count contributes no sample. The samples use the same monotonic Tokio clock as elapsed time, so tests supply time through the paused runtime clock. The rate uses the latest report and the latest one at least 10 seconds older, or the first sample in the current window if none is old enough. A backward count starts a new window. After the samples span a second, the rate holds between reports and the time left counts down to zero on the existing frames. A rate of zero, an unknown total, or a count at or above the total leaves the time left absent. A line without a total can still show its rate. The default view draws these figures on running frames alone. [Rate and time left reference](../../../docs/libs/prompts.md#rate-and-time-left)

**Log input.** `line.log(text: &str)` adds marked text synchronously. `line.log_stream(chunks)` starts reading an owned `loomcli_core::Stream<Item = Result<String, Error>> + Send + 'static` at the call. The returned `Send + 'static` future resolves to `Result<(), Error>` when the source finishes and returns its error unchanged. Reading continues independently of that future, including after the progress line ends. Each source owns its unfinished line. Finished lines join the log in completion order, followed in live frames by unfinished lines in source opening order. Ending the progress line first finishes the partial lines it has received, then discards any later text. A source error finishes its partial line and leaves the progress line open.

**Child output.** `line.log_output() -> ProgressLogOutput` opens a byte source for `Host::spawn`. `ProgressLogOutput::child_stream(&self) -> ChildStream` supplies a destination for `SpawnOptions::stdout` or `SpawnOptions::stderr`. Use a separate output for each pipe. The destination decodes raw UTF-8 across writes, replaces invalid bytes, and escapes the text before adding it to the same log. The child stream keeps the source alive when the output handle drops. After `child.exited().await`, `output.finish()` consumes the output and finishes its partial line. Ending the progress line also finishes the source. Child writes after either end succeed and discard their bytes, so the child can finish. The author decides how the child's exit ends the progress line.

```rust
use loomcli_core::SpawnOptions;
use loomcli_prompts::{ProgressSettings, progress};

let install = progress(&ctx, ProgressSettings::new("Installing dependencies"));
let stdout = install.log_output();
let stderr = install.log_output();
let child = ctx.host.spawn(
	"npm",
	["install"],
	SpawnOptions::new()
		.stdout(stdout.child_stream())
		.stderr(stderr.child_stream()),
);
let exit = child.exited().await;
stdout.finish();
stderr.finish();
```

**Log display.** `ProgressSettings::log_rows(usize)` sets the maximum live rows, default 5. `log_limit(usize)` sets the lines kept at an end, default 1000. Each accepts zero independently. The log splits on LF and CRLF, lets a lone CR restart its line when more text follows, and limits each line to 4096 code points plus the ellipsis when clipped. The next frame draws the newest rows as plain dim text with terminal controls removed, tabs expanded, and bidirectional controls escaped. Success, skip, and clear remove the live log. Failure, warning, and cancellation write the retained lines directly above their own end line, with a count of discarded earlier lines when applicable. The retained lines are one glyphless message through `Message::new(text).view(&view)`, sent through `out.error` on failure and `out.warn` on warning or cancellation. They show at every verbosity and land in `messages` under invocation by name. The same lanes and view apply to a kept tree and to plain output, where cancellation writes the kept log alone. [Progress log reference](../../../docs/libs/prompts.md#a-lines-log)

**Terminal height.** A per-run slot reached through `ProgressContext` owns the shared ledger. Only lines on that run's live stderr join it. A nested `ctx.invoke` has its own run. Each frame reads the current rows from `HostTerminal::stderr()`. Open lines reserve one row each and split the remaining rows among their logs in equal shares, up to each log's need, with extra rows going to the lines that opened first. Finished task rows use the space left after logs, with the oldest finished rows giving way first. Each line draws the smaller of its share and the space the other lines' latest frames leave. If a line opens with no row left, the earlier roots with log or finished rows redraw in opening order before it draws. With room for the open lines' own rows, a frame adds no rows past the terminal's height.

**Tasks.** `parent.task(ProgressSettings::new(label)) -> Progress` opens a task at the call. The owned handle supports the same operations as a root, including opening tasks. It can move into an independent Tokio task, or the author can await or join work in the current action. Each task has its own settings and figures. The root's region draws the tree in opening order, using two columns of indent per level and the root's existing timer. Each task opens a reporting region through the root's output. That region draws no frame. A task's `update` redraws the root's frame. Logging waits for the next frame. A parent's explicit end applies to open descendants with their own labels, deepest first. On a core close, the events follow region opening order and the plain ends are written deepest first. An invocation by name thus receives its events and plain `messages` in different orders. An end freezes the line's figures at that moment. Calling `task` on a closed parent returns a closed handle and emits no output or events. Concurrent task opens and explicit ends within a tree queue their plain lines and events in the same order as the changes to the tree. Core takes its place in the same order when it closes a tree on completion, failure, or cancellation. Once the parent closes, a later open or end on a task under it has no effect.

**Keeping a tree.** Success and skip collapse the tasks of that group. `ProgressSettings::keep_tasks()` keeps them on those ends, including a close for completion. Failure, warning, and cancellation keep the tasks, and clear removes the group. A kept tree writes each end line through the progress view with its kept log directly above it. The ending call queues the entire tree synchronously, so writes from other lines cannot split it. This includes tasks whose rows yielded to terminal height. Off a live region each task writes its start and end through the normal lanes as those events happen, with indentation inside the message, after the lane glyph. A task's kept log is written at its own end in that mode. [Task groups reference](../../../docs/libs/prompts.md#task-groups)

**View data.** The progress view's `ProgressState` is `#[non_exhaustive]` and includes `Skipped` and `Warned`. `loomcli_prompts::views::progress_line()` receives `ProgressLine` with `estimate: bool`, `rate: Option<f64>` in units per second, `remaining: Option<f64>` in milliseconds, `unit: Option<String>`, `log: Vec<String>`, `depth: usize`, and `tasks: Vec<ProgressLine>`. The builder defaults to an estimate off, unknown figures and unit, root depth, and empty lists. Built frames carry figures even with the estimate off, a height-fitted log and tree, and a depth for each line. End frames carry frozen figures and an empty log. A finished task in a running tree can still show its kept tasks. Every row in a running frame fits the destination's columns, or 80 if unknown. The rate gives way before the time left. Next the label clips, then the bar, elapsed time, and counts drop in that order as needed. At the narrowest widths the row keeps its leading columns at grapheme boundaries. A label with a line break shows its first line and an ellipsis on a fitted row. An end line written to scrollback keeps its full text. [Progress view reference](../../../docs/libs/prompts.md#progress-view)

### Logging

**Log calls.** `Log` offers synchronous `trace`, `debug`, `info`, `warn`, and `error` methods. Each takes `(impl Into<MessageText>, impl Into<LogFields>)`. Pass `LogFields::new().field(name, value)` or `()` for no fields. The builder accepts any `Serialize` value and copies it to JSON when `field` is called. The existing builder serves both message templates and structured records, so authors use the same field names and values even when they build them dynamically. A call creates an event only when a hook receives it or the verbosity shows it.

**Bound fields.** `Log::with(&self, fields: impl Into<LogFields>) -> Log` takes the builder's JSON copy, applies redaction once, and returns a log with those bound fields. The returned log keeps the receiver's plugin and skips the same hook, if any. A nested binding replaces an earlier field of the same name, and an event's own fields take precedence over its bound fields. A replacement keeps the field's position. Every log supports `with`, including a log destination's.

**Redaction.** `Application::log_redact` is a consuming builder method with the same state bound as `shutdown_timeout`. It takes a slice like `.log_redact(&["password", "accounts.secret"])` and sets the application's list. An empty list redacts nothing, as does an application that omits the setting. The method checks the list at the call. An empty path or an empty key panics at the call under the Declaration faults deviation. The rule, sentence, and correction match the reference: `@loomcli/core/invalid-redact-path`, `The Application redacts ".password", which is not a dotted path of nonempty keys.`, and `List dotted paths of nonempty keys, such as password or user.token.` The finding reconstructs `.log_redact(&[...])` and marks the entry at `0.<index>`.

Core applies paths to the serialized JSON fields. serde can rename a Rust member or construct a different shape, so the paths address the keys that would appear in a record. Each path starts at a top-level field and splits on literal dots into nonempty object keys. A path passes through every item of an array, including nested arrays, without consuming a key. A match replaces the whole value with `"[Redacted]"`. A missing key adds nothing, and a path below a replaced value adds nothing. To record a Rust error, `LogFields::error_field(name: &str, error: &Error)` copies its name, message, and any captured stack and cause. The builder identifies the field as an error until redaction finishes. A path that redacts the error's `message` also redacts its `stack` because it can repeat the message. An ordinary serde object follows the paths as declared. A path reaches only the fields, so the event keeps the template and its separate failure and defect facts. Core redacts bound and call fields before merging them. Every hook, log record, and log-line view reads the resulting fields.

```rust
use loomcli_core::{Application, Context, LogFields, LogLine, Opt, View, log_line, override_view};

let app = Application::new("ledger")
	.global_option("verbose", Opt::count().short('v').control().verbose())
	.log_redact(&["token"])
	.overrides([override_view(log_line(), View::new(|line: &LogLine, _| {
		let mut parts = vec![line.text.clone()];
		parts.extend(line.fields.iter().map(|field| {
			format!("{}={}", field.name, field.value)
		}));
		parts.join(" ")
	}))])
	.action(|ctx: Context| async move {
		let request = ctx.log.with(LogFields::new().field("request_id", "r1"));
		request.debug("Checked {request_id}.", LogFields::new().field("token", "secret"));
		Ok(())
	});
```

**Message templates.** The event's `message` keeps the template as written. The log line fills `{name}` from any field of that name, including bound fields. Names in placeholders contain one or more ASCII letters, digits, or underscores. Paired braces `{{` and `}}` each render as one brace. A placeholder with no matching field stays as written. So do forms with alignment, formatting, or `@` or `$` operators. The line places string values directly and other values as compact JSON. It trails unplaced fields in event order as `name=value`, quoting a string as JSON when it is empty or contains whitespace, `"`, or `=`. A field with string `name` and `message` members displays as `name: message` in both positions. A trailing error value uses that text without JSON quotes. The view receives control characters and Loom markup escaped in the filled text and in every trailing name and value. `LogLine::text` marks each placed value without whitespace with `nowrap`.

**Log-line view.** `log_line() -> DeclaredView<LogLine>` returns the declared view for `@loomcli/core/log/line`. `LogLine` carries `level: LogLineLevel`, `text: String`, `fields: Vec<LogLineField>`, and `event: Arc<LogEvent>`. Each `LogLineField` has `name: String` and `value: String`. The two records are `#[non_exhaustive]`. `LogLineLevel` has `Trace`, `Debug`, `Info`, `Warn`, and `Error`. The `event` is the same event the hooks read.

The default view uses `Glyph::PointerSmall` with `dim` for `Debug`, `info` for `Info`, `warning` for `Warn`, and `error` for `Error`. The message uses the terminal's own style and the trailing fields use `dim`. `Trace` uses two spaces and `Glyph::LineVerticalDashed0` and fades the line with `dim.faint`. The view marks each trailing `name=value` pair with `nowrap` and wraps the line under its gutter. `Application::overrides([override_view(log_line(), View::new(render))])` replaces the view through the ordinary registry. An empty result suppresses the line. Core keeps a final line break from the view or adds one. An override's `Err` follows the ordinary failure path after the chain's outcome. Errors from several lines report in call order. A write refusal follows the broken-destination path.

**When a line shows.** Core shows log lines at `-v` from `Debug` through `Error`, and at `-vv` adds `Trace`. It shows no lines at default or quiet verbosity. Core renders an eligible line on stderr before handing the event to hooks in installation order. Core sends failure events only to hooks. After graph build each failure core reports produces an `Error` event, or a `Fatal` event with defect details for a declaration fault or defect. The failure form supplies the message.

Each `LogEvent` keeps `time`, `level`, `message`, `fields`, `application`, `run`, `path`, `plugin`, `failure`, and `defect`. An action under a Command listed by a plugin logs under that plugin's identity, including actions of its descendants. An action on an application Command has no plugin identity. The run id is one 32-character hexadecimal string per run, and the path is the route the emitting run has published. Each hook receives a `LogDestination { env, home, platform, uid, stderr, log }`. The environment includes preparation's additions for later events. The destination also offers `warn()` through the outermost run's warning lane. `LogDestination::run_scope() -> Weak<()>` gives hooks a shared identity for the outermost run. Compare handles with `Weak::ptr_eq` and release associated state after the handle expires. The destination's log belongs to that hook's plugin and records under the outermost run. Its events reach the view and every other installed hook, skipping the receiving hook. The hook's first `Err` reports once after the run's outcome as `foreign-throw` and forces exit 1. `output::RunLog` delivers events. `Plugin::on_log` installs each plugin's hook and the hidden `__private::install_log_hook(app, hook)` installs a test hook after them.

Both the line and the hook's destination follow the outermost run, including under `Context::invoke`. A nested invocation captures its own messages without log lines. Under `Application::invoke` the lines follow the invocation's own verbosity and enter its captured `messages`. The destination's `stderr` is `None` for such a run. Its `warn()` writes to that invocation's captured `messages`. Console records join stderr's order on a terminal and on a pipe. A line or record reaches the stream in its call when its `OutputStream::write` completes on the first poll and no earlier write or sequence holds its turn, including stdout when both streams share the terminal. A write that returns `Pending` retains its place. On a terminal the queue writes above live regions. After the process-end drain, a log write first sends any writes queued since the drain, then goes below the last frame without redrawing the regions. An abort before the queue drains preserves only writes already handed to the stream.

**First-party log lines.** Core and first-party plugins declare the reference's templates and use its field names. Core logs a dropped configuration fill as `Ignored option "{option}" from {label}: {issue}`. Templates live in message modules. Writers pass values as fields, and core escapes them when it renders a line. The logging plugin uses the destination's `log` to report `Logging to {path}.` at debug after the first successful append for each file destination in an outermost run. It reports `Rotated {path}.` at trace for a rotation that moved or removed the file. Plugins report successful external changes at info. `File written.` and `File removed.` carry `path`. `Program run.` carries `arguments`, `code`, and `program`. `Binary replaced.` carries `from`, `path`, and `to`. An environment import, a configuration read, and a service-manager read produce no change event.

### Logging plugin

`loomcli_plugins::logging::logging()` defaults to one file at `LogLevel::Info`, with a rotation
threshold of 10,000,000 bytes and five retained copies. The single-destination builder keeps
`.level()`, `.target(LogTarget::File | LogTarget::Stderr)`, `.file()`, `.max_bytes()`, `.keep()`,
`.user()`, `.group()`, `.mode()`, `.place()`,
and `.on_error()`. `.destinations(list)` replaces the shorthand with an ordered list of
destinations and carries the variable and failure-hint settings forward. The returned builder
has no shorthand destination setters. The list takes `IntoList<LoggingDestination>`. The opaque
`LoggingDestination` implements `From` for each of the three destination builders. A tuple holds
mixed builders, and `Vec::<LoggingDestination>::new()` disables recording.

```rust
use loomcli_core::{Application, LogLevel};
use loomcli_plugins::logging::{ConsoleDestination, FileDestination, logging};

let app = Application::new("ledger").plugins((logging().destinations((
	FileDestination::new().file("audit.jsonl").level(LogLevel::Debug),
	ConsoleDestination::new().level(LogLevel::Warn),
)),));
```

`FileDestination` has the shorthand file settings and defaults. `ConsoleDestination` writes to
stderr and has a level setter. `OpenTelemetryDestination` takes an emitter and also has a level
setter. Each destination defaults to `Info`, filters independently, and accepts every `Fatal`
event. `LogLevel::Fatal` is also an author-selectable floor and appears as `"fatal"` in the file
fact. The level variable accepts the five levels listed below. File and console destinations receive identical
JSON Lines bytes for the same event. A file failure calls that file's `on_error` if set. A callback
that succeeds, or an absent callback, lets the later destinations write. A callback or emitter
that returns `Err` stops this installation's delivery for that event and takes the ordinary
`on_log` hook failure path. Core still delivers the event to later hooks. The shared logging
reference specifies paths, who owns the files, rotation, and console delivery. See [Logging plugin](../../../docs/plugins/logging.md).

**A place for each run.** `.place(f)` takes
`Fn(&LogPlaceContext) -> LogPlaceChoices + Send + Sync + 'static`. `LogPlaceContext` is
`#[non_exhaustive]` with the public fields `system: bool`, `uid: Option<u32>`, `home: PathBuf`,
`env: Env`, `platform: String`, and `path: Option<PathBuf>`, `None` when the other settings give no
path. `LogPlaceChoices` is a builder with `.file()`, `.user()`, `.group()`, and `.mode()`, and its
default keeps every setting. The plugin calls the function each time it resolves the file, and
holds no lock while it runs. The function has no error to return: a panic ends the run, as
[a panic in author code](../deviations.md) does everywhere, and in `install` it comes before anything
is written.

**Operator variables.** The plugin uppercases the application name, replaces each character
outside `A`–`Z` and `0`–`9` with `_`, and appends `_LOG_LEVEL` or `_LOG_FILE`. For `my-tool`, the
variables are `MY_TOOL_LOG_LEVEL` and `MY_TOOL_LOG_FILE`. `.level_env()` and `.file_env()` each
take `LogVariable::Application` (the default), `LogVariable::Named(name)`, or
`LogVariable::Disabled`. The plugin reads the log destination's environment before filtering
each event, including events from configuration sources and runs nested in the outermost run.
An installation without a file destination skips both variables.

An empty or whitespace-only value counts as unset. The level variable trims whitespace and
matches `trace`, `debug`, `info`, `warn`, or `error` without regard to case. It sets the floor for
every file destination. The file variable supplies the first file destination's path under the
same resolution rules as `.file()`. It keeps its native bytes, which the resolver reads through
`DirectoryFacts::env_os`, and each message or `path` field that repeats the path shows a byte
outside UTF-8 as `\xFF`. A level outside UTF-8 is rejected. The resolver uses the nonblank path as supplied and checks
whether the existing file, or the nearest existing directory for a missing file, allows the
append. A trailing path separator or a directory at the given path rejects the override. A
value the host cannot resolve is rejected, and the first file keeps the author's path. For
example, `~/x.jsonl` requires an absolute home and a bare name requires a logs directory. The
check creates nothing. A writable device accepts records without rotation. Console and
OpenTelemetry keep their declared levels, and the other file destinations keep their paths.

A rejected override leaves the author's setting in effect for that variable. At the first log
event with a rejection, the plugin warns at every verbosity, even if no destination records
the event. It issues one set of warnings per outermost run, level first when both values fail.
`LogDestination::warn(&self, text: &str)` queues a warning through the outermost run's warning
lane in call order. An `Application::invoke` run has no destination stderr stream and captures
the warning in its `messages`. `NAME` and `VALUE` stand for the variable's name and value after
control-character escaping.

- `Cannot use NAME=VALUE as a log level. Use trace, debug, info, warn, or error; using the application's log levels for this run.`
- `Cannot append to the log file VALUE named by NAME. Set it to a writable file path; using the application's log file for this run.`

**The file fact.** The module `loomcli_plugins::logging::extension` is available under
`#[cfg(any(feature = "logging", feature = "logging-extension"))]`. It exports `LOGGING_FILES`,
`resolve_logging_files`, `resolve_log_file`, `LoggingError`, `LoggingErrorKind`, `LogVariable`,
`LoggingFilesFacts`, `DeclaredLogFile`, `ResolvedLogFiles`, `ResolvedLogFile`, `LogProtection`, `RejectedLogVariables`, and
`RejectedLogVariable`. The writers require `logging`. On every graph build, the
plugin attaches `LOGGING_FILES` (`@loomcli/plugins/logging/files`) to the root Command. An author
reads it with `read_extension(&graph.root, &LOGGING_FILES)`. `LoggingFilesFacts::new(files)`
builds the fact from `DeclaredLogFile::new(level)` entries, with `.file()` for an explicit path,
`.user()`, `.group()`, and `.mode()` for its protection,
and `.level_env()` and `.file_env()` on the fact for variable bindings. Authors read the
`files`, `level_env`, and `file_env` public fields. The fact stores the files
in declaration order with each declared level, the optional file string and protection, and
`place`, a number that stands for the author's function in the process that built the graph. The
serialized fact omits `file` for the default path, `user`, `group`, `mode`, and `place` when unset, and omits `levelEnv` or `fileEnv` for a derived name.
An explicit variable binding serializes as its name or `false`. With no file destinations, the
fact contains an empty `files` list. Inspection requires no host.

`resolve_logging_files(&facts, application, &directory_facts)` uses core's `DirectoryFacts`
for the environment, home, platform, and user ID, which `with_uid(Option<u32>)` adds to facts
`new` built and `uid()` and `platform()` read back. The plugin uses the same resolver as authors. It
calls the author's `place` when the fact's number stands for one in this process. It
returns `ResolvedLogFiles` with `files` and `rejected`. Each `ResolvedLogFile` has an effective
`level`, a `path: Result<PathBuf, LoggingError>` for the absolute path or an unresolved
directory, and a `protection: LogProtection` with the optional `user`, `group`, and `mode` of a new
file. Where `<APP>_SYSTEM_SERVICE` in the environment names an account, the files are that system
service's. `rejected.level` and `rejected.file` each hold an optional `RejectedLogVariable`
with its name and value for the caller, each byte of the value outside UTF-8 as `\xFF`. `ResolvedLogFiles`, `ResolvedLogFile`, `LogProtection`, `RejectedLogVariables`, and
`RejectedLogVariable` are `#[non_exhaustive]` with public fields. The resolver creates no files
or directories.

**Failure hints.** `.failure_hint(FailureHint::Runtime)` is the default. It skips `UsageError`
and its descendants, including `InputError`. `Always` includes usage errors. `Defects` covers
`InternalError` and `DeclarationError`. `Disabled` suppresses the plugin's hints. For each
distinct path that received the failure's own record, in declaration order, the report includes
`Read the log of this run in <path> (run <id>).` The hint uses the actual appended path and
the failing run's ID, including when a nested invocation writes to the outermost run's file.
It passes both through `escape_control_characters` and then `escape`. The plugin stores each failure's appended
paths by run ID, so concurrent runs of one Application each get their own hint. Collecting the
hint removes that entry. `run_scope()` expiry also releases entries, including when an earlier
failure hook's `Err` ends hint collection. `LogDestination::hold_for_run` keeps the cleanup
guard alive until the scope expires.

After graph build, core delivers the failure event to log hooks before collecting failure
hints. The event's `FailureForm` has empty hints. `FailureHookContext::run` is the same ID the
event carries. Core adds the collected hints to the form used for reporting and to the named
invocation's returned form. This order lets the plugin point to a failure that is the file's
first record and lets other hooks correlate a failure with its log events.

**OpenTelemetry.** `OpenTelemetryDestination::new(emit)` accepts a synchronous
`F: Fn(OpenTelemetryLogRecord) -> T + Send + Sync + 'static` where `T: IntoOutcome`. The emitter
owns the record and can forward it to the author's SDK or retain it. The author configures the
SDK, resource, processors, exporters, and shutdown. `OpenTelemetryLogRecord` is
`#[non_exhaustive]` with public fields. Loom leaves the integration to the closure because the
pre-1.0 OpenTelemetry crate changes frequently. The plugin has no OpenTelemetry dependency or
adapter feature. The compiled Rust guide example forwards the record to an
`opentelemetry::logs::Logger` and converts its JSON attributes to `AnyValue`.
See [Forward records to OpenTelemetry](../guide/plugins.md#forward-records-to-opentelemetry).

| Record field | Event data |
| --- | --- |
| `timestamp: SystemTime` | The event's instant. |
| `severity_text: &'static str` | The event's lowercase level. |
| `severity_number: u8` | `Trace` 1, `Debug` 5, `Info` 9, `Warn` 13, `Error` 17, `Fatal` 21. |
| `body: String` | The message template as written. |
| `attributes: serde_json::Map<String, serde_json::Value>` | `loom.fields`, `loom.path`, `loom.plugin`, `loom.run`, `service.name`, and `service.version`. |

Attributes preserve nested arrays, objects, nulls, and core's field redaction. A core event has
`loom.plugin` set to `null`. A failure adds
the complete event form at `loom.failure`. A defect adds `exception.type` and `exception.message`,
and `exception.stacktrace` when the defect carries a stack. The record owns its containers, so an
emitter can change them independently of events sent to other destinations. The run ID stays an
attribute. The author's SDK supplies any trace context.

## 6. Failures

**The trait.** `Failure: Debug + Send + Sync + 'static` with `class()`, `failure_class()` (`where Self: Sized`), `base()`, and `as_any()`: what identifies the class and its chain. The facts a reader reads, `message()`, `cause()`, `code()`, and `exit_code()`, are methods of `FailureFacts`, implemented once for every `F: Failure + ?Sized`, so no impl can override them: core reads both codes from `class()` alone, and one class never exits with two codes. The message and cause live on the root `LoomError` value. A failure is not a `std::error::Error`. `dyn Failure::downcast_ref::<F>()` and `is::<F>()` walk the bases, as `instanceof` walks the prototype chain.

**Classes.** A class's facts live once in a `static FailureClass` (`name`, declared `code`, declared `exit_code`, `parent`); `code()` and `exit_code()` walk to the nearest ancestor that declares one, `declared_code()` and `declared_exit_code()` read the class's own, and `extends(&class)` compares classes by address up the chain. `FailureExitCode::new(n)` and `FailureClass::new` assert their grammar in `const`, so a bad exit code or failure code is a compile error.

| Class | Parent | Failure code | Exit |
| --- | --- | --- | --- |
| `LoomError` (abstract) | none | `failure` | 1 |
| `UsageError` (abstract) | `LoomError` | `usage` | 2 |
| `InputError` | `UsageError` | `invalid-input` | 2 |
| `UnknownCommandError` | `UsageError` | `unknown-command` | 2 |
| `NonCallableCommandError` | `UsageError` | `missing-subcommand` | 2 |
| `UnexpectedArgumentError` | `UsageError` | `unexpected-argument` | 2 |
| `UnknownOptionError` | `UsageError` | `unknown-option` | 2 |
| `MissingValueError` | `UsageError` | `missing-value` | 2 |
| `UnexpectedValueError` | `UsageError` | `unexpected-value` | 2 |
| `RepeatedOptionError` | `UsageError` | `repeated-option` | 2 |
| `MisplacedOptionError` | `UsageError` | `misplaced-option` | 2 |
| `FatalError` | `LoomError` | `fatal` | 1 |
| `TerminalUnavailableError` | `FatalError` | `terminal-unavailable` | 1 |
| `WorkingDirectoryError` | `LoomError` | `working-directory-unreadable` | 1 |
| `DeclarationError` | `LoomError` | `internal` | 1 |
| `InternalError` | `LoomError` | `internal` | 1 |
| `ResultError` | `InternalError` | `internal` (inherited) | 1 |

The fifteen `sysexits.h` constants (`EX_USAGE` … `EX_CONFIG`) are `FailureExitCode` constants.
`ExitCode` is the code a run resolves and holds any value from 0 through 255.
`ExitCode::new(code: u8) -> ExitCode` is a `const fn` that accepts the full `u8` range.
`get()` returns that byte. The `u8` parameter enforces the range at the call. Failure classes
continue to declare `FailureExitCode`, which holds values from 1 through 125.

`TerminalUnavailableError::new(application, command)` takes the application name and routed path. `command()` returns that path, empty for the root. `NonCallableCommandError::new(command, candidates)` takes the same two arguments and `.argument(word)` adds the escapable spelling. `argument_word()` returns `Option<&str>`, with `None` on invocations by name. It carries the spelling used to route to a group from a parent with arguments and passthrough off on an argv run. The failure suggests placing `--` before that spelling to pass it as an argument.

`MisplacedOptionError::new(spelling, commands)` names the Commands the option belongs to, and
`MisplacedOptionError::not_taken(spelling, command, commands)` says that the routed `command` does
not take the option and names the Commands that do. `command()` returns that path as
`Option<&[String]>`, with `None` from `new`. An empty path in `commands()` is the root. The
[shared rule](../../../docs/core/commands.md#an-option-the-routed-command-does-not-take) decides
which one core raises.

`MissingValueError::for_arity(spelling, arity, received, refused)` takes the declared and
received word counts as `usize` and the terminating option spelling as `Option<&str>`. The
refused spelling excludes attached text. A short group such as `-old` gives `-o`. At the
bare `--` or end of the line, `refused` is `None`. `MissingValueError::arity()` returns
`Option<usize>`, with `None` for a missing single-word value. `UnexpectedValueError::new`
accepts `AttachedValueRefusal::Arity` to report that the attached value must be supplied as separate
words. The existing failure codes and exit code 2 apply to both forms.

**`#[derive(Failure)]`.** One `#[failure(base)]` field holds the parent class's value; `#[failure(code = "…", exit_code = …, abstract)]` on the struct. It writes the `Failure` impl with its `static` class and, unless abstract, `From<T> for loomcli_core::Error`. Generic structs are rejected. A `code` outside the failure-code grammar and an integer-literal `exit_code` outside 1 through 125 are compile errors at the literal; an `exit_code` constant such as `EX_DATAERR` is checked by `FailureExitCode::new` in `const`.

```rust
#[derive(Debug, Failure)]
#[failure(code = "path-not-found", exit_code = EX_DATAERR)]
pub struct PathNotFoundError {
    #[failure(base)]
    base: FatalError,
}
```

**`Error`.** What author code returns: a failure, or a foreign `std::error::Error` that `?` converts. A boxed `dyn Error` and an error type that is not a `std::error::Error` (`anyhow::Error`, `eyre::Report`) convert through `Error::from_foreign(e.into())`; the blanket `From` impl leaves no room for a `From<Box<dyn Error>>` impl. Accessors: `failure()`, `foreign()`, `downcast_failure::<F>()`, and `backtrace()`. A foreign error converted by `?` or `From` keeps its type's name, and every foreign error keeps the `std::backtrace::Backtrace` captured at its conversion when `RUST_BACKTRACE` or `RUST_LIB_BACKTRACE` enables capture; a development build's defect diagnostic prints both.

**Translators.** `translate(|_: &serde_json::Error, cause: Error| Some(InvalidJsonError::new(cause)))` pairs a foreign error type with a function that borrows the error, receives a handle on it to keep as the failure's cause, and returns a failure, or `None` to pass the error on. The bound is `T: Fn(&E, Error) -> Option<F> + Send + Sync + 'static`. A translation matches a foreign error of exactly that type. Resolution: the application's list, then each plugin's in installation order; the first failure wins. Translators are synchronous and cannot fail themselves.

- **Why it borrows.** The reference's translator, `(error) => LoomError | undefined`, reads a thrown instance that several runs may share, and answers with a failure or with nothing. `&E` is that read, and `Option` is that answer, because a borrowed error has nothing to hand back. Several runs can hold one error, as the runs that share a [persistent build](#a-persistent-build-in-flight) do, and each run offers it in its own `settle`, so the translator borrows rather than consumes. `Fn + Send + Sync` stays, because those runs translate at once.
- **The cause stays the translator's choice.** The [translator](../../../docs/core/failures.md#translators) chooses its failure's cause, and core returns the translator's failure unchanged. The second argument is what the reference idiom `{ cause: error }` needs: an `Error` that is a handle on the original. A translator keeps it with the cause setters every failure already has, such as `FatalError::with_cause(message, cause)`, `LoomError::with_cause`, and `DeclarationError::with_cause`, which take `impl Into<Error>`. A translator that drops the handle leaves its failure with no cause, as a reference translator that passes no `cause` does. Through the handle, `cause().foreign()` reads the original, `downcast_ref::<E>()` included, with its type name, backtrace, and destination-write mark. To make the handle, `translated` shares the run's error once, before its first offer: it moves the error behind the private `Repr::Shared(Arc<Error>)`, which a [persistent build's](#a-persistent-build-in-flight) error already is, and each handle clones that `Arc`.
- **Public surface.** `translate`'s bound is the only public part of this: `Error` has no public type, method, trait impl, or bound for sharing, and the failure builders' cause setters take the handle as they take any `Error`. A translator's closure takes a second parameter, `_` when it keeps no cause.
- **Where it lives.** `failures/translators.rs` holds `Translation`, whose erased function is `Fn(&Error) -> Option<Error>` and makes the handle for a match, and `translated`, `(Error, translations) -> Error`, which shares the error once and offers it by reference; its callers are `settle` in `invocation/run.rs` and a source's foreign error in `inputs/sources.rs`. `failures/error.rs` holds `Repr::Shared` and its crate-private sharing, and `failures/wording.rs` holds `to_failure` and `settle`'s `Reported`, in [A persistent build in flight](#a-persistent-build-in-flight). The guides' translator examples take the handle as the cause of the failure they build.

**Failure views and encoders.** `FailureView<F>::new(|failure, ctx| …)`, whose render returns `impl IntoRendered`, with `FailureViewContext { view_context, application, path, hints, invoked_by, view, media_type }`. `encode_failure(media_type, |form| …)`, also returning `impl IntoRendered`, registers a `FailureEncoding`, which a plugin lists under `failure_encoders` and whose `media_type()` reads back; it writes the form in place of the view when the failure's selection declares that media type, the declared default standing in for the piped view under [the piped view rules](../../../docs/core/results.md#the-piped-view). `FailureForm { code, exit_code, message, hints }` serializes as `{"code","exitCode","message","hints"}`.

**Declaration faults and diagnostics.** `DeclarationError::new(rule, DiagnosticParts::new(sentence).finding(…).correction(…))` or `::sentence_only(sentence)`, and `.with_cause(error)` to keep the error a fault replaced. Its `message()` holds the whole Developer Diagnostic at 80 columns, `sentence()` the sentence alone, and `diagnostic(columns)` renders it at another width. `diagnostic_rule(identity, headline, explanation).docs(url)` is a `const fn`, so a rule is a constant and a bad identity a compile error. One `correction` call prints its sentence; two or more print one per line under `- `. `Finding::new(call, arguments).path(…).mark(…).note(…)` rebuilds the call in Rust builder syntax, read back through `call_name()`, `arguments()`, `command_path()`, `marked()`, and `noted()`. `Literal` holds the arguments: `"text".into()`, `'c'.into()`, numbers, `bool`, a `Vec` as a list, `Literal::Opaque` as `…`, and `Literal::builder("Opt::string()").call("short", vec!['F'.into()])` for a builder chain; a builder with no calls, `Literal::builder("Command::new(\"get\")")`, stands for a value. A mark is a dotted path: `1` an argument, `1.0` a list member inside it, `1.short` a setter of the chain there, `1.short.0` that setter's argument. `Literal` displays as the code a finding prints. Core's own rules are constants in `diagnostics::rules`, generated from the diagnostics reference with each headline and explanation, beside the corrections several sites share.

**Defects.** `InternalError::new(rule, parts, cause)`, `::without_cause(rule, parts)` for a contract core found broken itself, or `::message_only(message, cause)`; its `message()` is its sentence. It carries a rule: `foreign-throw` (an `on_failure` or `on_log` hook's `Err`, among others), `broken-failure-view` and `broken-failure-encoder` (a failure view's or encoder's `Err`, after core wrote the failure's default text through the plain fallback path), `next-misuse`, `result-contract`, `view-selection`, `source-answers`, `broken-destination`. `foreign-graph` is unreachable (section 7). A development build renders the Developer Diagnostic ahead of every override; a distributed build renders `<app>: Something went wrong.` at most once per run. A panic in author code is Rust's own report of a broken invariant: core does not catch it.

**Failure identity.** Core boxes each reported failure once and moves it no more until its report is written, so every `on_failure` hook and then the failure's view receive one `&dyn Failure` at one address. A plugin that correlates the two, as suggestions does, keys on that address within one report. `settle` reads each reported failure through `Error::failure()`, including one that a [persistent build](#a-persistent-build-in-flight) shares, so within one report the hook and a view for the failure's exact class read one value at one address. Core promises nothing about addresses across reports.

**Received input.** Core keeps the raw value outside `InputError` and `InputProblem`, including
their debug output, and out of its failure text. Core keys the raw value by the invalid problem's
address in the reported `InputError`'s problems vector, which stays stable from construction
through the report. The only public reader of that association is
`FailureHookContext::received(&self, problem: &InputProblem) -> Option<SuppliedValue>`.
It returns the value core held before validation or content preparation, from argv, an invocation
by name, the environment, or a configuration fill that validation keeps. `SuppliedValue::One`
holds an `OsString`, `SuppliedValue::Many` holds a flat collection, and `SuppliedValue::Tuples`
holds the groups of a multiple arity option. An issue's path identifies its rejected element.
The reader returns `None` for missing or group problems, copies of problems, problems from another
failure, and problems with no recorded value. An author's own problem, a rejected omission, an
environment value outside its option's grammar, and an invocation by name whose input could not
lower to tokens have no recorded value.

### Rust-only rules

These rules cover declaration checks, typed reads, runtime startup, and type-erased transforms.
The deviations register records the reason for each rule.

| Identity | Raised | Replaces |
| --- | --- | --- |
| `@loomcli/core/passthrough-declared-twice` | At the second declaration | The builder type closing `passthrough()` |
| `@loomcli/core/terminal-need-declared-twice` | At the second declaration | The builder type closing `needsTerminal()` |
| `@loomcli/core/option-config` | At the declaring call | The option-config unions (`Presence`, `OptionSpelling`, marks, `GlobalOmissionConstraint`, `ListBinding`) |
| `@loomcli/core/plugin-option-name` | At the `middleware`, `short`, or `env` call | `activate: readonly (keyof Options)[]`, and the settings' typed option names |
| `@loomcli/core/input-read` | At the typed read | `Register`/`AttachmentConstraint` globals and `uses`-typed `provided` |
| `@loomcli/core/handler-registered-twice` | At a plugin's second `middleware`, `on_command_attach`, `on_graph_built`, `on_unknown_option`, `on_failure`, `on_log`, `on_live_regions`, or `on_environment` call | The definition object's one key per hook, where a repeated key does not compile |
| `@loomcli/core/entry-point` | When `Application::main` is called inside a Tokio runtime | Rust-specific runtime startup. `Application::main` builds its own Tokio runtime. |
| `@loomcli/core/result-transform` | When emitting a result with an incompatible transform | The typed-transform deviation. Core checks the type-erased assignment against the declared value or row type. |

## 7. The command graph

An `Application` keeps up to two successful graph builds in memory. Source and development builds
share one slot, and distributed builds use the other. The two slots match when the reference runs
`on_command_attach` hooks. `run()` and `Application::invoke()` select a
slot from their captured host's release facts. `inspect()` selects its slot from the baked release
facts. Overlapping calls in the same slot share one successful build. A fault leaves the slot empty,
so the next call retries the build and calls its hooks again.

Cloning an `Application` shares its declarations and graph slots. An authoring call that changes
the declaration gives the resulting Application fresh slots. The graph owns its built declaration
and parser tables. The slots belong to the Application so the graph can outlive it through a reader's
`Arc`. Each outer run still captures and prepares its host and validates declared defaults and
implied values for that host. An action's `ctx.invoke` uses its run's graph. If the call omits
the zone, core reuses its parent's validated defaults and implied values without checking the zone.
An explicit zone reads the parent's zone for comparison. If the names resolve to the same
spelling, the call reuses the validated values. Otherwise core validates every default and
implied value from its declaration against the call's host before validating inputs or running
middleware. Nested calls use the resulting values and the effective zone of that call.
For `date_time()`, a validator's own zone still takes precedence for a token with no offset.
An offset or `Z` in the token still identifies its instant.
`check()` builds and judges a fresh graph on each call, independent of the slots.

`inspect()` returns `Arc<CommandGraph>`. It shares the same allocation as the graph a run or a
named invocation uses in that slot, so readers can compare them with `Arc::ptr_eq`. Serialization
equals `JSON.stringify(app.inspect())`. A reference field that holds `undefined` is `Option`
with `skip_serializing_if`. A field that holds `null` is `Option` serialized as `null`. Keys follow
the reference's object-literal order.

| Node | Keys in order |
| --- | --- |
| `CommandGraph` | `configuration`, `description`?, `globals`, `name`, `root`, `version` |
| `CommandNode` | `optionGroups`, `passthrough`, `stdin`?, `aliases`, `arguments`, `children`, `deprecated`?, `description`?, `extensions`, `hasAction`, `hidden`, `name`, `needsTerminal`, `options`, `path`, `result`, `visibleAliases` |
| `ArgumentNode` | `max`?, `min`?, `stdin`?, `type`? (content alone), `default`?, `description`?, `extensions`, `name`, `required`, `requiredWhen`, `schema`, `validateOmitted`, `validated`, `variadic` |
| `StringOptionNode` | `aliases`, `control`, `deprecated`?, `description`?, `env`, `extensions`, `hidden`, `long`, `name`, `short`, `visibleAliases`, `default`?, `envDelimiter`, `implied`, `multiple`, `required`, `requiredWhen`, `schema`, `validateOmitted`, `validated`, `arity`, `background`, `envAllowEmpty`, `lastWins`, `type` |
| `ContentOptionNode` | the string node's keys through `validated`, then `max`?, `min`?, `stdin`, `type` |
| `BooleanOptionNode` | shared keys through `visibleAliases`, then `color`, `interaction`, `negative`, `plain`, `polarity`, `schema`, `type` |
| `CountOptionNode` | shared keys through `visibleAliases`, then `quiet`, `schema`, `type`, `verbose` |
| `ResultNode` | `default`, `kind`, `mediaTypes`, `piped`, `views` |
| `OptionGroup` | `kind`, `options` for exclusive, one-required, and required-together groups. `kind`, `option`, `requires` for a requirement. |
| `PassthroughNode` | `description`? |
| `StdinNode` | `description`?, `required` |
| `ConfigurationNode` | `schema` |

`OptionGroup` and each of its struct variants are `#[non_exhaustive]`, as is `OptionGroupKind`.
`OptionGroup` serializes with `#[serde(tag = "kind")]` and variant names `exclusive`,
`oneRequired`, `requiredTogether`, and `requires`. JSON writes `kind` first, then the fields
in declaration order. The `Requires` variant carries the triggering `option` and the ordered
`requires` list. The other three variants each carry their ordered `options` list.
`kind() -> OptionGroupKind` returns the group's kind. `members()` iterates over declared
names in order, with the trigger first for a requirement, for every projection to use.
`OptionGroupKind::Requires` is also the reason of the corresponding `InputProblem::Group`.

`?` marks a key absent when the value is absent. `OptionNode` is an untagged enum of the four option nodes, with the shared accessors `name()`, `long()`, `short()`, `aliases()`, `visible_aliases()`, `hidden()`, `deprecated()`, and `extensions()`. Children, arguments, options, and globals are `Arc`s, so a context holds the routed node without copying the tree, and every node a reader receives, from a context or from `locate`, is the graph's own: a reader compares by `Arc::ptr_eq`. `extensions` and `mediaTypes` are `serde_json::Map` (insertion order, `preserve_order`). `locate(&graph, words) -> WordPosition` reads a partial invocation with the run's grammar and never fails: the words before the last go through the parser's own walk (`invocation::parse`, with routing left open where they run out at a Command with children), and an empty list reads as one empty word. Core constructs `CommandGraph` (`#[non_exhaustive]`). A clone shares the parser's tables, so `foreign-graph` is unreachable. `WordPosition::Option`'s `counts` and `booleans` are `Vec<(String, _)>` in the order the earlier words first gave each, the reference's insertion-ordered maps. `graph.command(&["cache", "clear"])` finds a node by canonical path.

`CommandNode::passthrough` is `Option<PassthroughNode>`, serialized as `null` when the mode is off. When the mode is on but the description is absent, the graph serializes an empty object and the manifest serializes an object with `description: null`. `CommandNode::needs_terminal` is `bool`. `WordPosition::Command` includes `argument: Option<Arc<ArgumentNode>>`, the graph's first argument for a word that matches no child. With passthrough off, `locate` returns an argument position for a word after `--` when a slot is available.

`CommandNode` and every option node store all retained bare names in `aliases` and the
visible subset in `visible_aliases`. The subset follows the order of `aliases`, which is
call order for a Command and, for an option, its unadvertised list then its visible list, each
in list order and without repeats. `OptionNode::aliases()` and
`OptionNode::visible_aliases()` read those lists as slices for every option kind. Inspection
writes both lists as JSON arrays. The root and nodes with no aliases publish empty arrays.

The manifest publishes the visible subset as `aliases` on each Command and option entry,
including global options, with `[]` when the entry has no visible aliases. Aliases are
part of the canonical entry. The manifest writes `aliases` after
`name` for a Command, after `negative` for a Boolean option, and after `short` for other
options.

`StringOptionNode::arity` is `Option<usize>`, serialized as `null` without an arity.
`StringOptionNode::last_wins` is a `bool`, serialized as `lastWins` and `false` by default.
The manifest writes both fields after `multiple` on string entries. Content, Boolean, and
counted entries omit them in both projections. The graph's `schema` describes one word and
its `default` keeps the declared array shape. `WordPosition::Value` reads each unfinished
arity occurrence one word at a time. An attached value on an arity spelling gives
`WordPosition::None`.

### Locating a word

`locate_os(graph, earlier, prefix)` reads the native words before the cursor and a UTF-8 prefix using the same parser as `locate`. The completion plugin accepts native passthrough words. When the prefix itself is outside UTF-8, the plugin leaves filename completion to the shell.

Every `WordPosition` variant with a prefix carries `typed: TypedInputs`.
`loomcli_core::TypedInputs` is a `#[non_exhaustive]` struct with `options` and `arguments`, each
a `BTreeMap<String, Vec<OsString>>`. `options` is keyed by the option's public name and `arguments` by the argument's declared name. The
keys iterate in name order, and each list holds that input's words in the order the parser
read them. The position reports the word being completed as `prefix`. The maps contain only
earlier words, before validation, input sources, or defaults.

- `options` includes global and local option words under their canonical names, including
  words given by aliases and attached spellings. An own option that routing still holds
  unbound uses its name on the reached Command. Booleans, counts, and implied values add no
  words. A last-wins option retains only its latest completed occurrence. An arity option
  flattens its retained occurrences and appends any words already read for an open
  occurrence. The list length modulo the arity gives the index of the next word.
- `arguments` uses the parser's positional slots. A variadic argument includes each of its
  words so far. Arguments after a variadic depend on the end of a complete line and have no
  entry in an unfinished invocation.

[Graph inspection reference](../../../docs/core/graph-inspection.md#locating-a-word)

## 8. The plugin contract

`Plugin::new(identity)` returns `Plugin<NoOptions>`; `.options::<O>()` types it `Plugin<O>`. A plugin converts into `AnyPlugin`, which `Application::plugins` takes. A first-party factory with settings returns a settings builder (`Help`, `Format`, `Version`, …) that converts into `AnyPlugin`, so `help().command(true)` sits in the same list as `suggestions()`.

`Plugin<O, L = NoLocals>` names the option types a plugin declares, one or two of them. `Plugin::typed(identity)` reads them from the type the factory returns, so the signature is the whole declaration. A struct marked `#[inputs(option_set)]` is the plugin's local set, and any other is its global options, so a plugin with one kind names one type:

| Return type | What `Plugin::typed` declares | `Globals` its middleware and source read |
| --- | --- | --- |
| `Plugin<LogOptions>`, `LogOptions: GlobalInputs` | the struct's global options, as `.options::<LogOptions>()` does | `LogOptions` |
| `Plugin<StampOptions>`, `StampOptions` derived with `#[inputs(option_set)]`, which implements `OptionSetInputs`, `EditOptions`, and `PluginShape` | the struct as the plugin's local set | `NoOptions` |
| `Plugin<LogOptions, StampOptions>` | both | `LogOptions` |

The `PluginShape` trait maps the two parameters to the pair, as `<O as PluginShape<L>>::Globals` and `Local`. Core implements it for every `GlobalInputs` type, and the derive for each option set. `middleware` and `source` are bounded on it, because their handlers read `Globals`. A helper generic over `O: Inputs` that calls either one takes `O: GlobalInputs` instead.

```rust
pub fn stamp() -> Plugin<StampOptions> {
	Plugin::typed("@acme/stamp")
}
```

A local set meets the [default placement](../../../docs/core/lifecycle-hooks.md#attaching-an-option-set) of the reference's `localOptions`, and an `on_command_attach` hook replaces it. `Plugin::new` stays the constructor of a plugin whose type states nothing, and an existing `Plugin<O>` that names global options keeps its meaning. A set built with `OptionSet::new()` has no type to name, so a plugin places it with a hook.

`with_options(|edits| …)` edits the options a plugin contributes, under the [shared rules](../../../docs/core/plugin-contract.md#editing-a-plugins-options). The editor follows the plugin's type:

| Plugin | Editor |
| --- | --- |
| `Plugin<LogOptions>` | one field per global option |
| `Plugin<StampOptions>` | one field per option of the local set |
| `Plugin<LogOptions, StampOptions>` | `edits.globals` and `edits.locals`, each with its struct's fields, so two structs that share a field name stay apart |
| `Plugin<NoOptions>`, a settings builder, `AnyPlugin` | no fields |

Every editor also has `named(declared_name)`, for an option a hook attaches, one declared with `.option(name, opt)`, and one of the plugin's Commands. A field and `named` of the same declared name edit one option. The derive writes the editor for a struct that may be a plugin's global options as it does for an option set, through `EditGlobals`. A struct that implements `GlobalInputs` by hand compiles without it, and its plugin takes edits through `WithOptions`. The call returns the same `Plugin<O, L>`, so a second call has the typed fields too, and a factory can return a renamed plugin under its own type. The `WithOptions` trait gives the same call to every settings builder that converts into `AnyPlugin`, and to `AnyPlugin`, and returns an `AnyPlugin`:

```rust
use loomcli_core::{Application, WithOptions};

let app = Application::new("reel").plugins((format().with_options(|edits| {
	edits.named("format").rename("output");
}),));
```

An edit whose name matches no option the plugin contributes, once every hook has run, is the `option-edit-unmatched` build fault.

`own_option(name)` returns the graph's node for a plugin's [own option](../../../docs/core/plugin-contract.md#a-plugins-own-names), and `own_option_on(name, &command)` looks on another Command of the graph. Both are on `MiddlewareContext`, `Context`, `SourceContext`, `FailureHookContext`, and `ProviderContext`, which has the first alone. `ValidationContext` has `public_name`. A plugin Command's action reads its inputs struct, `ctx.option::<T>(name)`, and `ctx.supplied` under the plugin's own names. Each of these fills [a removed option](../../../docs/core/plugin-contract.md#a-removed-option) as an omitted one: `None`, an empty `Vec`, `0`, a Boolean's absent value, or the declared default.

| Capability | Method | Notes |
| --- | --- | --- |
| Global options | `.options::<O: GlobalInputs>()`, `.option(name, opt)` | global options in every respect |
| Local options | `Plugin::typed(identity)` under a signature that names an option set; `command.attach_options(&set)` in a hook | default placement, or the hook's |
| Option edits | `.with_options(\|edits\| …)` | change an option's name, CLI exposure, short spelling, aliases, or extension values, or remove it, by its struct's field or by `named(declared_name)` |
| Plugin settings | `.short(name, letter)`, `.env(name, variables)` | apply the factory's settings to a global option the plugin declared, typed or by name, beneath every option edit whatever the order of the calls; a local option has its settings where its set or the hook declares it |
| Middleware | `.middleware(Activation, handler)` | `Activation::Always` or `Activation::options(["explain"])` |
| Commands | `.commands(list)` | attach to the root first, in installation order |
| `onCommandAttach` | `.on_command_attach(Fn(&mut AttachedCommand) -> Result<(), Error>)` | build; root first, depth first |
| `onGraphBuilt` | `.on_graph_built(Fn(&CommandGraph) -> Result<(), Error>)` | build; a `DeclarationError` rejects the graph, any other `Err` is `broken-graph-hook` |
| `onUnknownOption` | `.on_unknown_option(Fn(UnknownOption<'_>) -> Result<Option<OptionClaim>, Error>)` | local parse of argv, after declared spellings win |
| `onFailure` | `.on_failure(Fn(&dyn Failure, &FailureHookContext) -> impl IntoHints)` | once per rendered failure |
| `onLog` | `.on_log(Fn(&LogEvent, &LogDestination) -> impl IntoOutcome)` | once per event |
| `onLiveRegions` | `.on_live_regions(Fn(LiveRegionsState, &Arc<LiveRegionsHookContext>) -> impl IntoOutcome)` | twice per span of drawn output |
| `onEnvironment` | `.on_environment(Fn(EnvironmentContext) -> Future<Result<EnvironmentAdditions, Error>>)` | once per outer run, before validation |
| Extensions | `.extensions(list of AnyExtension)` | descriptors it defines |
| Views and overrides | `.views(list of ViewContribution)` | |
| Translators | `.translators(list)` | |
| Failure encoders | `.failure_encoders(list)` | one per media type |
| Configuration source | `.source(ConfigurationSource<Globals>)` | single slot |
| Theme | `.theme(ThemeMapping)` | single slot |

**Plugin settings.** A factory that lets the application choose a spelling or a binding applies it with `Plugin::short(name, letter)` or `Plugin::env(name, variables)` after the declaration, so a plugin typed by a derived options struct keeps its typed options: `Plugin::new(id).options::<ManifestOptions>().short("manifest", 'M')`. A setting is the option's declaration, so an [option edit](../../../docs/core/plugin-contract.md#editing-a-plugins-options) wins over it even when the setting is applied to the edited plugin. The adjusted declaration meets every rule the declaring call meets; a hook-declared option takes its setting inside the hook, and a typed local option in its set. A name that is no global option of the plugin is `plugin-option-name` at the call, whose sentence says so when the name is a local option.

**Middleware.** `Fn(MiddlewareContext<Globals>, Next) -> impl Future<Output = Outcome> + Send`, over the plugin's `Globals` above. `Next::run(self)` consumes the rest of the chain and resolves `ChainOutcome::{Dispatched, TakenOver, Cancelled}` or the failure the rest raised; dropping `Next` takes the invocation over. A second call does not compile. `Next::run` is live while the middleware's own future runs: a `Next` first polled after that future settled, such as one a spawned task or a shared slot kept, continues nothing and returns the `next-misuse` defect (`Plugin "…" called next() after its middleware returned.`). A `Next` a spawned task polled before the middleware returned holds the chain open until it settles, as an awaited one does. The rest of the chain runs on its own task, so dropping a `Next` future mid-flight (a timeout, a `select!` branch) never cancels the action: it runs to its end, its regions and provided values close, and the entry, once its middleware returns, reports what the rest settled with, its failure included, because no caller received it. `MiddlewareContext<Globals> { options: Option<Globals>, own_options, spellings, graph, command, request: Option<Request>, unknown_command, invoked_by, host, out, signal, log }` with `view()`, `select_view(name)`, `option::<T>(name)`, `on_shutdown`, `on_suspend`, `on_resume`; `own_options.option::<T>(name)` reads as every by-name read does, over the plugin's own global options and the local options it contributed to the routed Command, by its hook, its typed set, or the Command's own declaration when the Command is the plugin's, each absent unless a pass of the run validated it and none of its occurrences faulted; `own_options.validated(name)` says whether the record holds the option, which separates one that validated as omitted (reading its default or `None`) from one that is absent. `own_option(name)` returns `Option<Arc<OptionNode>>`, the graph's node for one of the plugin's own options by declared name, supplied or not, so a plugin names its option by `reported_spelling(&node)` or `node.name()` after a rename. `Spellings::get(name)` and `Spellings::iter()` read the spellings in name order. `Request { values, passthrough, stdin }` holds the routed Command's arguments and local options by name. Activation decides whether the middleware joins the chain; there is nothing to load. A `Next` a test's `middleware_context` builds resolves with the outcome the test stated instead of continuing a chain.

The chain is `invocation::chain`. A plugin's middleware joins it when its activation is `Always`, or when any option it lists is supplied after the input-source stage (a token in any spelling, a variable, or a configuration fill; a declared default never activates, nor does a configuration fill validation dropped). Entries run in installation order; the boundary past the last one raises the held fault, else resolves the view selection (`view-selection`: a name the result does not hold, or any name on a Command with no result, naming the plugin that selected it), builds the routed Command's providers, and dispatches the action. An entry reports `TakenOver` when its middleware returned without continuing, `Cancelled` in its place on a cancelled run, and, when its middleware handled the failure of `next` and returned, `Dispatched` if the action ran and `TakenOver` otherwise. Under a held fault other than an unknown command, core runs one more validation pass, for `own_options` alone, over the plugins' options whose tokens parsed, none of whose occurrences faulted, and that no earlier pass reached, including a hook's option on a group. The held fault stays the one raised. The run's view selection is `plugins::middleware::ViewSelection`, which the failure path reads for its view and media type.

**Run media type.** `MiddlewareContext::media_type() -> Option<String>` follows the selected result view's declared media type, including when a middleware changes the selected name. On an unknown command or a Command with no result it reads the most recent `set_media_type(&str)` assignment, or `None`. Core treats the string as opaque. A takeover can read it to choose its encoding, and the failure path reads the failure's selection, which skips the piped view, to choose an encoder. The dispatch boundary rejects an assignment on a Command that declares a result as `view-selection`. A held fault takes precedence, followed by an invalid view assignment, then an invalid media type assignment. A takeover can return before the boundary. An assignment after the boundary has no effect.

**Transform selection.** `MiddlewareContext::set_transform(ResultTransform)` assigns the run's transform. `transform() -> Option<ResultTransform>` returns a clone of the assigned handle, or `None`. The last assignment before the dispatch boundary wins, and an assignment after the boundary has no effect. `MiddlewareContext::invoked_by` is `InvokedBy::Argv` or `InvokedBy::Name`, so a middleware can name inputs as the operator supplied them.

**Options on groups.** A group can declare local options. Routing reads them from the same table as global options. The spelling binds at the Command where routing ends. Under the held missing-subcommand fault, a group option that a plugin attached validates for that plugin's `own_options`. A group has no action or request.

<a name="formatter-options"></a>

**Formatter options.** The formatter adds the control option `--format` to every Command that declares a result. It adds `--fields` only when it supplies a missing `json` or `jsonl` view. A Command whose author declares both views can declare its own `fields` option. If that Command has no such option, supplying `--fields` gives the misplaced-option error, or the unknown-option error when there is no Command to name (exit 2). The formatter hides both control options on groups for routing. A group's `--format` accepts `json` and `jsonl`, with `ndjson` as an alias of `jsonl`, and sets the run's media type. Its `--fields` is parsed and validated for the formatter's own options. The group has no result to transform.

On a result Command the formatter records the views it appended in the `@loomcli/plugins/format/provided-views` Command extension. For a valid request, `--fields` sets a JSON transform when one of those views is selected. If the operator requests field selection on another view, the formatter raises an `InputError` with exit 2 before it calls `next.run()`. A help middleware installed after the formatter therefore has no chance to take over the refusal. The refusal names the available formatter views and options. With a held fault, the formatter leaves the fault to the boundary. A refusal for an invocation by name uses the two options' public names in place of their CLI spellings, `fields` and `format` unless the application renamed them.

`--fields` is repeatable and each occurrence takes a comma list of literal top-level keys. An empty key is invalid. The transform keeps the named keys in request order, using the first occurrence of a repeated name and omitting keys absent from an individual object. It checks keys against the whole object, the union of keys in an array of objects, or the first row of a rows result. An empty collection stays empty. The action has run by then, so an unknown key and a value that is not an object never fail the run. The run prints the keys it holds, prints a value that is not an object unchanged, and warns on stderr, as [Selecting fields](../../../docs/plugins/format.md#selecting-fields) states. A transform is synchronous, so it polls each `Out::warn` once, which takes the warning's place in stderr's order ahead of what the action writes next. It sends a write that is still pending on a channel, and the middleware finishes it while the rest of the chain runs.

**Hooks.** `AttachedCommand` exposes the facts (`name`, `path`, `other_plugin()`, the identity of another plugin that contributed the Command or `None`, `has_action`, `arguments`, `options`, `result`, and `extensions()`, the record `inspect()` would publish at that hook, which `read_extension(&*command, &DESCRIPTOR)` reads typed) and the dynamic calls `argument`, `option`, `exclusive`, `one_required`, `required_together`, `requires(option, needed)`, `attach_options(&OptionSet)`, `views(AttachedViews)`, and `extend`, each `&mut self -> Result<&mut Self, DeclarationError>`. A group call meets `option-group` at the call against the local options the Command declares at that point, the author's and every hook's so far, and its group joins the Command's groups, which `inspect()` publishes and validation judges. A call meets every declaration rule at the call; one that faults returns its `DeclarationError` and changes nothing, a faulting `attach_options` included, which adds none of its set, so `?` chains the calls, and a hook that handles the error continues without that declaration, the reference's catch-and-continue. The hook returns `Result<(), Error>`: a `DeclarationError` reports as itself, any other `Err` is `broken-attach-hook` naming the plugin and the Command, both build faults with exit 1 and the generic message in a distributed build. Calls are exempt from the author's authoring order. A hook edits the Command in place, so what a call added stays whether or not the hook later fails, and a descriptor a call admits joins the build's one registry at the call: a second descriptor under one identity is `two-package-copies` at the `extend` that carries it. Once every hook has run over a Command, core judges what the hooks declared, root first and depth first, before the Command's own table compiles: each hook-declared input against an earlier hook's input, a local option, a global or plugin option, then an argument (`option-declared-twice`, `argument-declared-twice`, `name-shared-across-kinds`), each spelling against every spelling the scope holds (`spelling-taken`), then one stdin target, the argument order, arguments beside children, and each variable once (`inspection::attach`). `on_graph_built` hooks receive the graph a run's action reads, at one address; the first fault ends `inspect()` and a run, and `check()` collects every hook's. `FailureHookContext { application, run, path, invoked_by, view, media_type, style, graph, command, log }`. A failure hook returns `impl IntoHints`: `()`, `Option<String>`, `String`, `Vec<String>`, `Hints`, or a `Result` of one; an `Err` ends the hooks for that failure and reports as `foreign-throw` after core writes the failure's default text. `EnvironmentContext { cwd, env, log }` with `warn()`. The hooks run in installation order after graph build and verbosity, before the declared values validate, with the cancellation checked before each hook and after its answer; a variable the environment defines, an empty one included, wins, the first hook that fills a missing one wins, and on an argv run each accepted addition passes to the handle's `publish_env` before the next hook runs; an invocation by name publishes nothing. Output and the log read the merged environment from each merge on, and the run's later steps read a host with it. A hook's failure class keeps its class; any other error is `foreign-throw`, which no translator is offered.

**Unknown long options.** [`on_unknown_option`](../guide/writing-a-plugin.md#handling-an-unknown-long-option) receives the canonical path, the exact spelling, the attachment flag and the candidate value as `Option<&OsStr>`. `Ok(None)` declines. The first claim or error ends the calls. A claim handles a flag or one string occurrence and may supply complete option words to parse in place. The ordinary table reads them once, with no hook recursion. [The hook contract](../../../docs/core/lifecycle-hooks.md#handling-an-unknown-long-option) defines the precedence and the settings a remap cannot change.

**Extensions.** A descriptor is a constant: `pub const EXPLAIN_COMMAND: Extension<CommandTarget, ExplainFacts> = Extension::new("@loom/explain/command");`, or `Extension::collecting(id)` for one that collects from every layer, whose type names `Collecting` as its third parameter (`pub const TAGS: Extension<CommandTarget, String, Collecting> = Extension::collecting("@acme/tagger/tags");`; the parameter defaults to `Single`), with `.check(fn)` for value rules. `new` and `collecting` bound `V: Serialize + DeserializeOwned`, the schema, so a value is plain data by type and a descriptor that cannot be read back does not compile. `DESCRIPTOR.value(v)` makes an `ExtensionValue<T>` and records the rules' verdict; the `extend()` that carries it reports a rejection, the author's as a call fault and a hook's as its returned error. `read_extension(&node, &DESCRIPTOR)` (with `V: DeserializeOwned + 'static`, whose `TypeId` identifies the descriptor) returns `Result<Option<V>, Error>`, or `Result<Vec<V>, Error>` author first for a collecting one; a value another descriptor under the same identity stored, or one `V` does not deserialize, is a `DeclarationError` on the ordinary failure path (exit 1, the generic message in a distributed build). Targets are `CommandTarget` (`CommandNode`, `Arc<CommandNode>`, `AttachedCommand`), `OptionTarget` (`OptionNode`, `Arc<OptionNode>`), and `ArgumentTarget` (`ArgumentNode`, `Arc<ArgumentNode>`). A descriptor is its identity, its target, whether it collects, and its value type: two descriptors that share an identity and differ in any of the rest are `two-package-copies` where both first reach one declaration or one Application, and a read through one of a value the other stored returns that fault.

**Providers.** `Provider::new(name, opener)` is ephemeral and `Provider::persistent(name, opener)` persistent: the lifetime is the type parameter `L` of `Provider<V, L = Ephemeral>`. `.uses(list)` on a persistent provider takes `PersistentProvider`s alone, so the reference's "a persistent provider may not use an ephemeral one" is a compile error. `.close(close)` takes `Fn(Arc<V>) -> Future<Result<(), Error>>`. The opener is `Fn(ProviderContext) -> Future<Result<V, Error>>`. A Command opts in with `.uses([&provider])`; the action reads `ctx.provided(&provider)`. `.plugin(identity)` states the plugin whose [own names](../../../docs/core/providers.md#a-plugins-provider) the opener reads. No type ties it to the globals the opener reads, so a provider without it reads public names. Reached from a Command of the plugin whose global option the application renamed or removed, directly or through another provider's `uses`, its read of the released name, typed or by name, is the `provider-plugin` fault, also when another option now holds that name. Every other read of a name no global option holds stays `input-read`: from an application's or another plugin's Command, or of a name no edit released. There a released name that another option holds reads that option, as any public name does. `AnyProvider` carries the erased provider whole (opener, close, uses, lifetime, plugin), so core builds from the opt-in list alone.

- **Identity.** A provider is identified by its name, `TypeId` of `V`, and `TypeId` of its opener. The way to share one is a factory function, `pub fn acme_pool() -> Provider<Pool, Persistent>`: every call returns an opener of one closure type, so `.uses([&acme_pool()])` and `ctx.provided(&acme_pool())` name one provider, built once however often it is reached. An opener reads its settings from the global options on its context and captures none, because captured data is not part of the identity. Two providers with one name and another value type or opener are `provider-name-taken` at the `uses` call.
- **Lifetimes and closing.** Core builds opted-in values at the dispatch boundary, ephemeral per run and persistent per outermost run. When the action settles it closes the action's open regions, then the run's ephemeral values, then, on the outermost run, the persistent ones, each lifetime in reverse build order, before the chain unwinds. Every value still closes when one close fails. On a run that had otherwise succeeded, the first `Err` fails the run through the ordinary failure path and resolves the `next.run()` that reached the boundary with it; a later one, or one on a run that already failed or was cancelled, is an `error` log event, `A provider's close failed.`, with `error` and `provider` fields.
- **Reading.** `ctx.provided(&p)` reads a provider the routed Command's `uses` lists, and `ProviderContext::provided(&p)` one the provider's own `uses` lists; any other is `input-read` (`The action read provider "pool", which its uses does not list.`). A value whose provider declares no `close` is dropped when the run lets go of it. A persistent value's build in flight is shared with every run that needs the value meanwhile, its failure included, as [A persistent build in flight](#a-persistent-build-in-flight) states.
- **The close log event.** Its `error` field is the error as `LogFields::error_field` writes it, the reference's copy rule for a thrown value: `name`, `message`, a foreign error's captured backtrace as `stack`, and `cause`.
- **Testing.** The reference substitutes an opener through module mocking, which Rust has no counterpart for. `RunOptions::substitute(&provider, opener)` builds that provider's value with a test's opener for every run inside the one it starts; `loomcli_testing::ActionValues::provide` supplies a value to an extracted handler, as `actionContext` does.
- **Context.** `ProviderContext { options, host, out, style, graph, log, signal, invoked_by }` with `globals::<G>()`, `provided(&p)`, `on_shutdown`.

**Run identity.** Core holds one `Arc<Host>` per run and hands that same `Arc` to the run's configuration source, providers, middleware, and action, so a source and a provider that share one lookup per run, as the configuration plugin's do, key it with `Arc::ptr_eq`.

**Observing live regions.** Core calls `on_live_regions` hooks in installation order. `LiveRegionsState::Drawn` comes before the bytes of the first live region frame, unfinished streamed row, or unfinished terminal print line. `LiveRegionsState::Closed` comes after the write that leaves none of them. Frames held by an input region or a terminal lend stay in the span. Manual draws and invocations by name open no span. A hook runs synchronously and returns `()` or `Result<(), E>`, where the reference's returns nothing and may throw: an `Err` takes the reference's throw path, so the hook stays installed, later hooks still run, and core reports the run's first `Err` once, as the reference reports its first throw.

Every call in a run borrows the same `Arc<LiveRegionsHookContext>`. The context's `out: Out` uses the run's rendering policy and the same destinations as middleware output. A hook can start a `StreamedMessage` synchronously through `out`, and the run waits for it. A note a hook starts must write only whole lines, each chunk ending with a line break, because an unfinished streamed row opens a span of its own, as in the reference: at `Closed` that span closes with another `Closed` call, and the run never settles. Whole output futures write when polled. On process exit or signal shutdown, core drains pending writes and restores the cursor before closing an open span and calling shutdown handlers. A run whose closing write fails closes its span before returning.

The hook returns `()` or `Result<(), E>`. Core keeps a failing hook installed and calls the later hooks. It reports the first returned error once as `foreign-throw`, after the other ordinary failure reports, including any `on_log` error. The run exits 1 or keeps the cancellation code. The forced close at shutdown, process exit, or after a failed closing write has no further report. A panic follows the Rust panic path.

**Composition.** Installation order is precedence for every contribution: options, middleware, hooks, views, translators, encoders. Each plugin call judges its own contribution and panics at the author's line; `Application::plugins` judges the installed list: an identity installed twice, a second theme or source claim, two descriptors under one identity, two encoders for one media type, two view types under one identity, then each plugin's options joining the global table after the application's (`option-declared-twice`, `spelling-taken`, one option per mark, `variable-bound-twice`, each sentence naming the plugin first), then each plugin's Commands attaching to the root ahead of the application's. A later `global_option` and `command` meet the plugins' options as they meet the application's. A plugin's option finding prints `Plugin::new("@acme/log").option(…)`. The faults are in [section 1](#where-each-authoring-rule-is-enforced).

**The theme slot.** `Plugin::theme(mapping)` builds the theme at the claim and panics with the style error for a chain that names a token. A run resolves the installed theme's palette on the settled background, before graph build, so a build fault's report reads it, and an adaptive entry turns background detection on.

### A persistent build in flight

The reference's `PersistentValues` keeps one promise per build. Every run that needs the value while the build is in flight receives that build's value or its failure, and only a run that arrives after a failure builds again. The port matches it: three overlapping calls that need a pool whose opener gives up after 30 seconds all fail at 30 seconds, and the opener runs once.

**The slots.** `plugins::provided::PersistentValues` holds one slot per persistent provider, keyed by `ProviderKey`, and the `built` list, under one `std::sync::Mutex` that no `await` holds. Each provider has its own slot, so two persistent values build at once when two runs need them, as two promises do, and one value still builds once.

| Slot | Holds when | A run that needs the value |
| --- | --- | --- |
| absent | No build has started, the last one did not return a value, or the close cleared the slots. | Starts the build: spawns its task and sets `Building`, both under the lock, so two arrivals start one build. |
| `Building` | A build is in flight. Holds the task's `tokio::sync::watch::Sender<Option<Ending>>` and its `JoinHandle`. | Subscribes to this build's channel, leaves the lock, and awaits the ending. A run holds the receiver of the build it subscribed to, never a later build's. |
| `Built(value)` | The build returned the value, which joined `built` at the same moment, so `built` is in completion order, as the reference's is. | Reads the value. |

`Ending` is `Value(ErasedValue)`, `Failed(Arc<Error>)`, `Panicked`, or `Aborted`, and it is `Clone`.

**Who drives the build.** The run that finds the slot absent spawns the build as its own tokio task, as `continue_chain` runs the rest of the chain, so the build runs whether or not any run still awaits it, as the reference's promise does. The task calls the opener with the outermost run's scope, with the values the starting run built, and with the opener that run resolved (its substitute, if a test set one). When the opener returns, the task updates the slot first, and only while the slot still holds this build: `Built`, with the value pushed to `built`, on success, or absent on a failure. It then sends `Value` or `Failed` once.

The task's own ending also travels on the channel. The run that starts the build makes the task's guard before the spawn and moves it into the task, so a task dropped before its first poll still runs the guard's `Drop`. The guard sends `Panicked` when it drops during an unwind (`std::thread::panicking()`), and `Aborted` when it drops otherwise before the task sent its outcome. On either ending it also clears the slot, while the slot still holds this build. Every run that was waiting receives the one settled ending. A build that did not return a value becomes eligible for retry when it settles, because its slot is absent from that moment, and a run that asks afterwards builds again.

**The shared failure stays raw.** Nothing translates in the build task. Each run receives an `Error` whose private representation is `Repr::Shared(Arc<Error>)`, a handle on the one error the opener returned.

- Every read (`failure`, `foreign`, `downcast_failure`, `backtrace`, `Debug`, `foreign_type_name`, `is_destination_write`) reads the shared error. A run's middleware therefore reads a foreign error raw through `foreign()` and `downcast_ref`, as the reference's middleware reads the throw, and `is_echo` sees the echo.
- Each run translates in its own `settle`, where the error escapes that run's chain, as each reference run does. Translators borrow the error and receive a handle on it for a cause (the Translators paragraph of [section 6](#6-failures)), so every run offers the one shared error, and every run a translator answers holds its own translated failure. A foreign error that no translator answers reports, in each run, as `InternalError` under `foreign-throw`: code `internal`, exit 1, and the generic message in a distributed build.
- A shared failure, one the opener returned as a failure class, is reported as the one value inside the `Arc`. `settle` holds each reported failure as a crate-private `Reported(Error)`, an `Error` known to be a failure whose `Deref<Target = dyn Failure>` reads `Error::failure()`. It does not hold a box moved out of the error. `to_failure` passes a failure through and wraps a foreign error's defect with `Error::from_failure`, and `Error::into_failure` goes. `RunEnd::Failed` already holds an `Error`. Within one report, the `on_failure` hook and a view for the failure's exact class therefore read one address.
- The destination-write mark lives on the original foreign error (`Foreign::written`) inside the `Arc`, and `is_destination_write` reads through `Repr::Shared`. `settle` reads the mark in its foreign branch, before `translated`. Because a shared error reaches `settle` raw, the mark reaches that read unchanged, and a translator's answer to the destination's write error reports in place of the destination fault.

**What each run writes.** Each run settles the failure as its own run's failure. Its report goes to its own destination, which a nested `invoke` captures, with its own exit code. Its failure log event carries its own run id, its own path, and the unhinted form, and goes to the log hooks the outermost run holds, as every nested run's event does. A line that is eligible to show appears on the outermost run's screen. The opener's own log lines, such as a debug line `-v` shows, are written once, by the one build, through the outermost run's log.

**Error's public surface.** Sharing is private: `Repr::Shared` and `Reported` are crate-private, and `Error` has no `Clone` and no trait impl or bound for it. The `Failure` trait has no part in it. The one public part is `translate`'s bound, in [section 6](#6-failures).

**Closing.** The outermost run's close does what the reference's does with `allSettled`. Under the lock, it takes the channel of every build in flight when it starts. It awaits each of those builds' endings, and any of the four endings settles a build. A channel that closes without one also counts as settled. The close then clears the slots, takes `built`, and closes it in reverse completion order. A persistent value uses only persistent values, and a run obtains them one at a time, dependencies first, so each dependency finishes before its user's build starts. Reverse completion order therefore closes every value before the values it uses. A run that asks after the close started finds a slot as the lock leaves it and builds as it would at any other time. That can happen only to a nested run its parent did not await, and the reference does the same. A value such a build adds to `built` after the close took the list is not closed, as in the reference.

**Dropping the outermost run.** The build tasks belong to the outermost run's `RunValues`, and the abort rule applies when that value itself is dropped before its close finished, including during the close's wait for a build in flight. Its `Drop` then aborts every `Building` task's `JoinHandle`. Whether that happens depends on where `dispatch` runs:

- With no middleware that continued the chain, `dispatch` and its `RunValues` run inside the run's own future. Dropping `Application::invoke` or `run`, as an embedder's timeout does, drops them, so the builds are aborted. The opener runs on its build's task, which the abort ends, so no opener outlives the run's future.
- With a middleware that called `next`, `dispatch` and its `RunValues` live on the task that `continue_chain` spawned (`invocation/chain.rs`, `continue_chain`). Dropping `Application::invoke` drops neither, so the run finishes and closes its values.

A task's work after its opener returns has no `await`, so an abort lands either before the opener settles or not at all. A run waiting on an aborted build receives `Aborted`, and its run is cancelled as its caller's own signal would cancel it: `RunValues::build` aborts the run's signal with the caller's source and returns `BuildOutcome::Cancelled(None)`, so the run closes what it built, never dispatches, reports nothing, and resolves cancelled with exit code 130, never as a run that completed without its action. Values already built when the outermost `RunValues` is dropped are dropped without their `close`.

**Cancellation and panics.**

- A waiting run's own cancellation does not end its wait. As the reference's `await` does, it awaits the ending, and then `RunValues::build` reads its signal. A cancelled run returns `BuildOutcome::Cancelled`. When the build failed, that outcome carries the error, which the run reports under its signal's code unless the error is the echo.
- When a waiting run's future is dropped, including the run that started the build, only its receiver goes. The task runs on, and the other runs receive its ending.
- A persistent opener reads the outermost run's signal, so only the outermost run's cancellation reaches the opener, as in the reference.
- A panicking opener: the guard sends `Panicked` and clears the slot. Each waiter that receives `Panicked` panics with a message that names the provider; the panic hook already reported the opener's own panic. Each waiter holds its own build's receiver, so a retry that installs a new build in the slot meanwhile cannot reach it. Because the guard is made before the spawn and moved into the task, even a task dropped before its first poll sends `Aborted` and clears the slot. No run waits forever, and a later run builds again.

The [provider tests](../../crates/loomcli-core/tests/suite/providers.rs) exercise these cases under Tokio’s paused clock. They distinguish dropping a waiter, cancelling a nested run and dropping the outermost run that owns the build.

### Held unknown commands

`MiddlewareContext::unknown_command` is `Option<Arc<UnknownCommand>>`. Core exports
`UnknownCommand` at the crate root as a `#[non_exhaustive]` struct with `word: OsString` and
`rest: Vec<OsString>`. `word` is the spelling routing could not match. On an argv run, `rest`
holds every word after it in order, including option words and a bare `--`. For an invocation
by name, `rest` is the tail of the supplied path. Named arguments, options, and passthrough
values are outside that path. Each middleware shares the same routing snapshot through `Arc`.
The field is `None` for a run that holds no unknown command.

Routing keeps the last Command it reached and holds the `UnknownCommandError` with its
display token, candidates, path, and exit code 2. The diagnostic escapes non-Unicode bytes with `inputs::display_word`, while middleware receives the original words. An argv word fills an available argument
or routes to an exact child name or alias according to the ordinary parser rules. When routing
holds an unknown command, it skips the input-source stage, interaction and the ordinary
validation pass. On argv, core keeps the options supplied before that word and reads declared
options after it against the last Command reached, up to the first bare `--`. It never
calls the unknown-option hook on those words. A named invocation stops before lowering.
Declared defaults and implied values still validate before routing. Verbosity settles at 0
on both entry points. `locate` returns `WordPosition::None` if an earlier word is an unknown
command.

Only `Activation::Always` middleware run on this path, in installation order. `command`
is the last Command reached and `graph` is the built graph. `options` and `request` are
`None`. `own_options` has no validated options and `spellings` has no entries, even when
routing read a valid global option before the word. `view()` reads `None` on entry and the
failure report has no selected result view. `media_type()` and `transform()` start at `None`.
A middleware can assign a media type for the failure report. The dispatch boundary raises
the held error before checking view assignments or starting providers. Keeping the word on
the middleware context preserves `Request` as the snapshot of an invocation that passed
validation.

`MiddlewareContext::routing_option::<T>(name)` reads an explicitly supplied global option
or a local option the reading plugin attached to the last Command reached. It uses the
declared name and the same types as `option`. A name the plugin itself declared or attached
anywhere in the graph means its own option alone. Any other name is a global option's public
name. The first read validates just that option
with interaction off. All readers in this invocation share the result, including rejection.
A missing, inaccessible, faulted or rejected option reads as absent, as does every read
outside an unknown command on argv. Read one value as `Option<T>` and repeated values
as `Vec<T>`. No read activates middleware or changes the original words, the held failure
or the outcome of a takeover. See [Options on an unknown command](../../../docs/core/middleware.md#options-on-an-unknown-command).

### Takeover exit codes

`MiddlewareContext::exit_code(&self) -> Option<ExitCode>` reads the latest code assigned
through `set_exit_code(&self, code: ExitCode)`. The value starts at `None` and is shared by
every middleware in the run. The last assignment before the chain settles wins, including
one made after `next.run().await` returns.

A middleware can take over by returning without running `Next`, or by handling an error
from `Next` before the action dispatches. A completed takeover uses the assigned code or
defaults to `ExitCode::SUCCESS`. A dispatched action determines its own outcome. An unhandled
failure, an output failure, and cancellation keep their ordinary precedence. Completion,
failure, and cancellation are tracked independently of the numeric code so a takeover can
return the child's status without a failure report. `InvocationOutcome::Completed` exposes
`exit_code: ExitCode`, which holds the actual completion code, including `ExitCode::SUCCESS`
for ordinary completion.

### External commands

The `external-commands` Cargo feature exports
`loomcli_plugins::external_commands::external_commands() -> Plugin<NoOptions>`. An author
installs it with `Application::plugins([external_commands()])`. The factory takes no settings
and registers one `Activation::Always` middleware under `@loomcli/plugins/external-commands`.
Opt-in installation keeps the application's choice to allow programs from `PATH` in the
same plugin list as its other middleware. External commands are absent from the graph and
its projections.

The middleware looks for a program when `invoked_by` is `InvokedBy::Argv` and the held
unknown command is the first word of argv. It checks the tail length as well as the spelling
so a nested unknown word that repeats the first word stays unknown. The word must satisfy
core's `is_portable_name`. Declared Commands, including hidden ones and aliases, route first.
When the conditions fail, the middleware continues with `next.run()`.

The plugin reads `PATH` from the prepared `host.env`. It walks absolute entries in order
and skips empty and relative entries so the working directory supplies a program only when
explicitly named by an absolute entry. For a `win32` host, `PATH` is the first case-insensitive
match in sorted key order, entries are separated by `;`, and each entry is checked for
`<graph.name>-<word>.com` before `<graph.name>-<word>.exe`. A regular file qualifies. Other
hosts read the exact `PATH` key with `:` as the separator and look for a regular file named
`<graph.name>-<word>` that `rustix::fs::access` allows the process to execute on Unix. The
filesystem checks follow symlinks. The path join resolves dot segments before lookup.
The search continues the chain when no file qualifies.
Resolving the file before spawning distinguishes an absent program from a program whose
interpreter is missing.

When a program qualifies, the middleware lends the terminal with `Out::lend_terminal` and
calls `Host::spawn` with the absolute path, `rest` as separate arguments, and the run's
cancellation signal. The child inherits all three streams, the prepared environment, and the
run's working directory. On Linux, if the program fails to start with `ENOEXEC`, the plugin
tries `/bin/sh` once with the same spawn options. The program path is the shell's first
argument and becomes the script's `$0`. The words in `rest` follow as separate arguments.
If the shell also fails to start, the plugin reports the original `ENOEXEC` failure.

The child's `ChildExit::Exited` code becomes the takeover code. The host
reports 128 plus the signal number for a child that died by signal. The plugin converts a
code outside the `u8` range to 1, since truncating it could report success. Other child
outcomes, such as `Abandoned`, end with code 1. A start failure raises `FatalError` with the
reference sentence for its system error code.

On Unix, the plugin reads the code with `rustix::io::Errno::from_io_error`. `EACCES`,
`ENOENT`, and `ENOEXEC` select dedicated sentences. The general sentence gives the names
`E2BIG`, `EAGAIN`, `EBADF`, `EBUSY`, `EFAULT`, `EINTR`, `EINVAL`, `EIO`, `EISDIR`, `ELOOP`,
`EMFILE`, `ENAMETOOLONG`, `ENFILE`, `ENODEV`, `ENOMEM`, `ENOSPC`, `ENOSYS`, `ENOTDIR`,
`ENOTSUP`, `EOVERFLOW`, `EPERM`, `EPIPE`, `EROFS`, and `ETXTBSY`. On Unix, a raw number
outside the table reads as `Unknown system error -<number>`, the reference's fallback.
On Windows the plugin translates Win32 spawn errors to libuv names. `EACCES` and
`ENOENT` select the dedicated sentences. The general sentence gives `E2BIG`, `EBADF`,
`EBUSY`, `ECANCELED`, `ECHARSET`, `EFTYPE`, `EINVAL`, `EIO`, `EISDIR`, `ELOOP`,
`EMFILE`, `ENAMETOOLONG`, `ENOMEM`, `ENOSPC`, `ENOTSUP`, `EPERM`, `EROFS`,
`ETIMEDOUT`, `EXDEV`, or `UNKNOWN` for other raw codes. An error with no
`raw_os_error()` takes the sentence that omits the code. The failure sentence passes the
application name, path, and code through `escape_control_characters` and then `escape`.

The plugin logs `No {program} in {folder}.` at `trace` for each absolute entry passed over.
The `program` field holds the bare `<app>-<word>` name on every platform and `folder` holds
the PATH entry. It logs `Running {program}.` at `debug` with the selected absolute path as
`program`. Both fields pass through `escape_control_characters`. These events reach eligible
log destinations while the run's terminal verbosity stays at 0.

## 9. The run lifecycle

The [invocation reference](../../../docs/core/invocation.md) specifies operator behavior. Rust’s [run implementation](../../crates/loomcli-core/src/invocation/run.rs) shares one execution path between argv and named invocations.

1. **Signals.** Calling `Application::run` enters the signal source’s lane before the future is first polled. A signal immediately after the call can therefore reach it. The caller’s cancellation token is the parent of the run’s token. The first cause fixes the reason.
2. **Host capture.** The first poll reads the supplied process handle or the real one. A failed working directory or ceiling read becomes `WorkingDirectoryError`. The time zone is read on demand. Rust checks baked release facts at compile time.
3. **Rendering.** Settle color and plain output before printing. On argv, the background choice may come from the operator, rendering policy or terminal. A background mark or an adaptive theme can enable [background detection](../../../docs/core/background.md). A terminal query restores raw mode and puts unrelated input back.
4. **Output.** Create the run’s output over both destinations. A host capture failure uses the default text. Application overrides are available for graph build failures. Plugin overrides join only after the graph builds.
5. **Graph build or reuse.** Core uses the graph kept for the run's build. If the Application has yet to keep one, core builds tables, runs every `on_command_attach` (root first, depth first), applies the hook-collision rules, and runs every `on_graph_built`. A build fault renders by build, under the settled color, and exits 1.
6. **Verbosity.** Use the parser’s word reader against the built graph on argv, or read the supplied options on a named call.
7. **Environment preparation.** Each `on_environment` hook, in installation order, for an outer run alone; additions merge into `host.env` and, on an argv run, pass to `publish_env`.
8. **Defaults.** An outer run validates every declared default and implied value against the prepared environment. An `on_environment` failure therefore outranks an invalid default. A nested call reuses the values unless it changes the effective time zone.
9. **Routing.** Before `--`, a word that is a value for an option being read fills that option. An exact child name or alias descends to that child. A plain word matching no child becomes the first positional word when the Command declares arguments. For a Command with children and no arguments, an unmatched plain word holds the unknown-command failure and sends the run to the chain at step 15. The first positional word and the first bare `--` each end routing.
10. **Parsing.** Core reads the routed Command's words against its one table and holds structural faults for the dispatch boundary.
11. **Input sources.** Environment, then the configuration source's resolver, then defaults; option groups withdraw lower tiers.
12. **Interaction settles** from the terminal facts, `CI`, and the marked option's value.
13. **Validation.** Globals then locals, in authoring order. Plugins' own options validate under held faults that reach this step for `own_options`. When a Command needs a terminal and the run has none, core holds `TerminalUnavailableError` for the dispatch boundary so middleware takeovers still answer. It outranks collected input problems. Structural faults, configuration-source failures, and validator defects outrank it.
14. **Activation** of each plugin's middleware from which tier supplied its options.
15. **The chain.** Each activated middleware, in installation order.
16. **The dispatch boundary.** Core fixes the run's view, media type, and result transform. It raises any held fault, then checks the view and media type assignments (`view-selection`), builds the opted-in providers, extracts `I`, and calls the action.
17. **The action settles.** Core closes every live region the action left open (`completion`, or `failure` when it failed), then the run's ephemeral provided values, then, on the outermost run, the persistent ones, each lifetime in reverse build order. A close's `Err` follows the rule in [section 8](#8-the-plugin-contract).
18. **Unwind.** `next.run().await` resolves in each middleware, so its code after the call runs in reverse order, after every value of the run has closed. Then core closes every region still open (one a middleware or a source opened), removes the run's `on_shutdown` handlers while no shutdown is under way, and finishes pending core output.
19. **The failure path.** Every open region closes with `failure`, and the report waits for every lend of the terminal. A foreign error, unless it is the cancellation echo, is offered to the translators, the application's and then each plugin's; after graph build, the failure logs its event to `on_log` with empty hints, and each `on_failure` hook then adds hints to the report's form. A hook's `Err` ends the hooks; then the encoder of the media type the run's selection declares writes the form, else a development build writes an author fault's Developer Diagnostic with the hints, else the view registry resolves the failure: at each contributor, the application's overrides and then each plugin's, an override of the failure's class and then of each class it extends, most derived first, else core's default text with the hints under it. Until graph build succeeds the registry holds the application's overrides alone, so a build fault never reaches a plugin's. The failure path reads the routed Command's selected result view and its media type, or the assigned media type alone on a Command with no result. A broken view, encoder, or hook leaves core's default text for the failure, without hints, and the broken contract's report (its Developer Diagnostic after a blank line, or the generic message at most once per run) to the plain fallback path, and forces 1. A hook's first `Err` follows the report of the failure that reached it. Core waits for open streamed messages before the run settles and reports their unhandled failures after the main failure's report, if any. Every region still open closes before the run returns.
20. **Exit code.** After declared values have passed validation, a cancellation decides the code even if a later failure occurs. A failure before that point retains its own code. A completed takeover uses the assigned code or 0. An argv run writes the code to the process handle before leaving its signal lane. Shutdown re-raises the ending signal on that source. Core never calls `std::process::exit`.

**Entry points and process ownership**

- `Application::main` builds a current-thread Tokio runtime. Calling it inside a runtime raises the `entry-point` diagnostic. Use `main_async` there. Both call the real process’s exit listeners on normal return, which awaiting `run` alone does not do.
- `Application::invoke` lowers named values in place of argv parsing. It reads host facts, captures plain output and messages, and runs with empty stdin and no terminal. It claims no process signal, writes no process exit code and skips failure encoding. An unsuccessful call can return the failure and its structured form directly.
- An action’s `ctx.invoke` shares the [graph and prepared declarations](#7-the-command-graph), host facts, log destination and persistent providers of the enclosing run. Cancellation of the parent or the call’s own signal reaches the nested run, including while it reports a failure.
- `inspect` reads the graph for the baked build. `check` builds afresh, returning the first build fault or collecting all `on_graph_built` rejections after a successful build.

## 10. The host

`ProcessHandle` is a dyn-compatible trait: everything a run reads from or writes to the process, injectable for tests.

| Method | Reference member |
| --- | --- |
| `argv() -> Vec<OsString>` | `argv`, the native words after the program, captured once in `Host::argv` |
| `program()`, `env()` | `program`, `env` |
| `native_env() -> NativeEnv` | None: the exact value of each variable whose value is outside UTF-8, which `env()` holds with replacement characters. The default trait method returns none. A handle that wraps another and passes on its `env()` passes this on too. |
| `native_program() -> Vec<OsString>` | None: the exact words of `program()`. The default trait method answers the text of `program()`. A handle that wraps another and passes on its `program()` passes this on too. |
| `cwd() -> io::Result<PathBuf>` | `cwd()` |
| `ceiling() -> io::Result<Option<PathBuf>>` | `ceiling` |
| `home()`, `tmpdir()`, `platform()`, `arch()`, `libc()`, `uid()`, `time_zone()` | same |
| `now() -> SystemTime` | `Date.now()`, which the reference reads from the runtime and its tests stand with fake timers. The default trait method reads the system clock; `MockFields::now(time)` stands a mock's, at the Unix epoch unless set. |
| `wait(duration) -> BoxFuture<'static, ()>` | [`wait(milliseconds, options?)`](../../../docs/core/host.md#waits). The default trait method sleeps on Tokio's timer, and dropping the future cancels it; `Host::wait` races it against an optional `RunSignal`. `MockFields::waits(Waits)` decides how a mock ends it, at once after one yield unless `Waits::Real`, and `MockProcess::waited()` records each one. |
| `runtime() -> Option<String>` | `runtime`, the build's Cargo target triple in Rust. The default trait method returns `None`. |
| `release_for(application, &DirectoryFacts) -> ReleaseFacts` | the capture's `handleRelease`: `release()` with the installation the record holds or core derives (section 11), which only the real handle given no `release` reads |
| `release() -> ReleaseFacts` | `release` |
| `read_source(path, cwd)` | `readSource` |
| `stdin() -> Arc<dyn InputStream>`, `stdout()`, `stderr() -> Arc<dyn OutputStream>` | `stdin`, `stdout`, `stderr`; `InputStream::set_raw_mode(on)` and `is_raw()` are `setRawMode` and `isRaw`; `InputStream::in_background_job()` is the background query's foreground check, which only the real terminal stdin answers `true`; `InputStream::unshift(bytes)` is `unshift`, which the query uses to push keys typed during its wait back onto stdin, and which a stream with no raw mode may leave as the default that drops them |
| `terminal() -> Arc<dyn ProcessTerminal>` | `terminal` (widths read live) |
| `signals() -> Arc<dyn SignalSource>` | `signals` |
| `spawn(SpawnRequest) -> Child` | `spawn`; the handle wraps its own `ChildProcess` in `Child::new` |
| `set_exit_code(ExitCode)` | `exitCode`, the one member core writes; the real handle's writes nothing, and `main` returns the `ExitCode` `run` resolves |
| `publish_env(name, value)` | `publishEnv` |

`process_handle(ProcessFields::new().argv(…).stdout(…))` is the real process with fields replaced, and the one place core reads `std::env`, the real streams, real signals, and termios. `ProcessFields` replaces every member the reference's `ProcessFields` does: argv, program, env, cwd (`cwd(path)`, or `cwd_with(read)` for the reference's `cwd` function), ceiling, home, tmpdir, platform, arch, libc, uid, time zone, `read_source`, the three streams, the terminal facts, and release. Each fact not given reads the process when asked: `program` is the running executable, `libc` is the C library the binary was compiled against, the time zone is the IANA zone `TZ` names in the time zone database (an empty or unknown `TZ` reads `UTC`) else the system's, and the user database home is the one the system's user database lists for the process's user, read through `nix::unistd::User::from_uid`, when it is absolute. A handle implementor builds the facts it reports with `InputTerminal::new`, `OutputTerminal::new`, and `ChildOutput::new`, reads a request through `SpawnRequest`'s fields and `SpawnOptions`' accessors (`stdout_stream`, `stderr_stream`, `cancellation`, `stdin_input`, `inherits_stdin`, `pipes_stdin`, `leads_process_group`), and answers `spawn` with a type of its own that implements `ChildProcess { exited(), kill(signal), abandon() }`, or `Child::unstarted(error)`. `ChildProcess`'s piped-stdin methods, `has_stdin()`, `write_stdin(chunk)`, and `end_stdin()`, default to no stdin, so a hand-built child compiles unchanged; a handle that serves `pipe_stdin()` answers `true` from `has_stdin()`, and `Child::stdin()` then answers `Some`. `SpawnRequest::attached` and `SpawnRequest::detached` build a request, as a test that calls a handle's `spawn` directly does.

**Runtime.** `Host::runtime` holds the optional target triple copied from the process handle at capture. The real handle reads the target triple `loomcli-core`'s build script bakes from Cargo's `TARGET`. `ProcessFields::runtime(Option<String>)` replaces that fact. `MockFields::runtime(Option<String>)` replaces the mock's default of `x86_64-unknown-linux-gnu`. Both builders accept `None` to report an absent fact.

**Raw mode.** Every raw-mode switch, in core's background query, in a question of `loomcli-prompts`, and in the resume after Ctrl-Z, goes through `InputStream::set_raw_mode` on the run's stdin or the signal source's terminal. A stream with no raw mode answers `Unsupported`, which skips the background query and fails a question. The real handle switches termios through `rustix` to libuv's raw mode, the one Node's terminal stream sets (output translation kept), and restores the settings it found; the mock keyboard hands over its next `keys` entry at the first read after each switch. The real stdin is read by one thread that reads descriptor 0 only when a read asks, so a child that inherits stdin sees every key no reader asked for.

**Ceiling.** `ProcessHandle::ceiling()` defaults to `Ok(None)`, including on the real handle without
a `ProcessFields::ceiling(path)` override. After reading the working directory successfully, core
reads the ceiling once and copies it into `Host::ceiling: Option<PathBuf>`. Either read can fail
the capture with `WorkingDirectoryError`. An action's invocation by name inherits the captured
ceiling. `MockFields::ceiling(path)` supplies a ceiling explicitly. Otherwise the mock uses its
working directory, calling the `cwd_with` function again if present, and names `.` when that
working directory is relative.

The configuration plugin compares directories lexically. It resolves a relative ceiling against the
captured working directory, following the [lookup rules](../../../docs/plugins/config.md#lookup).
When the start is at or inside home, the walk excludes the home directory even if it is also the
ceiling. A project walk starting at or inside the ceiling can otherwise look in the ceiling itself.
The walk stops at the ceiling, the filesystem root, or after looking in a directory with a root
marker, whichever comes first. A start above the ceiling skips the project walk. A start elsewhere
outside the ceiling is the only directory the walk checks, subject to the home rule. The user
scope and files named explicitly by `--config` or the configuration variable follow their own
lookup rules.

`loomcli-testing::mock_process(MockFields)` is the mock: the reference's fixed facts (cwd `/loom-test`, home `/loom-test/home`, tmpdir `/loom-test/tmp`, uid 1000, and the rest of its table), recording streams with an ordered `transcript()`, `stdout_text()`, `stderr_text()`, `end_output()` for a stream's end, `exit_code()`, `ended_by()` for the ending signal raised while nothing listened, `listeners(SignalEvent)` for how many listeners its signal source holds (the reference's tests count them with a spy), `is_raw()`, `resize(columns, rows)`, and `calls()`. `MockFields::terminal(MockTerminal::new(columns, rows).streams([StreamName::Stderr]).background(…).keys([…]))` puts streams on a terminal and stdin on its keyboard, whose `KeyEntry` is one read or `KeyEntry::reads([…])`; `MockFields::script(command, |call| async { Ok(ProgramAnswer::new()…) })` is a `programs` entry, run behind the mock's own `ChildProcess`, and `program([…])` sets the program words. A `ProgramCall` carries `process_group`, `stdin`, a `ProgramStdin` that implements `tokio::io::AsyncRead` and carries each chunk written to a piped stdin, or the bytes of the input, or under an inherited stdin the bytes of the mock's own stdin, then the end, and `stdout` and `stderr`, `ProgramOutput` writers that implement `tokio::io::AsyncWrite` and deliver each write where the spawn sent the stream until the child settles, a captured stream's ahead of the answer's own output; its clones share one stdin and one pair of writers. A `CancellationToken` carries no reason, so `ProgramCall::ended_by()` answers the `KillSignal` that ended the child, set before `signal` is cancelled. `ProgramAnswer::signal(KillSignal)` names the signal that ended the child in place of `code()`, each replacing the other; an answer that names `SIGTSTP` or `SIGCONT` panics `exited` with a sentence that names it. The file system stays outside the handle, as the reference leaves it, so the mock serves no files: a test writes them under a temporary directory and points `cwd` there.

`Host` is what a run captured: `argv`, `program`, `cwd`, `ceiling`, `env`, `home`, `tmpdir`, `platform`, `arch`, `libc`, `uid`, `release`, `terminal: HostTerminal` (`background`, live `stdout()`/`stderr()` facts), with `program_os()`, `env_os(name)`, `now()`, `wait(duration, signal)`, `time_zone()`, `spawn(command, args, SpawnOptions)`, `spawn_detached(…)`, `raise(InterruptSignal)`, `read_source`, and the run's streams `stdin()`, `stdout()`, `stderr()`. Under `invoke` the output streams are the capture sinks. A protocol server, such as the MCP plugin's `mcp` action, writes its messages to `host.stdout()`, past the lane views; a write the closed pipe refuses follows the closed-pipe rule below. `ChildStream::Inherit` is the run's own `host.stdout()` or `host.stderr()`. `SpawnOptions` sets `cwd`, `env`, `stdout`/`stderr` (`ChildStream::{Capture, Ignore, Inherit, Stream}`), `signal`, one of `input`, `pipe_stdin`, or `inherit_stdin`, the last call winning, and `process_group`, which `inherit_stdin` replaces and which replaces it, so no options carry both; under `process_group` the real handle starts the child through the same `host::sys::lead_new_session` a detached child uses and signals its group through `rustix::process::kill_process_group`, until the runtime reports the child's own exit; `.detached()`, or `DetachedSpawnOptions::new()`, gives `DetachedSpawnOptions`, which takes only `cwd` and `env`; on the real handle a detached child leads a session and process group of its own, with no controlling terminal, as the reference's `setsid` gives it. `DirectoryFacts::from(&host)` is the run's `env`, `home`, and `platform` for `application_directory`. `Child::exited().await` returns a `ChildExit` of kind `Exited { code, signal, stdout, stderr }`, whose `signal` names the signal that ended the child, such as `Some("SIGTERM")` beside code 143, `Unstarted`, or `Abandoned`. `Child::kill(KillSignal)` forwards a signal to the child, or to its whole group under `process_group`. `Child::stdin() -> Option<&ChildStdin>` is `Some` exactly when an attached spawn named `pipe_stdin()`, a child that never started included; `ChildStdin::write(chunk).await` and `ChildStdin::end().await` return `()` and never fail. `raise_interrupt_keys(&host, cancel, text)` serves raw-mode readers.

**Native environment values.** `Env` maps names to text. `NativeEnv`, a `BTreeMap<String, OsString>`, holds beside it only the values text cannot hold, and core reads both in one capture. `Host::env_os(name) -> Option<&OsStr>` answers the exact value of any variable: its own bytes when they are outside UTF-8, and otherwise the text in `env`. Read a path through it. `DirectoryFacts::env_os(name)` answers the same way: `DirectoryFacts::from` carries the values from a `Host` or a `LogDestination`, and `with_native_env(NativeEnv)` adds them to facts `new` built. `MockFields::env_os(name, value)` sets both, as the real process does. A request to `spawn` holds text, so the real handle gives a child a variable's exact bytes when the request's text still equals that value's text, meaning the caller passed it on unchanged. A changed value arrives as the caller wrote it, and a handle given `env` holds no exact values. `EnvironmentContext::env_os(name)` answers an environment hook the same way.

**The program's exact words.** `Host::program_os() -> &[OsString]` holds the words of `program` with a path's own bytes. A word whose `to_str()` is `None` has no text that names the program, so a plugin that writes the command refuses it; a literal U+FFFD is text. `MockFields::program_os(words)` sets both, as the real process does. A handle given `program` holds its text.

**Waits.** `ProcessHandle::wait(&self, duration: Duration) -> BoxFuture<'static, ()>` defaults to a sleep on Tokio's timer, and dropping the future cancels it; the mock handle records each call and ends it at once or after the full sleep, by `MockFields::waits(Waits)`, and `MockProcess::waited()` reads the durations back in call order. `Host::wait(&self, duration, signal: Option<&RunSignal>) -> Result<(), Error>` calls the handle's `wait` first, so a mock records the wait even when the signal is already cancelled, then races it against the signal. A signal cancelled first, or already, returns the cancellation echo that `RunSignal::throw_if_cancelled` returns; `None` waits the full length. The service plugin's start window and launchd's unload poll wait through it, and its five-second read limit stays on Tokio's timer.

**Clock.** `Host::now(&self) -> SystemTime` reads the run's process handle at each call, so a test stands the clock where its fixtures were recorded. Self-update's attestation reads it, for the TUF walk of Sigstore's trust root and the minutes until GitHub's rate limit on the attestations list resets. The update notices read it too, to date a check and tell when the next is due. `sigstore-verify` reads the system clock for its own checks (see the Attestation verifier row of the deviations register).

**Time zone.** `Host::time_zone(&self) -> &str` returns the effective zone. The host reads a
handle's zone once, on first use, and nested calls that inherit the zone share that read.
`loomcli_core::resolve_time_zone(name: &str) -> Option<String>` is the check shared by
`invoke` and MCP. It accepts `UTC` and IANA names and aliases known to the runtime's time zone
database. It looks up each name without regard to ASCII case, first in Jiff's system
database, then in its bundled database. It returns the matching database's spelling. `Etc/UTC`
and `US/Eastern` keep those spellings. The reference's alias test uses the runtime's spelling
because Node resolves `US/Eastern` to `America/New_York` and Bun keeps `US/Eastern`.
See the [reference invoke time-zone tests](../../../typescript/packages/core/tests/invoke-time-zone.test.ts).
The resolver returns `None` for empty names, unknown names, whitespace-padded names, and
numeric offsets, including offsets with a Unicode minus. It resolves the given name
independently of the process's current zone. The real handle uses the same lookup for `TZ`.
`date_time()` uses the lookup for the pinned zone or the effective zone it reads through
`ValidationContext.host.time_zone()`.

<a name="mcp-tool-call-time-zone"></a>

**MCP tool calls.** The server, over stdio and over HTTP alike, forwards the optional `params._meta` object in
`loomcli_mcp::ToolCall::metadata: Option<serde_json::Map<String, serde_json::Value>>`.
The plugin uses `io.github.dbtlr.loomcli/timeZone` when that key is present. It checks the
arguments object first, then unlisted argument names, then the metadata value. A non-string
value, including `null` or `false`, and a string the core resolver rejects both produce a
JSON-RPC `result` with one text item, `isError: true`, and no `structuredContent`. The message is
`Metadata key "io.github.dbtlr.loomcli/timeZone" requires an IANA time zone name this runtime knows. Use a name such as "Asia/Tokyo".`
The plugin keeps that sentence in its MCP message module. Without the key, the tool call
inherits the server's zone.

<a name="mcp-over-http"></a>

**MCP over HTTP.** `mcp --http <address>` serves the same tools over the protocol's streamable
HTTP transport at `/mcp`, as the reference's [Serving over HTTP](../../../docs/plugins/mcp.md#serving-over-http)
states. The Rust forms and where each rule is enforced:

- **Settings.** `mcp()` returns `loomcli_plugins::mcp::Mcp`, a builder that converts into a
  plugin wherever one is installed (`.plugins([mcp()])`), as `logging()` does. Its settings shape
  the HTTP server alone and none changes a stdio server:
  - `.authorize(hook)`, the reference's `authorize`. The hook is an async closure,
    `Fn(McpHttpRequest) -> impl Future<Output = T> + Send`, where `T: IntoAuthorization` is a
    `bool` or a `Result<bool, E: Into<Error>>`. `McpHttpRequest { headers }` is
    `#[non_exhaustive]` and holds a fresh copy of the request's headers, `RequestHeaders`, whose
    `get(name)` compares names without regard to case and joins repeats with `, `, as the
    platform's `Headers.get` does, and whose `iter()` lists each header line. `true` serves the
    request, `false` answers 401 with `WWW-Authenticate: Bearer`, and an `Err`, the Rust form of
    the reference's throw or rejection, answers 500 with `-32603`. The hook runs after the
    `Origin` check and before the body is read, for every request, a refused path and method
    included. A test calls a hook directly with `McpHttpRequest::new(headers)`, the headers
    collected from `(name, value)` pairs into `RequestHeaders`.
  - `.max_body_bytes(u64)`, the reference's `maxBodyBytes`, 4,194,304 by default.
  - `.session_idle(Duration)`, the reference's `sessionIdleMs`, 30 minutes by default. An
    interval no clock reaches ends a session at its deadline, with no 32-bit timer cap.
  The builder judges none of the values, as the reference's settings type bounds each key.
- **The option.** `mcp` declares the control option `--http`, a string validated by the address
  rule: a port, or `host:port` with an IPv6 host in brackets, from 0 through 65535. A refused
  form is core's usage error, exit 2, with the issue that names the accepted forms. A global
  option named `http` meets `@loomcli/core/option-declared-twice` at the `global_option` call,
  under the declaration-fault deviation, where the reference fails the graph build. The
  children of `mcp` do not declare it.
- **The bind and the URL line** (`mcp::serve_http`). A port alone binds 127.0.0.1, a name binds
  its first resolved address, and a bind failure is a `FatalError` whose sentence names the
  address and the cause by the system error's name. A non-loopback bind warns through
  `out.warn` before the URL line, which renders through the escaping exact-text view as stdout's
  one line. A signal cancelled during the bind or the warning writes nothing more. Accept errors
  are `error` events, and the listener keeps serving.
- **The transport** (`loomcli_mcp::HttpTransport`, from `McpServer::http(HttpOptions)`). The
  plugin hands it each accepted socket through `watch(socket)`; `closed()` resolves once the
  shutdown token is cancelled and every call has settled. `HttpOptions::new(shutdown)` takes
  `authorize` (answering `Authorization::{Allowed, Refused, Failed}`), `on_origin_refused`,
  `max_body_bytes`, and `session_idle`. Each socket is served by hyper's HTTP/1.1 connection,
  with the transport's rules hand-written in its service, in order: `Origin` (403), the hook
  (401 or 500), the path compared without its query (404), the method (405 with
  `Allow: POST, DELETE`), a POST's content type (415) and declared length (413), then the body
  counted as it arrives (413), all before any session work. Every answer sent before the body
  is consumed carries `Connection: close`; hyper then hands the socket back through
  `without_shutdown`, and the transport ends its own side and discards what the client still
  sends for up to 2 seconds before it closes. The 60-second header deadline is hyper's
  `header_read_timeout`, answered with a raw 408 once hyper returns the timeout and never once
  shutdown has begun; the 300-second request deadline wraps the service's read of the body and
  answers 408. A kept-alive response carries `keep-alive: timeout=5`, and a socket that sends no
  byte of its next request for 6 seconds after a response closes, writing nothing. hyper answers
  a request line and headers over 16,384 bytes or 2,000 headers with 431 before the service, and
  the service closes a `CONNECT` with no answer before the hook. On shutdown a socket with no
  response in flight, one whose headers are half sent included, closes at once with nothing
  written, and hyper closes any other once its response has ended. A per-request message
  checks its metadata headers (`-32020`) before the shared connection's checks. An
  initialize-era client gets a session, whose id is `Uuid::new_v4()` hyphenated lowercase; an
  unknown session id is answered 404 with no body for every request and notification alike, and
  no answer repeats a header or a session id a request carried. A call or a subscription answers
  on an event stream, a streaming body with a comment line every 15 seconds; every other
  request answers one `application/json` body.
- **The connection** (`loomcli_mcp`'s `connection` module) is the state stdio and HTTP share: the
  revision `initialize` negotiated, the requests and subscriptions in flight by id, the
  request-id rule, and the channel each request's messages go to. One stdio run is one
  connection, one session is one connection, and one per-request POST is a connection of one
  request. The run's signal silences a connection and still sends each open subscription its
  teardown, `notifications/cancelled` and then the closing result, over stdio and over HTTP.
- **The hook's failure report** (`mcp::serve_http`). Each `Err` is an `error` event that carries it
  under `error`. When the server stops, the action returns the first one as an `InternalError`
  under `@loomcli/plugins/mcp/broken-authorize-hook`, whose cause is that error, so the ordinary
  failure path reports it once: the generic message in a distributed build and the Developer
  Diagnostic in a development build, with the run keeping its signal's exit code.
- **Log lines.** Each request refused for its `Origin` is a `debug` event with an `origin` field,
  each `false` of the hook a `debug` event, each `Err` of the hook and each accept error an
  `error` event; their sentences live in the plugin's MCP message module.

**Abandoning a child.** `Child::abandon(&self)` tells the process handle that the caller has stopped
waiting. It gives every current and later `exited()` waiter the same settled answer without waiting
for the process or its streams. `ChildExit::Abandoned { stdout, stderr }` holds the output captured
so far, with empty output for non-captured streams. If the process has already reported its status
and its pipes are still open, the answer is `ChildExit::Exited` with that status and the output
captured so far. Once settled, the answer is final. Repeated calls preserve it, including on a
child that never started. A custom `ChildProcess` must implement `abandon(&self)` and settle every
current and later `exited()` waiter exactly once. The first answer wins.

Abandoning stops forwarding output and closes any stdin pipe Loom opened, leaving the source
stream open. The runtime drains and discards remaining piped output while it runs, including
output from descendants that still hold the pipes. Directly inherited descriptors stay with the
child. A mock discards a script's answer after abandonment, so its abandoned exit has empty
output. `kill` and the spawn's cancellation signal can still signal a live child after abandonment.
Abandonment itself sends no signal. Dropping a `Child` or an `exited()` future lets the child and
its stream tasks finish normally while the runtime is active.

**Signals and shutdown.** The first cause fixes `CancellationReason { source, cause }`: `Signal(EndingSignal)`, `Caller`, `Action`, `ClosedPipe`. An ending signal starts a shutdown bounded by the budget (500 ms unless set); `on_shutdown` handlers are synchronous and run at its end even when the budget runs out, and then core re-raises the signal so the process dies by it. The handlers and listeners live in one lane per signal source (`signals::lane`, the reference's `signal-lane.ts`), found by the source's address: `lane_of(source)`. The lane holds its source, so a run's listeners go and its re-raise reaches the source even when `ProcessHandle::signals` answered a new `Arc` the handle keeps no hold of; such a handle gives each run a lane of its own. A run enters its lane with a `LaneRun { cancel, flush, listens, timeout }` and holds a `Place`, through which its contexts' handlers register (`RunState::on_shutdown`, `on_suspend`, `on_resume`, each logging a panic naming its plugin) and which it leaves as it resolves, its status written first. The lane listens for the ending signals and the exit event while a run that listens is live or a handler that listens is registered, and for `SIGTSTP` and `SIGCONT` while a suspend or resume handler is; it never holds its lock while it calls out. A shutdown cancels every live run, fixes its budget as the longest timeout among them (none for `SIGQUIT`), and ends at the first of the last run leaving, a timer thread at the budget, or a second ending signal: each run's `flush` offers its queued writes to their streams and shows the cursor (`Output::flush_at_end`). The real stdout drain drops pending writes if a write is in flight. For a stdout pipe, it writes while the pipe accepts bytes without blocking and drops the rest. The pending handlers run newest first, the listeners go, and the signal is raised on the source. A run's abort runs its `RunSignal::on_abort` listeners synchronously, which close its regions with `Cancellation`, so a region's close handler draws the cancelled line as the shutdown begins. While a live region is open the run's output holds a suspend handler that writes the queued frames, the erase, and the cursor straight to the terminal (`Output::flush_composed`, through `support::poll_once`), and a resume handler that queues the redraw. `Registration` holds its remover; `remove()` unregisters, and dropping it keeps the handler. The real handle's signal source registers a signal's handler with `signal-hook` the first time a listener listens for it and keeps it registered, because `signal-hook` cannot give a signal back its default disposition; the handler wakes a thread of the signal's own, which calls the listeners outside the handler. A signal that arrives while nothing listens for it, from the terminal, another process, or the source's own `raise`, takes its default action there: `SIGINT`, `SIGTERM`, or `SIGHUP` kills the process through `signal_hook::low_level::emulate_default_handler`, and `SIGTSTP` stops it by `SIGTSTP` itself, through the audited module `host::sys`, which gives the signal its default disposition for the stop and restores the handler once the process continues, so a shell reports the job as suspended and a process in an orphaned process group keeps running. `tokio::signal`'s handlers, with no default fallback, would prevent both. A Rust process has no exit event, so core's `main` and `main_async` call the real source's `exit` listeners as the run returns; a program that awaits `run` itself calls none. `on_shutdown`, `on_suspend`, `on_resume` are also free functions for a library without a context. **Closed pipe:** a stdout write that fails with `BrokenPipe` cancels the run with `ClosedPipe`, writes no report, and exits 141. **Exit codes.** A completed run exits 0 or with the takeover's stated code. A failure exits with its class's code from 1 through 125. Ending signals resolve 129, 130, 131, or 143. A closed pipe resolves 141.

## 11. Release facts and build kinds

`ReleaseFacts { build: Build, release: Option<Release>, installation: Option<Installation> }`; `Build::{Source, Development, Distributed}`; `is_development()` is `Source` or `Development`.

- `loom build` in a Rust package runs `cargo build` with `LOOM_RELEASE` set to one line of JSON, the reference's shape for a compiled target: `{"build":"distributed","compiled":true}`, and with `--release` a release group of `version`, `repository`, and `asset` beside them, with `tagPrefix` when `loom.config.json` sets the key. `--build development` bakes `{"build":"development","compiled":true}`. Core accepts a Boolean `compiled` and otherwise ignores it, derives the channel from the version and ignores a baked one, as it ignores every member it does not know.
- `loomcli-core`'s `build.rs` declares `rerun-if-env-changed=LOOM_RELEASE`, validates the value with the reader in `shipping/baked.rs`, and bakes its known members as `LOOM_RELEASE_BUILD`, `LOOM_RELEASE_VERSION`, `LOOM_RELEASE_REPOSITORY`, `LOOM_RELEASE_TAG_PREFIX`, and `LOOM_RELEASE_ASSET` (hexadecimal UTF-8), which `ReleaseFacts::baked` reads, the prefix into the release's `tag_prefix`; malformed facts fail the build with the sentence that names the member at fault, such as `The release facts baked into LOOM_RELEASE hold build "staging".` An application needs no build script.
- A build without the variable, `cargo build` and `cargo run` included, is a `source` build.
- `ReleaseFacts::baked()` reads the baked value; the real handle reports it; a test supplies facts through `MockFields::release`.
- `installation` is set through `ProcessHandle::release_for` during host capture, only by the real handle given no `release`, and only when the running executable resolves through its symbolic links (`ReleaseFacts::with_installation`). For a release with an asset, core first reads the installation record at `application_directory(ApplicationDirectory::Installation, name, &DirectoryFacts)` and keeps it only when the recorded path and the running executable resolve to one path. For every build, a source build included, it otherwise derives the installation from the executable's resolved path (`shipping/installation.rs`): `brew` when, outside Windows, the path lies under a `Cellar` directory with a formula and a version directory between them; else `cargo` when the executable sits in the `bin` directory of an absolute `CARGO_INSTALL_ROOT`, of an absolute `CARGO_HOME`, or, with no absolute `CARGO_HOME`, of `.cargo` under an absolute home folder, and exactly one entry of that root's `.crates2.json` lists it. The roots are tried in that order, and any other layout gives no installation. The reference derives an installation only for a build that carries a release, and from Homebrew, npm, pnpm, Bun, and Yarn layouts, never Cargo.
- `Installation { cargo: Option<CargoPackage>, digest: Option<String>, formula: Option<String>, method, path }`. `Installation::new(method, path, digest)` builds a record's facts, `Installation::brew(path, formula)` a Homebrew installation, and `Installation::cargo(path, name, version, source)` a Cargo one, whose `CargoPackage { name, version, source }` holds the crate's package name and the version and source Cargo recorded; `CargoPackage::is_crates_io()` is true for the crates.io Git and sparse indexes. A derived installation has no `digest`.
- `package_manager_installation(&DirectoryFacts, &Path) -> Option<Installation>` is the derivation alone, which reads no installation record, the reference's `packageManagerInstallation(path, platform)`. It takes the executable's path unresolved and resolves it itself, and it takes `DirectoryFacts` in place of the platform, because the Cargo roots are read from the environment and the home folder.
- `Release` and `Installation` serialize their members in declaration order, which is the order the reference's frozen facts hold them, and leave out each absent member: `{"asset":…,"repository":…,"channel":…,"version":…}`; a record's `{"digest":"sha256:…","method":…,"path":…}`; a Homebrew installation's `{"formula":…,"method":"brew","path":…}`; and a Cargo installation's `{"cargo":{"name":…,"version":…,"source":…},"method":"cargo","path":…}`, whose `cargo` member the reference has no counterpart for. An action that prints `host.release` as JSON writes the reference's bytes for every installation the reference can hold.

## 12. Crates, modules, features, dependencies

| Crate | Modules |
| --- | --- |
| `loomcli-core` | `application`, `commands` (`state`), `inputs` (`options`, `arguments`, `content`, `typed`, `validation`, `interaction`), `marks`, `invocation`, `inspection`, `plugins` (`plugin`, `middleware`, `hooks`, `extension`, `provider`, `source`), `failures` (`class`, `error`, `builtin`, `form`, `translators`), `diagnostics` (`rules`), `output` (`out`, `view`, `results`, `region`, `screen`, `progress`, `log`), `localization`, `style` (the `loomcli-style` re-export), `host`, `signals`, `shipping`, `support`, `__private` (derive and testing support, hidden). The crate root re-exports every public name, as the reference's one barrel does. |
| `loomcli-derive` | `inputs`, `failure`, `messages` (`#[messages]` and `message_registry!`) |
| `loomcli-validators` | one module per factory family (`text`, `numbers`, `strings`, `temporal`, `sizes`, `network`, `path`), the grammars they share (`calendar`, `layout`, `span`, `address`, `uri`), `codes` (the catalog's issue codes and their parameter records), `custom` (`create_validator`), `issues` (`issue_code`), `pipe` |
| `loomcli-plugins` | one module per plugin; see the feature map |
| `loomcli-prompts` | `questions` (`text`, `secret`, `editor`, `confirm`, `select`, `select_as`, `multiselect`, `multiselect_as`; each begins at its call and returns its future), `progress` (`progress` over an action's, a middleware's, or a configuration source's context, `progress_style(ProgressStyleSettings)`), `views`, and `reader`, `link`, `list`, `editor` behind them |
| `loomcli-testing` | `assert_assembles`, `assert_described`, `mock` (`mock_process`, `MockFields`, `MockTerminal`, `KeyEntry`, `StreamName`, `MockProcess`, `ProgramCall`, `ProgramAnswer`, `ProgramStdin`, `ProgramOutput`, `Program`, `Write`), `contexts` (`action_context`, `middleware_context`, `failure_hook_context`, `provider_context`, `environment_context`, `view_context`), `log_event`, `log_destination`, `log_line`, `progress_event`, `key` |
| `loomcli-style` | the style module: marked strings, rendering, color depth, glyphs, width, wrap, pad, and themes; see its crate rustdoc |
| `loomcli-mcp` | the MCP server over stdio and streamable HTTP: framing, protocol revisions, the connection state both transports share, the HTTP transport, and tool dispatch through a `ToolSource`; see its crate rustdoc and [MCP over HTTP](#mcp-over-http) |
| `examples/*` | The lessons, each a `publish = false` application that teaches one technique |
| `conformance/apps/*` | One application per folder, each mirroring the reference's private conformance input of the same name |

**The style re-export.** `loomcli_core::style` re-exports `loomcli-style` whole, and the crate root re-exports `style`, `width`, `pad`, `nowrap`, `escape`, `adaptive`, `Glyph`, `Style`, `Switch`, `RenderingPolicy`, `BackgroundPolicy`, `TerminalControls`, `ColorChoice`, and the theme types. `ContextualStyle` is `Style`, the chain a context hands out (`ctx.style.escape(text)`, `ctx.style.token(name).apply(text)`); the reference types its token names, which Rust cannot, and a name no theme declares stays literal when it resolves, as the reference's does at run time. `marks::Background` is `loomcli-style`'s `Background`, and `escape_control_characters` and `split_lines` in `support` are its functions.

**The testing crate.** `loomcli-testing` holds what an author's tests call. `assert_assembles(&app)` panics with `The application does not assemble: N faults.` and each `check()` fault's Developer Diagnostic after a blank line. `assert_described(&app)` panics naming each declaration of the built graph with no description, the Application, each global option, and each Command with its options, arguments, and stdin, depth first, as `Option "force" of Command "remote add" has no description.`, above one correction sentence. `mock_process(fields)` is the sealed process handle of section 10.

The testing crate's `skills` feature enables `loomcli-plugins/skills` and adds
`assert_skills_match(&application, directory, skills).await`. The assertion inspects the application
and reads its `skill_folders`. `None` checks every declared skill, and `Some(&[])` checks no skill
folders. An undeclared name, an application without the skills plugin, and an application that
declares no skills each panic with a correction. An assembly error or a loader failure panics with
its diagnostic. The assertion compares bytes and executable bits and reports the first missing,
extra, or changed file in install order, then in sorted path order. A link in place of a file or a
skill folder counts as a difference. The assertion ignores sibling folders and any dot entry
within a skill unless the skill supplies a file at that path.

The context builders return the type one author function receives. They use the hidden
`__private::unit` seam, and `completer_context` the completion plugin's hidden `test_support`
seam, and need no Application or run.

| Builder | Values | Notes |
| --- | --- | --- |
| `action_context::<I, R: UnitResult>(ActionValues::new(inputs))` | `.globals(g)`, `.passthrough(words)`, `.interactive()`, `.process(handle)`, `.graph(graph)`, `.command(path)`, `.provide(&provider, value)`, `.on_log(hook)` | `ctx.inputs` is the inputs read back through `extract(&into_values())`, which `ctx.argument` and `ctx.option` read. The typed inputs supply the tail, with an empty vector by default. The fixture’s `.passthrough(words)` overrides the tail for both the typed field and `ctx.passthrough`. `out.results` writes a value as one JSON line and rows as one JSON line each. |
| `middleware_context(MiddlewareValues::new(Some(options)))` returns `(MiddlewareContext<O>, Next, MiddlewareProbe)` | `.outcome(ChainOutcome)`, `.own_options(values)`, `.request(values)`, `.invoked_by(InvokedBy)`, `.unknown_command(word, rest)`, `.exit_code(ExitCode)`, `.spelling(name, spelling)`, `.view(name)`, `.media_type(type)`, `.transform(ResultTransform)`, `.plugin(identity)`, `.process`, `.graph`, `.command`, `.on_log` | The invocation defaults to `InvokedBy::Argv`. The unknown command and exit code start at `None`. The exit code, media type, and transform keep the last assignment. An unstated outcome makes `next.run()` fail with `middleware_context has no outcome for this middleware's next to resolve. Add one to its values, such as .outcome(ChainOutcome::Dispatched).` |
| `failure_hook_context(FailureHookValues::new(app, path))` | `.invoked_by(…)`, `.view(name, media_type)`, `.graph(graph)`, `.plugin(identity)`, `.on_log`, `.received(reader)`, `.run(id)` | `run` defaults to the 32 zeroes of `log_event`. `command` is the graph's node at the path, or its root. `received` returns `None` unless the test supplies a reader. |
| `provider_context(ProviderValues::new(globals))` | `.process`, `.graph`, `.plugin(identity)`, `.provide(&provider, value)`, `.on_log` | `options` holds the globals' values |
| `environment_context(EnvironmentValues::new())` | `.process(handle)`, `.on_log(hook)` | `cwd` and `env` come from the process handle. `warn` writes to its stderr. The test calls the hook with the context and receives its additions directly. |
| `completer_context(CompleterValues::new())` | `.word(text)`, `.typed(TypedInputs)`, `.process(handle)` | With the testing crate's `completion` feature. The word and maps start empty. The host comes from the process handle. The test calls the completer with the context and receives its values directly. |
| `view_context(ViewValues::new())` | `.columns(n)`, `.background(b)`, `.color()` | core's own measures; the test calls `View::render(&data, &ctx)` (or `DeclaredView::render`), or `render_head`, `render_row(&row, index, &ctx)`, and `render_tail(count, &ctx)` on a `RowView` or `DeclaredRowView`, each the view's own function with no registry read |

A built context writes through core's output onto its process handle, by default a fresh mock no test reads, so a test that reads what the function wrote states a mock and reads its streams. Its host is captured from that handle, its log reaches the hooks `.on_log(hook)` attaches, in order, each event naming the graph's application (a failure hook context's stated one) at version `0.0.0` and the routed path, with no stderr in its destination and a hook's `Err` dropped, a handler registered on it is never called, its signal is cancelled only by `ctx.cancel()`, and `ctx.invoke` resolves cancelled with 130. An unstated graph is an Application named `app` whose root runs an action. `piped_content(bytes)` and `file_content(cwd, path)` build the `Content` a test gives a content input.

`FailureHookValues::received(reader)` takes
`impl Fn(&InputProblem) -> Option<SuppliedValue> + Send + Sync + 'static`. The unit context passes
each problem directly to that reader, so the test can choose which problems receive a value.

`MiddlewareValues::unknown_command(word, rest)` accepts text or native words for the unmatched command and its tail.
`MiddlewareValues::exit_code(code: ExitCode)` supplies an initial middleware assignment.
The returned `MiddlewareProbe` shares the fixture's state. A test can call `probe.exit_code()`,
`probe.media_type()`, and `probe.transform()` after giving the context to a middleware by value.
Each getter returns the corresponding `Option` from the context, including its latest assignment.
The test states the result of `Next` with `.outcome(…)` to exercise the handler independently
of routing and dispatch.

An environment context's default mock has working directory `/loom-test` and an empty environment.
Its warning uses the normal warning lane, and its log events use application `app` and an empty
path. A test can set `MockFields::cwd` and `MockFields::env` independently and read the mock's
stderr to observe warnings.

The value builders return owned core values with deterministic defaults. Each setter replaces
the corresponding member. A stated destination stream is shared through its `Arc`.

| Builder | Returns | Defaults |
| --- | --- | --- |
| `log_event(LogEventValues::new())` | `LogEvent` | Time `2026-01-01T00:00:00.000Z`, level `LogLevel::Info`, empty message and fields, application `app` at version `0.0.0`, run id of 32 zeroes, empty path, and no plugin, failure, or defect. |
| `log_destination(LogDestinationValues::new())` | `LogDestination` | Empty environment, home `/loom-test/home`, platform `linux`, user ID 1000, no stderr, a log that discards events, and a warning lane that discards warnings. |
| `log_line(LogLineValues::new())` | `LogLine` | Level `LogLineLevel::Info`, empty marked text and trailing fields, and the default log event. |
| `progress_event(ProgressEventValues::new())` | `ProgressEvent` | Id `1`, empty label, state `ProgressState::Updated`, and no completed or total count. |

`LogDestinationValues::warn(capture)` supplies a callback to capture warning text.

`LogDestinationValues::log(log: Log)` supplies a log to the fixture. A test can take the log from a unit context built with `.on_log(hook)` and inspect the events the destination publishes. The default log supports `with` and discards events at every level.

`LogLineValues` sets the level, the marked text, the trailing fields, and the event. A test passes the resulting value to a log-line override with a fixture `ViewContext`.

**`loomcli-plugins` features.** No default features. One feature per plugin. The table lists what each feature enables directly, including the features for extension descriptors and declared views.

| Feature | Module | Also enables |
| --- | --- | --- |
| `agent-hooks` | `agent_hooks` | `installation`, `format-views`, `dep:loomcli-validators`, `dep:rustix` (Unix) |
| `background`, `color`, `dotenv`, `interaction`, `plain`, `theme`, `verbose` | the plugin | |
| `completion` | `completion` | `completion-extension`, `installation`, `dep:rustix` (Unix), `dep:tokio`, `tokio/macros` |
| `config` | `config` | `config-extension`, `dep:unicode-general-category` |
| `config-toml` | `config::toml` | `config`, `dep:toml` |
| `config-yaml` | `config::yaml` | `config`, `dep:saphyr-parser` |
| `external-commands` | `external_commands` | `dep:rustix` (Unix) |
| `format` | `format` | `format-views`, `dep:tokio`, `tokio/macros`, `tokio/sync` |
| `help` | `help` | `completion-extension`, `help-extension`, `help-views`, `manifest-extension` |
| `localization` | `localization` | |
| `logging` | `logging` | `logging-extension`, `dep:jiff` |
| `manifest` | `manifest` | `manifest-extension` |
| `manpage` | `manpage` | `markdown`, `installation`, `help-views` |
| `mcp` | `mcp` | `completion-extension`, `help-extension`, `mcp-extension`, `installation`, `dep:dns-lookup`, `dep:loomcli-mcp`, `dep:nix` (Unix), `dep:tokio`, `dep:loomcli-validators`, `tokio/net`, `tokio/macros` |
| `self-update` | `self_update` | `installation`, `dep:loomcli-validators`, `dep:reqwest`, `dep:url`, `dep:jiff`, `dep:rustix` (Unix) |
| `self-update-attestation` | `SelfUpdate::attestation` | `self-update`, `dep:sigstore-verify`, `dep:sigstore-trust-root`, `dep:sigstore-tuf`, `dep:sigstore-types`, `dep:sigstore-bundle` |
| `service` | `service` | `installation`, `format-views`, `logging-extension`, `dep:tokio` |
| `skills` | `skills` | `skills-extension`, `installation`, `format-views`, `help-views`, `dep:loomcli-validators` |
| `suggestions` | `suggestions` | `dep:unicode-normalization` |
| `version` | `version` | `version-views`, `format-views` |
| `markdown` | internal Markdown parser | `dep:regex` |
| `installation` | internal installation record writer | `dep:sha2` |
| `completion-extension`, `config-extension`, `manifest-extension`, `mcp-extension`, `skills-extension` | `<plugin>::extension` | |
| `help-extension` | `help::extension` | `manifest-extension` |
| `logging-extension` | `logging::extension` | `dep:rustix` (Unix) |
| `format-views`, `version-views` | `<plugin>::views` | |
| `help-views` | `help::views` | `help-extension`, `config-extension`, `markdown` |
| `box`, `heading`, `list`, `prose`, `records`, `rule`, `step`, `table` | the pack view (`box` is module `boxed`) | |

<a name="extended-version-facts"></a>

**Version.** `version().extended(true)` adds the six extended facts to `--version` and `-V`. The declared `version::views::version_facts()` view reads `VersionFacts { channel: Option<String>, build: Build, asset: Option<String>, installation_method: Option<String>, runtime: Option<String>, platform: String }`. Text renders the version line and then the facts through their declared views. With `application/json` or `application/jsonl` selected when the version middleware runs, a bare formatter view writes the name, declared version, and six facts as one object. The default `extended(false)` prints the version line in every media type.

**Dependencies.**

| Dependency | Crates | Why |
| --- | --- | --- |
| `tokio` | core, mcp, prompts, testing, plugins (`completion`, `format`, `mcp`, `service`) | Child programs, timers, and the runtime `main` builds; the MCP transports; and the tasks, timers, and locks of the rest. |
| `signal-hook` | core (Unix) | Signal registration through a pipe a thread reads, and the default-action emulation that ends the process when an ending signal arrives that nothing listens for; `tokio::signal` offers no default fallback. |
| `rustix` | core, validators, plugins (Unix) | Safe termios (raw mode), terminal size (`TIOCGWINSZ`), the foreground process group, the user id, process signals, and filesystem access checks, and nonblocking stdout writes during signal shutdown, and the `setsid` a detached child runs before exec in core's `host::sys`, with `unsafe` forbidden outside that module. |
| `tokio-util` | core, mcp, prompts, testing | `CancellationToken`, the run signal's standard form. |
| `futures-core` | core | `Stream`, the standard trait a row source is. |
| `serde` | core, validators, plugins, examples | The graph's and extension values' plain-data form. |
| `serde_json` (`preserve_order`) | core, validators, plugins, examples | JSON in declaration order for the graph, the manifest, the failure form, and log events. |
| `syn`, `quote`, `proc-macro2` | derive | The standard procedural-macro toolkit. |
| `url` | validators, plugins (`self-update`) | WHATWG URL parsing, the reference `url()`'s semantics; its output type. |
| `jiff` (`1`, `tzdb-bundle-always`, plus `tzdb-zoneinfo` in core) | core, validators, plugins (`logging`, `self-update`) | The bundled database supplies IANA names that the system database omits. Jiff also reads the system zone, provides civil times and timestamps for `date_time()` and `time()`, parses timestamps for the OpenTelemetry log destination, and supplies the time type the Sigstore crates take. |
| `loomcli-style`, `serde_json` | core's build script | The baked release facts' reader is the crate's own, and quotes a value as core's messages do. |
| `regex` | validators, prompts, plugins (`help`, `manpage`, `skills`) | `text().pattern(…)`, whose syntax differs from a JavaScript `u`-flag `RegExp` (no lookaround, no backreferences), a recorded deviation; the Unicode word classes of the prompts' line editor and of the Markdown subset. |
| `toml` | plugins (`config-toml`) | TOML configuration files. |
| `saphyr-parser` | plugins (`config-yaml`) | YAML 1.2 configuration files. |
| `unicode-general-category` | plugins (`config`) | Classifies the Unicode characters that the unknown-key diagnostic makes visible. |
| `sha2` | plugins (the installation record) | SHA-256 digests of installed files. |
| `reqwest` (rustls) | plugins (`self-update`) | HTTPS requests to GitHub and the crates.io index with the platform's certificate verifier and no OpenSSL. |
| `sigstore-verify`, `sigstore-trust-root`, `sigstore-tuf`, `sigstore-types`, `sigstore-bundle` (`=0.18.0`, `aws-lc-rs`, no HTTP client) | plugins (`self-update-attestation`) | The Sigstore project's Rust verifier: the Fulcio chain, the SCT, Rekor inclusion and its signed entry timestamp, the verified timestamp, and the DSSE signature, the TUF client core whose transport, store, and clock the plugin supplies, and the bundle's structure check. A hand-written verifier would be a large body of unaudited security code. Pinned exactly, because its 0.x releases change their interfaces. |
| `unicode-normalization` | plugins (`suggestions`) | Comparing names under the normalization the reference's suggestions apply. |
| `dns-lookup` | plugins (`mcp`) | Preserves the `getaddrinfo` status so MCP can distinguish `EAI_AGAIN` from `ENOTFOUND`. The standard library and Tokio's `lookup_host` lose that status, and calling `getaddrinfo` directly requires `unsafe`. |
| `nix` | core, plugins (`installation`, and so every plugin that installs, and `mcp`) (Unix only) | Supplies the errno name table that `rustix::io::Errno` lacks, for MCP bind failures and accept error logs and a refresh whose binary cannot start, and, in core, the user database lookup (`getpwuid_r`) for the home folder with no `unsafe` in Loom, and the `sigaction` and `raise` with which `host::sys` stops the process by `SIGTSTP`. |
| `hyper` (`server`, `http1`), `hyper-util` (`tokio`) | mcp | HTTP/1.1 server connections on tokio sockets and timers for `mcp --http`; the MCP transport rules stay hand-written over them, as the reference's are over `node:http`. |
| `uuid` (`v4`) | mcp | Random version 4 session ids from the system's secure source, as `crypto.randomUUID()` gives. |

`signal-hook`, `rustix`, and `regex` are declared in `[workspace.dependencies]`; core names `signal-hook` and `rustix` for Unix targets, and the validators, the prompts, and the plugins' Markdown subset name `regex`. `loomcli-testing` names `tokio` and `tokio-util` for its scripted children and keyboard.

### Self-update

`AfterReplaceContext::name` is the Application's declared name. The hook's `log` uses
the self-update plugin's identity and follows the outermost run's verbosity.

**Attestation.** With the `self-update-attestation` feature, `SelfUpdate::attestation(self, workflow: &str) -> Self` is the reference's `selfUpdate({ attestation: attestation({ workflow }) })`. It judges `workflow` at its own call and panics with `@loomcli/plugins/self-update/attestation-workflow` unless it is `.github/workflows/` followed by a file name with no `/` that ends in `.yml` or `.yaml`; the finding rebuilds `SelfUpdate::attestation("…")` marked on argument `0`. The reference's `attestation-setting` rule has no counterpart: the setting is the workflow itself, so no value can carry a check the builder did not make. A set attestation reads the cache directory before any request, from the run host's clock (`Host::now`), and makes its requests through the plugin's `Transport`.

**Transport requests.** `Transport::send(&TransportRequest) -> BoxFuture<'static, io::Result<TransportResponse>>` sends `TransportRequest { url, headers, max_length }`, `#[non_exhaustive]`, built with `TransportRequest::new(url).header(name, value).max_length(n)`. Its default calls `get(url)` and sends no header, and the plugin refuses a body longer than `max_length` however much the transport read; `HttpsTransport` sends the headers and stops reading once the body passes the bound. `TransportResponse::header(name, value)` adds a response header, which the attestation reads for GitHub's rate limit. Only the attestation's requests send headers or a bound, so a transport written before them keeps working unchanged.

`AfterReplaceContext::refresh()` passes the name and log to the refresh context. Use
`RefreshContext::new(path, host, signal, log).name(name)` to construct the context outside the
hook. When a named Application's installation record has no file for the plugin, its refresh
logs the reason at trace and starts no child. An omitted name or a record directory that cannot
be resolved or searched leaves the decision to the child. A refresh child that exits 0 logs
`Program run.`.

### Service

`service(label, run)` builds the plugin for one systemd unit on Linux or one launchd job on
macOS: the user's, or with `--system` the system's, when the application allows it. The label is a reverse-DNS name. The run words route to an application
Command with an action. The builder has these optional unit settings.

| Setter | Contract |
| --- | --- |
| `.environment(callback)` | Install calls `Fn(&Host, &EnvironmentContext<'_>) -> Result<Env, Error>` with the install run's host, its `options`, and the `account` of a system service, `None` for a user service. The unit stores the returned names and values in name order. A user service's unit file has mode `600`, so only the account that installs the service, and root, can read them. Every account can read those of a system service. A callback error takes the ordinary failure path. |
| `.output(path)` | The manager appends stdout and stderr to the same file. A relative path resolves against the host's home. Install creates the parent folder before calling the manager. A system service keeps a relative path's file name in the platform's log folder, and install creates the file for the account. Uninstall keeps the output file and folder. |
| `.allow_root_install()` | Lets `install` as root write a user service into another user's home. Loom refuses it by default. |
| `.stop_timeout(milliseconds)` | A positive `u64` in milliseconds. Set it above the Application's shutdown timeout. Loom writes systemd's `TimeoutStopSec` in milliseconds and launchd's `ExitTimeOut` in whole seconds rounded up. On macOS 26.4 and later, launchd caps the effective timeout at 60 seconds. |
| `.system()` | Allows a system service with Loom's choices. |
| `.system_with(callback)` | Allows a system service. `install --system` calls `Fn(SystemContext<'_>) -> BoxFuture<'_, Result<SystemChoices, Error>>` once, after it reads the account and before it writes anything. The later of the two calls stands. |

`options` in both contexts is an `InstallOptions`, read by name as `ctx.option::<T>(name)` reads an
action's: every global option and every option of `service install`, one a plugin adds in
`on_command_attach` included. `SystemContext` also holds `host`, `account: &ServiceAccount`,
`program: SystemProgram`, with `path` and `changeable`, `output: Option<&Path>`, and
`working_directory: &Path`. Its paths and the account's `home` are native. `SystemChoices` is a
builder with `.output(path)`, `.working_directory(path)`, and `.program(path)`, each an
`impl Into<PathBuf>`, and its default keeps Loom's choices. A chosen path outside UTF-8 fails
install, because a unit file and a child's arguments hold text.
[A system service](../../../docs/plugins/service.md#a-system-service) states the behavior.

An empty output path or a zero timeout raises the `@loomcli/plugins/service/settings`
declaration diagnostic at its setter. Install refuses control characters in the paths and
description it writes. Environment names and values may contain tabs, line feeds, and
carriage returns. Other control characters cause install to fail before writing the unit.

`status` checks the console output and log destinations before calling the manager. A configured
`output` is a `ServiceFile` with an absolute `path` and an `exists` flag for a regular file. An
unreadable path yields `exists: false`. If the root Command has the `LOGGING_FILES` fact,
`status` resolves the files with the status host's environment, home, and platform, and a system
service's with the variables its unit file sets. It reports
`ServiceLogs::Files` in declaration order, including paths where the logging plugin has yet to
write. If the fact declares no files and `output` is unset, `status` reports `ServiceLogs::Manager`
with `ServiceConsoleCapture::Journald` or `ServiceConsoleCapture::None`. The `service` feature can
read the file fact with the logging writers disabled.

`ServiceStatus` and `ServiceInstall` carry `account: Option<String>` after `unit`, for a system
service alone. `ServiceStatus` carries `session: Option<ServiceSession>` after
`last_exit_code`; the JSON spells its members `loggedIn` and `lingering`. On launchd, `install`,
`start`, and `restart` read `launchctl print gui/<uid>` before they activate the agent, under the
five-second read limit, and with no login session `install` leaves the agent for the next login.

`install` sends a `ServiceInstallResult`: a flattened `install: ServiceInstall`, Loom's members in
the reference's order, then `extras: serde_json::Map<String, Value>`, the author's members. Its
`text` view is the declared view `views::service_install()`, identity
`@loomcli/plugins/service/install`, placed with `ResultViews::declared` so an application's
`override_view` reaches it, and its `json` view is the formatter's. `.installed(callback)`
is called once with an `InstalledContext` holding the result and the install run's host, signal,
log, and `invoke` method, and returns `InstalledMembers`, a JSON map, from a boxed future. A name a
`ServiceInstall` member takes is dropped at run time; an `Err` takes the ordinary failure path with
the unit left installed and no result sent.

`status` sends a `ServiceStatusResult` built the same way: a flattened `status: ServiceStatus`, with
`output` then `logs` after `notes` when present, then `extras`. Its `text` view is the declared view
`views::service_status()`, identity `@loomcli/plugins/service/status`, and shows the `account` row of
a system service, then the `output`, `log`, and `note` rows, below the unit path and the author's
rows after them. `.status(callback)` is
called once for an installed unit with a `StatusContext`, which holds the result and the status
run's host, signal, log, and `invoke` method, and returns `StatusMembers`. A name a `ServiceStatus`
member takes is dropped at run time, and an `Err` takes the ordinary failure path with no report.

### Skills

`skills(listed).select_commands(skill, paths)` selects Command paths for a named skill, whether the
skill comes from the list or the skills folder. Each path is a sequence of canonical Command names.
Each path selects the Command and its descendants. An empty path selects the whole application. An
empty list selects no Commands. A later call for the same skill replaces its selection. The plugin's
`on_graph_built` hook checks every path and reports a declaration fault if a path names no Command or
a reference file name also belongs to another selected Command or the index. Hidden Commands and
their descendants give no reference.

`.optional(skill)` leaves a named skill out of a `skills install` that names no skill. It names a
listed skill or a folder's, as `select_commands` does, judges the name at the call, and gives the
fault of an entry without files when a run reads a folder that does not hold it.
[Choosing skills](../../../docs/plugins/skills.md#choosing-skills) states what each child does with
the names an operator gives.

`skills status` sends one `SkillStatus` for each skill and target through its `text` view, the
declared row view `skills::views::skill_status()`, identity `@loomcli/plugins/skills/status`:

```rust
#[derive(Clone, Debug, Serialize)]
#[non_exhaustive]
pub struct SkillStatus {
    pub skill: String,
    pub target: SkillTarget, // Claude, Agents
    pub scope: SkillScope,   // Global, Project
    pub state: SkillState,   // Missing, Available, Unmanaged, Modified, Stale, Current
    pub folder: String,
    pub files: Vec<String>,
    pub notes: Vec<String>,
    // a private TextPhrases, #[serde(skip)]
}
```

The three enums are `#[non_exhaustive]`, serialize in lowercase, and give that word as `as_str()`.
`skills` exports them and `SkillStatus`, and `skills::views` re-exports them beside the view.
`agent_hooks::views::agent_hook_status()`, identity `@loomcli/plugins/agent-hooks/status`, is the
declared row view of `hooks status`, over `AgentHookStatus`.

`skills::extension::SKILL_COMMAND` attaches `SkillCommandFacts::new(guidance)` to a Command. A
Command library can enable `skills-extension` to declare guidance without enabling the plugin. The
guidance is nonblank Markdown and a later value replaces the earlier one. A generated command
reference carries the guidance along with the Command's manifest details, examples, and failures.

`skills::command_references(graph, paths, guidance)` returns the same generated Markdown from a
built graph. Each `CommandReference` has a file name and its text. The index comes first, followed
by the selected Commands in graph order. The Boolean selects whether to include skill guidance.
During install, update, and status, the plugin renders from the graph in the action context.

`skills::skill_folders(graph: &Arc<CommandGraph>)` resolves to `Result<Option<Vec<SkillFolder>>, Error>`.
It returns the declared skills in install order, each with its name and every `SkillFile` an install
writes, including generated command references. It reads the absolute skills folder and awaits each
loader as install does. It writes nothing. It returns `None` if the graph's application has no skills
plugin or the graph is a copy. The plugin's `on_graph_built` hook validates the selections and keeps
a weak, process-wide record of the graph allocation and the declaration that built it.

`skills::source_folder(graph: &Arc<CommandGraph>)` returns `Option<PathBuf>`: the normalized
absolute folder `Skills::folder` names, whatever the build, so a tool that writes skill folders,
such as `loom skills export`, can refuse to write into it. It returns `None` for a graph with no
skills plugin, a copied graph, a plugin with no folder, and a relative folder.

Command references reuse help's usage forms and cells, including the passthrough row and a scalar
arity option's placeholders, default, and environment delimiter. A Command's visible aliases and
terminal need appear on its page and in the index. Option entries use the canonical long spelling
when available and the short spelling for a short-only option. The index also lists visible global
options. Help, man page, and command reference rows use `; ` between facts and `, ` between names
within a fact.

### Agent hooks

`agent_hooks(hooks)` takes any iterator of `AgentHook` values, which the author builds, and returns
the plugin. `AgentHook::new(event, run)` takes an `AgentHookEvent`, the enum of the twelve events
both agents run a hook at. `AgentHook::matching(event, matcher, run)` takes an
`AgentHookFilteredEvent`, which has no `UserPromptSubmit` or `Stop`, so a matcher the reference's
type refuses does not compile here either, and every hook is still one type in one list.
`.timeout_seconds(u64)` and `.status_message(text)` set the optional facts. The matcher has no
setter, because a setter could not tell which event the hook holds.

`status` sends `AgentHookStatus` rows, and `install` and `uninstall` send `AgentHookChange` rows.
Each is `#[non_exhaustive]` with public fields in the reference's member order. A `file` member
writes a byte outside UTF-8 as `\xFF`, and `install` refuses such a path before it changes anything,
because the installation record holds UTF-8 text.

## 13. Lint rules and TypeScript-only type rules

| Reference | Rust |
| --- | --- |
| `undescribed` (ESLint) | A test the author installs, as the lint plugin is installed: `loomcli_testing::assert_described(&app)` panics naming each Command, option, argument, and stdin declaration with no description. The derive takes a field's doc comment as its description, so a documented inputs struct passes. |
| `discarded-declaration` (ESLint) | `#[must_use]` on every builder type, `Registration`, and `Next`. |
| `name-shape` (ESLint) | A declaration fault at the call (`portable-name`, `declared-name`), with `is_portable_name` (a `const fn`) and `is_declared_name` exported, and a compile error from the inputs derive for a literal name or alias that is not a declared name. |
| `host-bypass` (ESLint) | A documented `clippy.toml` `disallowed-methods`/`disallowed-types` list for application crates: `std::env::var`, `std::env::vars`, `std::env::args`, `std::env::current_dir`, `std::env::home_dir`, `std::env::temp_dir`, `std::process::exit`, `std::process::Command`, `std::io::stdin`, `std::io::stdout`, `std::io::stderr`, `tokio::process::Command`, `tokio::signal::*`, each with the host member to use instead. `loom init` writes this `clippy.toml` in a Rust package as a managed file, with `disallowed-methods` alone. |
| `strict-configuration-schema` (ESLint) | serde ignores an unknown key by default, the forgiving form the rule asks for; `#[serde(deny_unknown_fields)]` is the strict form, and the configuration plugin's rustdoc warns against it. No check: a library cannot see a derive attribute. |
| `unrooted-configuration` (ESLint, a warning in the recommended set) | Rustdoc. `config::Scope::Project { root }` names the root markers at the call, and an empty list is allowed, as the reference allows no marker. Settings with no `scopes` call read the project scope with no marker, and nothing warns about that default; the rustdoc on `ConfigurationSettings` and `scopes`, and the module example, show naming one. |
| One literal name per declaration (`NameConstraint`) | A `&str` names one input. |
| Default and implied value types (`DefaultConstraint`, `ImpliedConstraint`) | Raw strings by type; validated at run (`invalid-default`, `invalid-implied`). |
| Per-value validator input (`PerValueConstraint`) | `Validator::validate(&str)`. |
| `ValidateOmittedConstraint` | `validate_omitted(impl OmissionValidator)`; the rest `option-config`. |
| `GlobalNameConstraint`, `AttachmentConstraint`, `Register`, `EnvironmentOf` | Call and attach faults for collisions; `input-read` at the typed read for requirements. |
| `GlobalOmissionConstraint`, `Unmarked`, option-config unions | Builder types per kind, then `option-config` at the call; derive compile errors. |
| `ArgumentKeyConstraint` | Argument builders lack the setters. |
| `OptIn` shared provider names | `provider-name-taken` at the call; identity is name, value type, and opener type. |
| A persistent provider's `uses` (`readonly PersistentProvider[]`) | `Provider<V, Persistent>::uses` takes `PersistentProvider`: a compile error. |
| `MetByRegistration`, `RootRequirement` (provider globals) | `input-read` at the read. |
| `ThemeConstraint` (reserved theme names) | Checked by `loomcli-style`'s theme builder at the call. |
| `Synchronous<Returned>` | Handlers return `()`. |
| `FailureExitCode` range, `exitCode` read-only | `FailureExitCode::new` const assertion; class facts live on the `static` class and `FailureFacts` reads them, so no impl overrides them per instance. |
| Failure code type and grammar | `FailureClass::new` const assertion: a compile error. |
| `activate: (keyof Options)[]`, a setting's option | `plugin-option-name` at the call. |
| One `middleware` and one key per hook in a plugin's definition object | `handler-registered-twice` at the second setter call. |
| `views({ default })` keyof | The default lives inside the record (`ResultViews`, `RowViews`, and a hook's `AttachedViews`); a missing name fails where the result renders, as in the reference. `piped_view(name)` sits beside it; the reference types `piped` as a string too, because it may name a view a later hook appends. |
| `Command` state parameter, `ActionHandler<typeof cmd>` | The state parameter `S`, bounded in each method's `where` clause so the `on_unimplemented` message shows; a handler names `Context<I, R>`; a group's builder returns `GroupCommand<I, R>`. |
| Another installed copy of core (`foreign-value`) | Two semver-incompatible copies of `loomcli-core` are distinct types: a compile error. |
| `MessagePackages` declaration merging | `message_registry!` at a crate's root lists its message modules and makes `crate::Messages` and `crate::phrasebooks` ([§14](#14-localization)). |
| `PhrasebookSentences<Package>` and `phrasebook()` | One trait per message module, implemented by the translator. Each module function returns a `PhrasebookModule` of its package, and `Phrasebook::module` takes one package's modules, so another package's module is a compile error. |
| `phrases(package).module(key, sentences)` | The `messages` attribute makes each sentence's name a phrase constructor. |
| Message-module export shape and `message-import` (voice checks) | The `messages` attribute: a compile error. |

## 14. Localization

The [localization reference](../../../docs/core/localization.md) defines how Loom selects a locale and renders a message. In Rust the compiler checks each translation against a generated trait, so adding a message or changing its arguments is visible to the phrasebook author at compile time.

**Message modules.** In a crate that declares a registry, a `messages.rs` holds its sentences in an inline `mod sentences`, which carries `#[loomcli_core::messages(module = "<key>")]`. The key is the concept module's name, or `common` for a crate's top-level file. The file keeps its `use` items at file level and nothing else beside the module, and the attribute adds `use super::*;` inside it. A crate that declares no registry keeps plain sentences. A sentence is a `pub(…)` item: a `fn` returning `String`, or a `&str` `const`. Private items are helpers. The attribute generates a constructor of the same name for each sentence, so a call site keeps its spelling and now makes a `Phrase`. Shared phrasing goes in a `wording.rs`.

```rust
// failures/messages.rs
use crate::failures::wording::quoted;

#[loomcli_core::messages(module = "failures")]
mod sentences {
    pub(crate) fn unknown_command(token: &str, candidates: &[String]) -> String { /* English */ }
    pub(crate) const RUN_CANCELLED: &str = "The run was cancelled.";
}

// The raising code keeps its spelling, and the call now makes a phrase.
let said: Phrase = messages::unknown_command(token, &candidates);
```

The constructor takes the sentence's declared parameters, except that a `&str` parameter takes `impl Into<MessageText>`, so a phrase can stand there. Parameters come from a closed list:
- `&str` and `String`
- `Option<&str>` and `Option<String>`
- `&Path`, `PathBuf`, and `Option<&Path>`
- `&[String]`, `&[&str]`, and `Vec<String>`
- integers, floats, `bool`, and `char`, which can also be wrapped in `Option`
- a package type that is `Clone + Send + Sync + 'static` and exported from the crate's public surface. An `Option` of such a type is taken by value.

**Phrases.** `Phrase` is `Clone + Send + Sync + 'static`. A `const` sentence is a `const` phrase. A constructed phrase computes its English text on the first `text()` and keeps it. `Phrase` does not implement `Display`. `replace_value(from, to)` returns a copy with one value replaced. A phrase in a `&str` slot stays a phrase inside its outer phrase, as a `MessageText`. Core renders it first in the run's language, with its own fallback, so an English frame can carry a localized issue.

**The registry.** A crate declares its registry once, at its root: `loomcli_core::message_registry!("loomcli-core", { failures => failures::messages, … })`. An entry may carry `#[cfg(…)]`. The declaration makes `crate::Messages` and a public `crate::phrasebooks` module. That module holds each module's trait under its key in upper camel case, such as `phrasebooks::Failures`, and its module function under the key, such as `phrasebooks::failures`. `loomcli-core`, `loomcli-validators`, `loomcli-prompts`, and `loomcli-plugins` declare one. `loomcli-mcp` and `loomcli-testing` do not.

**Phrasebooks.** Each module trait has one method per sentence, named in snake case. A method takes `&self` and the sentence's declared parameters and returns `Option<String>`, defaulting to `None`. A translator overrides what they translate. A misspelled name or a wrong parameter type fails to compile. An entry receives its values unescaped, apart from a nested phrase, which arrives rendered. The entry escapes each value exactly as the English body does: `escape(&escape_control_characters(value))` in marked text, which is a `FatalError`'s sentence, an output method's message, or a hint, and `escape_control_characters(value)` alone in plain text. The question in the prompts' `interaction_unavailable` is the author's marked text already, so it takes `escape_control_characters(value)` alone, which keeps its styles. For a path or URL the English body frames with `nowrap`, the entry uses `nowrap(&escape(&escape_control_characters(value)))` with the public functions from `loomcli_core`. The entry repeats as written what the English body repeats as written, such as an issue's sentence, so a multi-line issue keeps its line breaks.

Generated `loomcli-plugins` phrasebook methods follow each sentence's Cargo feature gates, so a crate that overrides a method must enable the features that expose it.

```rust
struct German;
impl loomcli_core::phrasebooks::Failures for German {
    fn unknown_command(&self, token: &str, _candidates: &[String]) -> Option<String> {
        Some(format!("Unbekannter Befehl „{}“.", loomcli_core::escape_control_characters(token)))
    }
}
let de_core = Phrasebook::new().module(loomcli_core::phrasebooks::failures(German));
app.plugins((localization().language("de", (de_core, de_plugins)),))
```

A module function returns a `PhrasebookModule` of its package. `Phrasebook::module` takes only modules of one package. A sentence's name and parameters are a public trait method, and a module key names a public trait and function. So renaming a sentence or a key, changing a sentence's parameters, or moving a sentence to another module is breaking. A reworded English body is not.

**What takes text.** `MessageText` is plain text, a phrase, or `MessageText::lines(…)`. It converts from `String`, any `&T` where `T: AsRef<str>`, `Phrase`, and `&Phrase`, and `Message` converts from anything that converts into it. `MessageText::english()` answers its English text, with several lines joined by line breaks, and `MessageText::phrase()` the phrase it carries when it is one phrase. The following take `impl Into<MessageText>`:
- `Out`'s lanes, through `Message`
- `Log`'s levels
- the failure classes' message parameter
- `IntoHints`
- `Issue::new`

`LogFields::phrase` adds a field the `-v` line renders. `issue_code` takes `fn(&P) -> MessageText`. A plugin reads `FailureFacts::lines()`, `Issue::phrase()`, and `Phrase::replace_value`.

These stay English:
- a failure's `message()` and an issue's `message`
- log events
- the failure form and failure codes
- records and the manifest
- MCP protocol errors and `structuredContent`

A failed MCP tool call's `content` and `invoke`'s captured `messages` render for a person. `ViewContext::localize(&Phrase)` renders a phrase for a view. Fixed labels become `const` sentences said through `localize`. In `loomcli-testing`, an unstated `ViewValues::localize` returns the English text.

**Text in a view's data.** Where a view's data holds a sentence of Loom's as [English text](../../../docs/core/localization.md#translated-text-in-a-views-data), `localized_text` answers it in the run's language:

```rust
pub struct TextPhrases { /* private */ } // Clone + Debug + Default + Eq + FromIterator<Phrase>
pub trait PhrasedData {
    fn text_phrases(&self) -> &TextPhrases;
}
pub fn localized_text(
    data: &(impl PhrasedData + ?Sized),
    text: &str,
    context: &ViewContext,
) -> String;
```

```rust
override_view(
    service_status(),
    View::new(|result: &ServiceStatusResult, context: &ViewContext| {
        let status = &result.status;
        let note = |note: &String| {
            let said = localized_text(status, note, context);
            format!("{}\n", context.style.escape(&escape_control_characters(&said)))
        };
        status.notes.iter().map(note).collect::<String>()
    }),
)
```

- **Where the phrases live.** A data type holds a `TextPhrases` in a private field marked `#[serde(skip)]`, and implements `PhrasedData` to lend it. Its public fields stay `String` and `Vec<String>`, so its JSON holds the English text and no other member. `TextPhrases` compares equal to any other, so equality derived on the data compares the public fields alone. A plugin of an application's own holds one the same way.
- **What it answers.** The first of the data's phrases whose English text equals `text`, rendered in the run's language, and `text` itself when none does. A caller passes the string it is about to print, one note at a time, and escapes the answer as it would the string.
- **Copies.** A clone keeps its phrases, and a list in it may be filtered, reordered, or added to, because each string finds its phrase by its text. A [view a hook attaches](#8-the-plugin-contract) reads the result as JSON, which holds no phrase, so it prints English.
- **Which data has them.** `ServiceInstall`, `ServiceStatus`, `SkillStatus`, `AgentHookStatus`, and the prompts' `AnsweredLine`, for a confirm question's answer. The rows of `skills status` and `hooks status` render through the declared row views `skills::views::skill_status()` and `agent_hooks::views::agent_hook_status()`, so an application replaces them with `override_view` and receives the typed row.
- **The prompts.** `AnsweredLine::answer` is the one prompt text a view passes to `localized_text`. For a confirm question it holds the English `yes` or `no`, which a view may compare. An `AnsweredLine` an application builds holds no phrase. The `issue` of `TypedFrame`, `EditorFrame`, and `ListFrame`, `QuestionLine::Issue`, and the hint of `QuestionLine::Refine` are already in the run's language, so a view prints them as they are. When a list's issue holds two sentences, the question says them through `issue_sentences` and renders that phrase before it builds the frame or the line.

An `Issue` keeps its own phrase, which `Issue::phrase()` reads.

**The locale.** `Host::locale` is the canonical BCP 47 tag that `resolve_locale(&Env)` gives at entry. It comes from the first non-empty `LC_ALL`, `LC_MESSAGES`, or `LANG`, under the reference's rules for `C`, `POSIX`, modifiers, and codesets. A hand-written parser canonicalizes it with CLDR alias data captured from the reference runtime's CLDR version, so `iw_IL` reads `he-IL`. A refused tag reads `en`. `ProcessHandle::locale()` (default `None`), `ProcessFields`, and `MockFields` supply one under the same rule, and an empty value defers to the environment. The run's language is the tag's first subtag.

**Installing.** `Plugin::phrasebooks(language, books)` takes one phrasebook or a tuple. A repeated language appends. The first phrasebook that holds a sentence wins, then installation order. `loomcli_plugins::localization::localization()` (feature `localization`) takes `.language(tag, books)`. A key that is not a canonical language subtag is `@loomcli/core/phrasebook-language`, whose sentence names the canonical form, such as `he` for `iw`.

**The voice test.** `loomcli-voice` is unpublished and lives at `rust/tools/voice`. It reads a crate's `src` with `syn` and runs the banned words, escaping, outside text, gathering, and registry checks against [the Rust message conventions](../../AGENTS.md#conventions). Each crate's `tests/message_voice.rs` pins its exceptions per check, file, and site, and a pin that matches nothing fails. The escaping check requires the full escape of a value in every sentence but those the test lists as plain text in `VoiceSinks::plain`, each with its reason. The attribute holds export shape and message import.

## Naming differences

| Reference | Rust | Why |
| --- | --- | --- |
| `override(key, view)` | `override_view(key, view)` | `override` is a reserved keyword. |
| `ApplicationOptions.views` | `Application::overrides` | `views()` is the result-view call on the same type. |
| `MiddlewareContext.view` setter | `select_view(name)` | Rust has no property setter. |
| `box()` pack view | `boxed()` in module `boxed` | `box` is a reserved keyword. |
| `new DeclarationError(sentence)` | `DeclarationError::sentence_only(sentence)` | One constructor per arity. |
| `new InternalError(message, cause)` | `InternalError::message_only(message, cause)` | One constructor per arity. |
| `failure` class key | `failure::<F>()` | A class is a type, so its key is a value made from the type. |
| `globalOption`, `oneRequired`, … | `global_option`, `one_required`, … | Rust casing. |

## Reference page map

| `docs/core` page | Placed in |
| --- | --- |
| `README.md` | this page |
| `application.md` | §1 Application, §9 |
| `commands.md` | §1, §2 globals, §9 routing |
| `options.md` | §1 Options, Option sets, A one-way requirement, Arguments, rules, §2 Typed option sets |
| `input-sources.md` | §1 Input sources, §8 source slot, §9 step 11 |
| `validation.md` | §3 |
| `declaration-faults.md` | §1 rules table, §6 declaration faults and defects |
| `diagnostics.md` | §6, `diagnostics::rules` |
| `invocation.md` | §4, §9 entry points |
| `graph-inspection.md` | §7 |
| `host.md` | §10 |
| `interaction.md` | §1 (`required_when_non_interactive`), §3 linked inputs, §4 `interactive`, §9 step 12 |
| `color.md` | §1 marks, §9 step 3, style re-export |
| `verbosity.md` | §1 marks, §5 lanes, §9 step 6 |
| `background.md` | §1 marks, §9 step 3, §10 `HostTerminal`, raw mode |
| `signals.md` | §10 signals and shutdown |
| `output.md` | §5 |
| `views.md` | §5 views and registry |
| `results.md` | §5 results |
| `styles.md` | §12 style re-export (owned by `loomcli-style`) |
| `logging.md` | §5 logging, §8 `on_log` |
| `failures.md` | §6 |
| `failure-views.md` | §6 failure views and encoders |
| `plugin-contract.md` | §8 |
| `middleware.md` | §8 middleware |
| `providers.md` | §8 providers |
| `lifecycle-hooks.md` | §8 hooks |
| `extensions.md` | §8 extensions |
| `release-facts.md` | §11 |
| `installation-record.md` | §11 (`installation`, `application_directory`); the record's writer is the installer script that `loom init` renders, which is not in this tree |
| `localization.md` | §14 |
| `architecture.md` | §1 authoring, §7 graph, §8 plugins, §9 invocation |
