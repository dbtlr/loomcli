---
description: The Loom CLI domain model. Canonical names for the concepts an Application, its Commands, inputs, invocation phases, output, and failures are built from, with the synonyms to avoid.
binds: mixed
---

# Loom CLI Glossary

Loom CLI is a framework for defining a typed command application once and serving human operators, agents, and automation from that one definition. This glossary names the concepts the definition is built from. Use these names in code, documentation, diagnostics, and reviews, and challenge language that drifts from them.

## People

**Author**:
The developer who builds and ships an application with Loom. The author owns the application's code and every value that code creates, and Loom trusts it.
_Avoid_: User, developer (for the role)

**Operator**:
The person or agent who runs a built application and cannot change its code. Every operator message Loom ships is addressed to the operator.
_Avoid_: User, end user

**Reach**:
Who can supply a value or set off a behavior: an operator through what Loom ships, only the author's own code, or only a construction built to break the code. Reach sets how deeply Loom specifies, tests, and reviews the behavior.
_Avoid_: Attack surface, threat model, exposure

## Authoring

**Lesson**:
A runnable example that teaches an author one technique through code they can read, run and change. [Package fixtures and shared cases](../AGENTS.md#lessons-and-acceptance-evidence) carry the evidence for Loom behavior.

**Application**:
The declaration that brings together the root Command, application-wide settings, global options, plugins and view overrides. An author can run or inspect the assembled Application.
_Avoid_: Program, CLI object, app root

**Command**:
A standalone typed declaration value with a canonical name, its arguments, its local options, its aliases, its children, at most one stdin target, and at most one action. A Command is not defined by its place in a path; it carries everything it needs as a value.
_Avoid_: Subcommand (in the model; operator diagnostics may still say "subcommand"), verb, handler

**Root Command**:
The unnamed Command an Application owns. It is the entry point of routing and follows every Command rule except naming, aliasing, and the hidden and deprecated facts, which it never carries.
_Avoid_: Main command, default command

**Child** and **Parent**:
A Command attached under another Command by a `command()` call, and the Command it is attached to. A Command value is a child at one point in one Application's graph, and a Command path may reach any depth below the root.

**Attach**:
The operation that places a finished Command under a parent: `command()` on a Command or on the Application, or a plugin's `commands` list, which the Application constructor attaches to the root. An attached Command is final, so attach checks it as a finished Command and against its new siblings. When a subtree joins an Application, the Application checks it once against its globals, its plugins, and the nodes it already holds.
_Avoid_: Mount, register, add

**Group**:
A Command that has children and registers no action. Routing passes through a group to one of its children and never dispatches the group itself. A group declares no arguments, stdin, or passthrough mode, because it has no action to receive them.
_Avoid_: Namespace, container command, folder

**Declaration**:
The immutable value an authoring call returns. Each authoring call returns a new declaration and leaves its receiver unchanged, so the value a call returns is the only one that holds the call's effect.
_Avoid_: Builder, definition object, config

**Authoring call**:
One of the calls that produce a new declaration: `argument()`, `option()`, `options()`, `globalOption()`, `exclusive()`, `oneRequired()`, `requiredTogether()`, `requires()`, `stdin()`, `alias()`, `visibleAlias()`, `result()`, `rows()`, `views()`, `command()`, `action()`, and `extend()`. The set a declaration still offers is part of its type, so the calling order is a compile-time rule for an author; a plugin's lifecycle hook makes the same calls, with `attachOptions()` in place of `options()` and their types erased, and the closures `action()` applies do not bind it.
_Avoid_: Builder method, chain step

**Action**:
The handler a Command registers after its inputs, aliases, and children, which receives the parsed and validated invocation and performs the work. An action is lazy by definition: registering it runs nothing, and core calls it only when routing selects its Command and the invocation reaches dispatch. A Command has at most one action, and registering it closes input, alias, child, and action declarations for the author. Command-targeted extension configuration and a result's `views()` remain open, and a plugin's lifecycle hook is exempt from the closure.
_Avoid_: Handler, run function, executor

**Action context**:
The single object an action receives, carrying its validated inputs, the supplied record as `supplied`, the interaction decision as `interactive`, any stdin-only input as `stdin`, the passthrough tokens on a Command that declares passthrough, the output channel, the host, the signal, `cancel`, which aborts the signal, the style, the graph, the routed Command, `invoke`, which runs another Command of the same graph by name, `log`, which records log events, and `provided`, which holds the provided values of the providers its Command opts in to.
_Avoid_: Invocation object, props, request (which is what a middleware reads)

**Global options**:
The options accepted on every Command: those the Application declares through `globalOption()` and those a plugin declares under its definition's `options`, one kind with one configuration whoever declares them. Their validated values reach every action and every middleware; Application registration supplies their types, a plugin's included, to independently authored Commands. A global option declares no presence rule, neither `required` nor `validateOmitted`, so its omission is always plain absence; a Command that needs the value checks for it.
_Avoid_: Root options, inherited options, common flags, plugin option (for a plugin's global option)

**Application environment**:
The shallow type information extracted before Command composition: global output types and the installed plugin tuple. It excludes the Command graph and root-local inputs.
_Avoid_: Runtime context, global singleton

**Application registration**:
The Application-owned `Register` module augmentation that supplies its environment to one TypeScript compilation context under `environment`, and, under `paths`, the completed Application's Command paths, which an action's `invoke` reads.
_Avoid_: Command wiring, plugin installation

**Command paths**:
The type-level map each Command and the Application carry of the Commands below them: at each level, each child's entry under its canonical name, with the value an invocation by name may supply for each of its arguments and local options, and, at the root, for each global option, a plugin's included. `invoke` reads it to check a literal path and type its values; a path deeper than four Commands and a level no type names read dynamically. Where a literal path is checked against canonical names, an alias in it is a compile error, so a caller passes an alias path as `readonly string[]` and routing resolves it at run time; an unknown root name on an Application with a plugin already reads dynamically.
_Avoid_: Route table, command map, path registry

## Inputs

**Argument**:
A positional input a Command binds from plain words in declaration order. A scalar argument binds one token; a variadic argument takes the tokens the other arguments leave, and only required scalar arguments that are not content arguments follow it, filling from the end of the line.
_Avoid_: Positional, operand, parameter

**Option**:
A named input that normally has a hyphen spelling. An author can [turn off CLI input](core/options.md#options-supplied-by-the-host) and keep the name for direct calls and host bindings. An option can be a string, content, Boolean or counted option. String options consume values, content options consume paths, Boolean options report their spelling's value, and counted options report how often they were supplied.
_Avoid_: Flag, switch, parameter

**Content input**:
A native argument or local option whose supplied values name file sources and whose action values are lazy content handles. A content input may be scalar or a collection, and may be its Command's stdin target.
_Avoid_: File validator, file-or-stdin validator, content validator, document option

**Content**:
A lazy handle for one readable file source or stdin, with its kind, name, file path when present, and text and stream reads. File reads open afresh, while stdin handles share one stream at its current position.
_Avoid_: File contents, payload, input stream (for the handle), buffered document

**Stdin target**:
The one input on a Command that claims available nonterminal stdin: a content input carrying `stdin: true`, or a stdin-only input. An option with CLI input off reserves its claim without reading stdin. Otherwise the target places stdin among a content collection's sources, fills an absent scalar content input, or exposes stdin separately.
_Avoid_: Stdin owner, stdin binding, pipe input

**Stdin-only input**:
A Command input declared through `stdin()` that consumes no command-line word and exposes its content handle separately as `stdin`. It is the Command's stdin target and may require a source or permit absence.
_Avoid_: Stdin argument, stdin option, stream parameter

**Local option**:
An option declared on one Command, by its author or by a plugin, whose value reaches that Command's action and the request a middleware reads. A plugin's local option is an attached option. An author's option is in the action's types; an attached option is present in the value at run time and absent from those types, and a middleware reads either untyped. Local options never inherit along a path, so an author's option on a group reaches no action, and routing reads it there as a parent's own option; an attached option on a group reaches its plugin's middleware alone.
_Avoid_: Command option, scoped option

**Attached option**:
A local option a plugin puts on a Command, through its `onCommandAttach` hook or its `localOptions`. It is the plugin's own option, as its global options are: its middleware reads it under `ownOptions`, and every rule for a hook-declared option holds for it whichever way it was attached.
_Avoid_: Injected option, plugin option (for an attached option)

**Plugin's own option**:
An option a plugin contributes: a global option it declares, an attached option, or an option its own Commands declare. The plugin's code reads it by its declared name whatever an option edit named it.
_Avoid_: Private option, internal option, own option (for a Command's local option, whoever contributed it)

**Declared name**:
The exact string an argument or option is declared under, which is the key its action reads. An option's own long spelling, when it has one, is the declared name verbatim; each of its aliases adds another long spelling. An [option edit](#inputs) can give an option of a set, or one a plugin contributes, another name, its public name, which is then its key and its long spelling.
_Avoid_: Key (when the spelling is meant), label

**Public name**:
The name an option has on a Command once every option edit has applied: its declared name unless an edit renamed it. The action, `inspect()`, every projection, an invocation by name, and what an operator reads use the public name, and its long spelling follows it when it has one. A declaration fault about a plugin's option names the declared name too. The plugin that contributed the option still reads it by its declared name, in its middleware, its Commands' actions, and the rest of [its own code](core/plugin-contract.md#a-plugins-own-names), so an application's rename never changes the plugin's code. A reference that says an application's code or a caller names an option by its declared name means the public name wherever the two differ.
_Avoid_: Effective name, final name, alias (a rename keeps no old spelling)

**Option edit**:
A change an application or a set's user makes to an option someone else declared, through `withOptions()` on an Option set or an installed plugin, keyed by the option's declared name. It states the option's name, whether it accepts CLI input, its short spelling, its aliases, its visible aliases, or extension values, and leaves everything else about the option as declared. An edit can also remove the option. It returns a new value and leaves the receiver as it was.
_Avoid_: Override (a view's replacement), option setting, remap (an unknown-option hook's claim)

**Removed option**:
An option that an option edit took out of an application or an option set. Nothing supplies it, and its name, spellings, and bindings are free for another option. The code of the plugin that declared it reads it as omitted. An option without CLI input is a different thing: the host still supplies it.
_Avoid_: Disabled option, hidden option (which still parses), excluded option (which one call leaves out)

**Spelling**:
A token form the parser accepts for an option: the long form, the short form, an alias's long form, or a generated negative form. Diagnostics about supplied input name the spelling; diagnostics about a declaration name the option by its public name.
_Avoid_: Flag name, syntax, alias (for the long form the declared name derives)

**Reported spelling**:
The one spelling every validation diagnostic and reported problem names an option by, whichever spelling the operator typed: its long form, else the negative form a negative-only Boolean option publishes, and otherwise its short form, which a short-only option alone publishes. An option without CLI input reports its public name. An alias is never the reported spelling. A parser fault names the spelling typed instead. An invocation by name types no spelling, so there every problem names the option by its public name.
_Avoid_: Display name, canonical spelling

**Short alias**:
The one-letter spelling of an option, such as `-h` for `--help`. An option’s [visible aliases](core/options.md#visible-option-aliases) are additional long spellings.
_Avoid_: Short flag, shorthand

**Short group**:
One option word that combines short aliases after a single hyphen, such as `-tm words`, read under the POSIX `getopt` rule: a Boolean letter is set and the walk continues, a counted letter adds one and the walk continues, and a value letter ends the group and takes the rest of the word, after one leading `=`, as its value; when nothing remains it takes the next word, or supplies its implied value when it declares one. Its letters may belong to any option the routed Command's table holds, global or local.
_Avoid_: Bundled flags, cluster, stacked options

**Option word** and **Plain word**:
An option word is a word the parser reads as options: `--` followed by at least one character, or `-` followed by an ASCII letter. Every other word is a plain word, which names a Command or is a value or an argument, so `-`, `-5`, and `-.5` are plain words. A separate word is the value of a string option that declares no implied value, unless it is an option word or the bare `--`.
_Avoid_: Flag token, hyphen token (for the class), negative number (as a grammar rule)

**Value class**:
The way an option reads words: a Boolean option, a counted option, a string option with an implied value, a string option that takes a separate value, and, for each [arity](#inputs) count, a string option that takes that many separate words. A native content option shares the separate-value class, and a parent's own option typed before a child's name binds to the child's option of that spelling only when both share one value class, the same arity count included.
_Avoid_: Option shape, value kind

**Command table**:
The one spelling table graph build gives each Command after the lifecycle hooks have run: the accepted CLI spellings of local and global options, each entry referencing its one declaration. An option without CLI input stays on the graph and has no entry in this table. The routed Command's words are read against it.
_Avoid_: Globals table, merged options, copied globals

**Polarity**:
The Boolean option setting that selects which long forms exist and what an absent option means: `positive`, `negative`, or `both`.
_Avoid_: Negation mode, inverse flag

**Option group**:
A declared relationship among a Command's local options, or among an Option set's members, which `options(set)` declares on the Command: at most one supplied, at least one supplied, all supplied together, or a one-way requirement, under which supplying one option requires others while the others alone are accepted. A requirement is triggered and satisfied by a supplied option, never by a default, and it never sets a value. In an exclusive group, a member claims the group when a tier supplies it, unless it is a Boolean supplied at its absent value, such as `--no-yaml` on a `both` option; the highest input tier that claims a member wins, a member a lower tier claimed is withdrawn before validation, and only members one tier claimed conflict. It is distinct from a routing Group and a help Section.
_Avoid_: Flag group, validation group, constraint, implication, dependency

**Option set**:
An immutable value `optionSet()` builds from a record of option name to option settings, each checked as `option()` checks it, and that may carry option groups over its own members. `options(set)` declares its options, then its groups, on a Command or the root exactly as one-by-one calls would, so no projection can tell the two apart. Applying a set to a parent gives its children nothing: each Command that shares the options applies the set itself. A plugin can also attach a set to Commands it did not write, through `localOptions` or its `onCommandAttach` hook. One option's shared settings are a Settings constant instead.
_Avoid_: Option bundle, mixin, shared options (for the value), persistent options, option preset

**Settings constant**:
One option's settings, the object `option()` takes, kept in one constant typed with `satisfies` and a config type such as `ContentOption`, which each Command that shares the option passes to `option()` under the name it reads. It is the form for one shared option; an Option set is the form for several, and for the groups over them.
_Avoid_: Configuration constant, option preset, shared config

**Multiple option**:
A string or content option that collects every occurrence into one array instead of rejecting the second. An omitted string option with no default receives `[]` and calls no per-value validator, while a content option holds assembled sources, including stdin when claimed.
_Avoid_: Repeatable flag, array option, list option

**Arity**:
The fixed number of words, 2 or more, that one occurrence of a string option takes, declared as `arity`. The words are the separate words after the spelling, never an attached value, and the action reads them as a tuple, one validator output per word, or a list of tuples on a multiple option.
_Avoid_: Number of arguments, nargs, value count

**Last-wins option**:
A scalar string option, an arity option included, that declares `lastWins: true`, so a later occurrence on the command line, across every accepted spelling, replaces an earlier one instead of failing as a repeat. Only the last occurrence's value reaches the validator, and a replaced value is dropped unread. A declared implied value is no occurrence's value: it validates with the declaration, before any word is read, whether or not an occurrence uses it. Every occurrence still takes its words and raises every fault but the repeat, and the setting changes neither the option's value class nor the precedence of its input sources.
_Avoid_: Overridable option, override flag, repeatable option (for a scalar)

**Counted option**:
An option that takes no value and reads, as a number, how many times it was supplied across every spelling, so `-vvv` reads 3 and an option nothing supplied reads 0. Repeating it is never a fault.
_Avoid_: Verbosity flag, counter, incrementing flag

**Control option**:
An option that controls the invocation rather than feeding the Command's work, such as `--help`, `--version`, `--manifest`, or `--format`. The declarer marks it with `control`, core never reads the mark, and a projection that lists what a Command needs, such as the MCP tool listing, leaves it out.
_Avoid_: Meta option, system option, framework option, takeover option (for the mark)

**Default**:
The value a declaration supplies for an omitted optional input: one no token supplied and, for an option, no input source filled. A default is stated in the validator's input type, an array of such values for a multiple option or a variadic argument, and passes through the validator like a supplied value. The value the author declared is the value the graph publishes and the validator receives, nested as deep as the author writes it, and each invocation receives its own copy of an array default.

**Implied value**:
The value a string option takes when its spelling is supplied bare, with nothing attached. An explicit value is attached to the spelling, because a bare spelling never takes the next word; a default, by contrast, fills an option nothing supplied. Like a default, it passes through the option's validator before any token is read.
_Avoid_: Optional argument, flag value, const value

**Input-source stage**:
The invocation phase between local parsing and validation that fills each unfilled option from the prepared environment and then the configuration source, under the fixed precedence argv, environment, configuration, default. A filled value is supplied in every sense, except a member of an exclusive option group that a lower tier filled beside a sibling a higher tier supplied, which core withdraws before validation. Nothing downstream can tell which tier supplied a value; only core's failure messages name the source. The supplied record tells an action whether a value was supplied, never by which tier.
_Avoid_: Config merge, fallback chain, value resolution

**Environment preparation**:
The phase after graph build and before declared values or inputs validate, in which installed environment hooks contribute missing variables. It preserves existing values and applies the process boundary independently of input-source precedence.
_Avoid_: Input-source tier (for preparation), dotenv stage

**Prepared environment**:
The run's captured environment after installed environment hooks add missing variables, shared by downstream validation, sources, middleware, actions, logging, and failure reports.
_Avoid_: Dotenv environment, merged config

**Environment binding**:
The variable, or the ordered list of variables, an option names with `env` on its declaration, from which the input-source stage fills the option when argv does not supply it. With a list, the first name holding a non-empty value supplies it, and an empty variable is unset, unless a string option's binding declares `envAllowEmpty: true`, under which the first name the environment defines supplies it, an empty value included. Binding is explicit only, an argument never binds, and within one invocation's scope a variable binds one option. A multiple option binds only beside `envDelimiter`, the string its author declares to separate the items, and the value splits at each delimiter into the list, keeping empty items. Host conventions such as `NO_COLOR` are rendering policy and not bindings.
_Avoid_: Env var option, env fallback, auto env

**Validator**:
The Standard Schema object an ordinary value input declares through `validate`: a catalog validator, one built with `createValidator`, a validator pipe, or a schema library's value such as a Zod schema, which core cannot tell apart. It receives one value of its input type, a supplied string, a default, or `undefined` under `validateOmitted`, and on a multiple option or a variadic argument each value in turn; it decides acceptance, and determines the action's value type. Native content inputs declare no validator. "Validate" names the action and "validator" the object; "schema" names a description of validation, such as an input schema.
_Avoid_: Schema (for the object), parser, type guard

**Validator catalog**:
The validators `@loomcli/validators` ships as factories, each built with `createValidator`, so an author covers a common input shape without a schema library. A factory earns its slot by covering a shape a command-line author would otherwise need a schema library for.
_Avoid_: Built-in validators, core validators

**Validator pipe**:
The validator `pipe(first, ...steps)` returns: it runs `first`, any validator, on what core hands the input, then each step, a validator or a parse function, on the value the stage before it accepted, and the first rejection ends the pipe with that stage's issues; `first` and the steps are its stages. Its input type is `first`'s, its output type is the last step's, and it publishes exactly the input schema `first` publishes.
_Avoid_: Pipe (alone, which names stdin and stdout), chain, composed validator

**Validator layout**:
One POSIX strftime layout a `date`, `dateTime`, or `time` validator reads beside its default grammar, such as `'%d/%m/%Y'`, built of directives that read numbers, an offset, or `AM` and `PM`, never a month or day name. A validator tries its default grammar, then each layout in the declared order, and the first that reads a token wins. Its written form, such as `DD/MM/YYYY`, is how a message names it. It is not a help layout, the arrangement of a help page, nor a skills folder's layout.
_Avoid_: Format (for the layout), pattern, date format

**Validation context**:
The facts core attaches to every validator call it makes: the phase, the input's identity, the routed path, the passthrough tokens, empty on a Command without passthrough, the raw supplied values, tokens and the values input sources filled alike, and the host. A validator reads it to decide rules that depend on the invocation.
_Avoid_: Schema options, environment

**Supplied record**:
The raw value of every input some tier supplied in one invocation, keyed by the name its reader knows the input by: the public name, or the declared name for a plugin's own option in that plugin's code. An input that was omitted or left to its declared default reads `undefined`, or `[]` for a multiple option or a variadic argument. Validators read it in the validation context and the action reads it as `supplied`; it says whether a value was supplied, never which tier supplied it.
_Avoid_: Provenance, raw options, source map

**Conditional requiredness**:
The presence rule `required: 'non-interactive'` on a local string option, single or multiple, or a string argument, scalar or variadic: the input is required when the run's interaction decision is off and optional when it is on, so the action can ask for it. Such an argument sits after every `required: true` argument and before every optional one in the argument order, up to and including a variadic argument.
_Avoid_: Soft required, required unless prompted

**Passthrough**:
The mode a Command with an action declares, under which every token after the first bare `--` reaches its action unchanged as `passthrough`, fills no argument, and is never parsed, validated, or transformed by core. On a Command without it, those tokens are plain words that fill its arguments.
_Avoid_: Rest arguments, trailing arguments, raw args

## Names and routing

**Canonical name**:
The one name a Command is declared with. Every routed path, diagnostic, candidate list, and inspection report uses it, whichever token the operator typed.
_Avoid_: Primary name, display name, real name

**Portable name**:
The one rule for every name an operator types as a command at a shell prompt: the application name, every Command name, and every Command alias. It holds characters from the POSIX portable filename set, `A-Z`, `a-z`, `0-9`, `.`, `_`, and `-`, and starts with neither `-`, which reads as an option, nor `.`, which a shell hides. An argument or option name, and an option's alias, follows the declared-name rule instead: nonempty, not starting with `-`, and without whitespace or `=`. A view name follows that rule and is not integer-like.
_Avoid_: Safe name, shell-safe name, identifier

**Alias**:
A synonym for a Command or an option. An unadvertised alias is another name for a common mistype, an inference, or a former name, so a guessed or retired spelling still succeeds; a visible alias is a short form or a second name the author wants operators to learn. A Command's alias routes to that Command, and every canonical name and alias under one parent shares one set of names that must not repeat. An option's alias is one more long spelling of that option, in the table its other spellings share. An alias is unadvertised unless the author declares it a visible alias. An alias of either kind is never a second member of the graph, not an option's short alias, and not a hidden member.
_Avoid_: Hidden alias, alternate command, shortcut

**Visible alias**:
An alias the author declares with `visibleAlias()` on a Command or `visibleAliases` on an option, which the listings show beside its member's canonical name: a fact on the member's row in help and the man page, a line on a Command's own page, a word completion offers where the canonical name does not match, and the `aliases` field of the member's manifest entry. It is an alias in every other respect, and every routed path, diagnostic, candidate list, and usage line still names the canonical name.
_Avoid_: Advertised alias, public alias, second name

**Hidden Command**:
A full Command kept off every listing. It routes, runs, and has its own help page; only the listings omit it. A hidden option follows the same rule: it parses as any other option and no listing shows it.
_Avoid_: Secret command, unlisted command, alias (for this concept)

**Deprecated member**:
A Command or option the application still accepts but no longer advertises as the way to do its job. It carries a one-line migration message that every page that includes it shows beside it; a member that is also hidden appears in none. A candidate list leaves it out, as the [Candidates](#names-and-routing) entry states.
_Avoid_: Legacy, obsolete, retired

**Route** and **Routed path**:
The descent from the root through child names or aliases to the selected Command, and the list of canonical names that records it. The root's path is empty.
_Avoid_: Command chain, breadcrumb

**Candidates**:
The canonical child names a routing failure offers, in authoring order. An alias, a hidden Command, or a deprecated Command never appears among them.
_Avoid_: Suggestions, available commands

## Compilation and invocation

**Command graph**:
The immutable tree core assembles from an Application’s declarations and plugin contributions. [Execution and projections](core/architecture.md#what-belongs-on-the-graph) share its facts.
_Avoid_: Command tree, AST, registry, model (unqualified)

**Graph build**:
Assembly of an Application’s declarations and plugin contributions into a Command graph. See [graph reuse](core/graph-inspection.md#reusing-the-built-graph) for the lifetime of a successful build and [assembly checks](core/graph-inspection.md#checking-the-declarations) for a fresh build.
_Avoid_: Compilation, registration, setup

**Inspection**:
Reading the built Command graph through `inspect()` without running an action or validating defaults against the host.
_Avoid_: Introspection, reflection, dump

**Interaction decision**:
The one verdict per run, computed before validation, on whether the run may ask the operator questions: on only when stdin and stderr are terminals, the run is not under CI, and the interaction mark does not turn it off. Conditional requiredness and every question read the same verdict.
_Avoid_: TTY check, interactive mode, host.interactive

**Interaction mark**:
The `interaction: true` fact on the one Boolean global option whose value states the application's intent to ask questions. It can turn the interaction decision off and never on.
_Avoid_: No-input flag (for the mark), interactive option

**Terminal need**:
The fact a Command declares through `needsTerminal()`, and `inspect()` publishes as `needsTerminal`: its action runs only when stdin and stderr are terminals and the run is not under CI, the terminal half of the interaction decision, whatever the interaction mark reads. Without a terminal, and always by name, the run fails before the action with `TerminalUnavailableError`, and the MCP plugin never serves such a Command as a tool.
_Avoid_: Interactive Command, TTY-only Command, terminal Command

**Color choice**:
The operator's color setting for one run: the last spelling of the color-marked option among argv's words before the first bare `--`, read right after host capture so everything the run prints after capture follows it. A positive spelling turns color on and a negative one turns it off, over `NO_COLOR`, `FORCE_COLOR`, and the declared rendering policy, and modifiers and hyperlinks keep their own policy.
_Avoid_: Color lane, color mode, color flag (for the choice)

**Color mark**:
The `color: true` fact on the one Boolean global option whose spellings carry the operator's color choice. The marked option binds no variable and no configuration key, because the environment speaks for color only through `NO_COLOR` and `FORCE_COLOR`.
_Avoid_: No-color flag (for the mark), color option

**Verbosity**:
The run's one setting of which lanes write and which log events core shows as log lines, settled right after graph build from argv with the parser's own word reader: the verbose-marked option's occurrences, read as 2 above 2, less the quiet-marked option's, read as 1 above 1. At 0, the default, `info`, `success`, `warn`, and `error` write and no log line shows; -1 hides `info` and `success`; 1 shows each log event at `debug` and above as a log line, and 2 adds `trace`. `print`, rendered output, `draw`, results, warnings, errors, failures, and the incomplete-result line write at every verbosity, and a failure event never shows as a log line. An invocation by name settles its own from the values it lowers, and its log lines follow the outermost run's.
_Avoid_: Log level (a log level belongs to a log event), detail level, verbose mode, quiet mode

**Verbose mark**:
The `verbose: true` fact on the one counted global option whose occurrences raise the verbosity. The marked option binds no variable and no configuration key, because the verbosity settles before the environment and configuration are read.
_Avoid_: Verbosity flag (for the mark), verbose option

**Quiet mark**:
The `quiet: true` fact on the one counted global option whose occurrence lowers the verbosity by one step, which hides `info` and `success`; a further occurrence adds nothing. It binds no variable and no configuration key, as the verbose mark does.
_Avoid_: Silent flag, quiet option (for the mark)

**Background**:
The run's terminal background, `dark`, `light`, or `undefined` when no source knows it, which core settles once per run, right after the color choice and before environment preparation, from the first source that answers: the operator's background choice, the author's `rendering.background`, a background the run's process handle states, and then, only when a theme entry is adaptive or an option carries the background mark, `undefined` when stdin, stdout, or stderr is not a terminal or the run's color is off, dark when `TERM` is `linux`, a query to the terminal, `COLORFGBG`, and otherwise `undefined`. An adaptive style resolves against it, taking its dark side when it is `undefined`, and the host and every view context read it. An invocation by name reads `undefined`.
_Avoid_: Theme mode, color scheme, appearance, dark mode (for the fact)

**Background choice**:
The operator's background for one run: the last occurrence of the background-marked option among argv's words before the first bare `--` whose value is `dark` or `light`, read right after host capture beside the color choice. It comes before every other source of the background.
_Avoid_: Background flag, theme switch

**Background mark**:
The `background: true` fact on the one string global option whose value carries the operator's background choice. The marked option takes argv as its one source, so it binds no variable or configuration key and declares no default, implied value, or short alias.
_Avoid_: Background option (for the mark), theme option

**Plain switch**:
The run's one setting that turns off all redrawing, so the screen is only ever appended to. It is on when a word of argv before the first bare `--` is a spelling of the plain-marked option, read right after host capture, or when `ACCESSIBLE` is set and not empty, which core reads in every application, and nothing turns it off. With it on, a terminal destination neither moves its cursor nor redraws in place, as under `TERM=dumb`: no live region draws, an input region included, a streamed message is written a line at a time, and a question asks line by line. Messages, color, verbosity, and the interaction decision are untouched.
_Avoid_: Accessible mode, plain mode, screen-reader mode, no-redraw flag (for the switch)

**Plain mark**:
The `plain: true` fact on the one Boolean global option whose spellings turn the plain switch on. The marked option takes its positive spelling alone, because nothing turns the switch off, and binds no variable or configuration key, because argv is its one source and `ACCESSIBLE` is the environment's word for the switch.
_Avoid_: Plain flag (for the mark), accessible option

**Invocation**:
One `run()` or `invoke()` call: host capture, graph build or the reuse of the graph its Application already built, routing, parsing the routed Command's words, the input-source stage, validation, the middleware chain, the action, and the exit status. An action's `invoke()` captures no host and builds no graph: it takes its host fields and its graph from its own run, with an optional per-call time zone.
_Avoid_: Execution, call, request

**Invocation by name**:
A call to a Command by path with values keyed by declared name. The caller receives captured output, messages and a structured outcome. See [invocation by name](core/invocation.md#invocation-by-name) for how it differs from an argv run.
_Avoid_: Programmatic run, child run, sub-invocation, tool call (for the invocation)

**Excluded option**:
An option an invocation by name leaves out of its run through `invoke`'s `exclude`. No tier supplies it, so a variable or a configuration key bound to it is a value no input reads, and it takes its declared default. The exclusion lasts for the one call, so help, the manifest, completion, and a command line still read the option. The MCP plugin excludes an option whose `mcpInput` value is `{ exclude: true }` from every tool and every tool call.
_Avoid_: Omitted option (every excluded option is omitted, but an omitted one need not be excluded), hidden option (hidden keeps it off the listings), ignored option

**Request**:
The read-only snapshot of the routed Command's validated argument, local option, stdin-only input, and passthrough values that middleware reads through `request`. Global options are separate, and the request is `null` while core holds a fault or the routed Command is a group.
_Avoid_: Parsed invocation, parsed input, raw input (which is the pre-validation form)

**Dispatch boundary**:
The point the middleware chain reaches when it continues past its last middleware: core raises the fault it held, or checks the view and media type a middleware assigned, reads the selected view, builds the providers the routed Command opted in to, and dispatches the action. A middleware that returns without calling `next()` never reaches it; one that catches the fault it raises and returns reaches it and still takes the run over, because the action never dispatched.
_Avoid_: Terminal step, end of chain, action phase

**Routing**:
The invocation phase that reads words from the root downward and selects the Command whose table reads the remaining words. A plain word that is exactly a child's name or alias descends; a plain word that names no child ends routing as the Command's first argument when the Command declares one, and, at a Command with children that declares none, is an unknown-command error, which core holds. Core preserves the remaining words unchanged. Middleware can read declared options up to the first bare `--`. An option word is read against the global options and, at a Command with children, that Command's own options, which bind to the Command routing finally reaches, and one none of those declares stops routing at the Command reached. Core once read the global options in a separate pre-scan before routing; the term is retired.
_Avoid_: Dispatch (for selection), resolution, matching, pre-scan

**Unknown-option hook**:
A synchronous plugin hook that can claim one otherwise unknown long spelling on the routed Command and supply replacement option words during local parsing.

**Misplaced option**:
An option word that belongs to other Commands than the routed one: a visible Command below it takes the option, or the routed Command does not take an option that a Command above it declares and core can name a Command that does. With no Command to name, it is an unknown option. A parent's own option that the routed Command declares with another value class is misplaced too. It is held as `MisplacedOptionError`, whose sentence names the Commands that [take the option](core/commands.md#an-option-the-routed-command-does-not-take).
_Avoid_: Early option, out-of-scope option

**Word position**:
Where the last word of an unfinished invocation sits under core's token grammar: a Command name, an option spelling, the value of one option, one argument, the passthrough tokens of a Command that declares passthrough, or nowhere, with the typed inputs the earlier words gave. Core reads it with the parser's own grammar, so completion and parsing never disagree.
_Avoid_: Slot (a single-owner contribution), cursor context, completion state

**Dispatch**:
Handing the validated invocation to the selected Command's action.
_Avoid_: Routing (for the handoff), execution

**External command**:
A program on `PATH` named for the Application and a word, such as `notes-sync`, that the external-commands plugin runs when core holds argv's first word as an unknown Command at the root and that word is a portable name, as `notes sync`, handing it the words after that word and exiting with its code, or with 1 for a Windows child's code outside 0 through 255. A root that declares a positional argument binds an unmatched word to that argument, so no external lookup happens. It is not a Command: the graph holds nothing of it, so no projection lists, completes, or suggests it, and a declared Command of the same name, a hidden one included, always wins.
_Avoid_: Extension (a typed declaration fact), plugin (for the program), custom subcommand, external subcommand

**Child program**:
A program a run starts through `host.spawn`, with no shell unless the call names one as the program, as help's pager and an editor question name `/bin/sh` for the operator's own command line, in the run's working directory and environment unless the call names others. An attached one reads `input`, the run's stdin, or a piped stdin the caller writes while it runs, and its exit names its code and, when a signal ended it, that signal. The real process's handle starts it for real, and a mock answers it from the script the test gives for its command.
_Avoid_: Child process (for what a run starts), subprocess

**Process group**:
The POSIX group of processes one signal reaches at once. A child program started with `processGroup: true`, or detached, leads a group of its own in a session of its own, with no controlling terminal, and the processes it starts join it unless they leave. `kill()` and an abort of the spawn's signal reach the whole group of a child started with `processGroup: true`, and a detached child's `kill()` reaches the child alone, and the terminal's Ctrl-C, Ctrl-Z, and hangup reach none of it. Any other child program stays in the application's own group.
_Avoid_: Job (the shell's name for its own group), process tree, session (for the group)

**Host**:
The facts of the process an invocation runs in, copied from the run's process handle: argument tokens, working directory, home folder, temporary folder, the ceiling when the handle names one, environment, platform, architecture, C library, JavaScript runtime, user ID, the process's number, the standard streams, terminal facts, the time zone, the locale, and the release facts, with `spawn`, the run's one way to start a child program, `wait`, which pauses its own work through the handle, and `isRunning`, which tells whether another process is running. Core copies the facts once per run, except that it reads terminal width and height live and settles the terminal's background rather than copying it, and retains the streams; installed environment hooks may then add variables before inputs are read. An invocation by name may set its time zone for itself and its nested invocations, while keeping its process handle unchanged. A working directory that cannot be read fails the run with a `WorkingDirectoryError`.
_Avoid_: Environment (for the whole object), process, platform, context

**Process handle**:
The one object a run reads every process fact from and sends every process effect to, such as its exit status, the signals core listens for and re-raises, the child programs the run starts, and the waits it makes, bound when the run enters and never replaced during it. It owns no deadline, randomness, network, or file system, and no timer but a wait; TypeScript's owns no clock either, while Rust's answers the time through `now`. `processHandle()` builds the real process's handle, and `@loomcli/testing`'s `mockProcess()` builds an isolated one that reads nothing from the process a test runs in, names its working directory as its ceiling, scripts each child program instead of running it, and ends each wait on the next turn unless a test asks for real waits.
_Avoid_: Host (for the handle), process object, host overrides

**Wait**:
Time a run's own work stands still, such as the service plugin's three seconds between two readings of a started unit, made through `host.wait` and so through the process handle: the real handle waits on a timer, and a mock ends it on the next turn and records it. A signal the caller passes, normally the run's, cancels it. A deadline, a time limit that races other work, such as a bounded state read, is not a wait and stays on a timer outside the handle.
_Avoid_: Sleep, delay, timeout (for a wait)

**Mock keyboard**:
The stdin a mock process handle has in place of piped text when a test gives its terminal scripted keys: a terminal of the mock's own signal source, which hands one scripted entry each time a reader switches it to raw mode, so a question reads what the operator would type once it appears.
_Avoid_: Fake stdin, input script, typeahead

**Signal source**:
The part of a process handle that delivers process signals and the process's own end. Every handle over the real process shares its one signal source, a mock has its own, and a signal reaches only the runs whose handle shares the source it was raised on.
_Avoid_: Process lane (for the source), signal bus

**Release facts**:
The facts the host holds as `release` to describe how the running application was built, released, and installed. They carry the build, which is `source`, `development`, or `distributed`, an optional release group with the version, release channel, repository, and, when available, the asset, npm package name, and tag prefix, and an optional installation group from a matching record or the application path.
_Avoid_: Packet, build info, environment, mode, `NODE_ENV`

**Release channel**:
The release line a version belongs to, which core derives from the version: its first prerelease identifier, such as `next` for `1.1.0-next.3`, or `stable` when it has none. It is an open set of names, the release facts name the field `channel`, and self-update follows the running binary's channel unless the operator names another.
_Avoid_: Lane (a lane is an output area), channel (alone, which names `out`), track, dist-tag

**Installation method**:
The release fact that says how the running application was installed and who owns its updates. A matching installation record supplies the method, which the installer script records as `script`. Core can also infer `brew` from a Homebrew Cellar or `npm`, `pnpm`, `bun`, or `yarn` from the corresponding global root.
_Avoid_: Installer, install source, distribution channel

**Installation record**:
The directory, one per application and per user in the platform's state directory, that says how the application was installed and which files its installers wrote. Its `install.json` holds the installation, which an installer script and self-update write and core reads into the release facts when its path is the running executable; each first-party plugin that installs files keeps what it installed, files with their digests, whole folders with the digest of each file inside, startup lines, or JSON entries, in files of its own there. A file the application writes there under a name no first-party writer uses is the application's own. A system service has a separate record, one per application and computer, as [The record](plugins/service.md#installing-a-system-service) states.
_Avoid_: Receipt, installation receipt, journal, ledger, manifest

**Installation lock**:
What a command holds while it changes the files one plugin installed for an application, from before it first reads the plugin's file until its last write, so two such commands take turns and neither loses what the other recorded. A second command waits for it for up to 10 seconds, then fails and changes nothing. A `status` takes none, and a killed command's lock is taken over by the next one.
_Avoid_: Mutex, lockfile (which names a package manager's file)

**Startup line**:
The one line an installer adds to a shell's startup file, such as `.zshrc` or the PowerShell profile, that loads a completion script it installed and names the Command that added it. The installer writes the line into a file it may change, and prints it for the operator to add to one it may not. The installation record holds the text of a line the installer wrote, rather than the file's digest, because the startup file is the operator's, and it never holds a line the operator added by hand.
_Avoid_: Shell hook, rc line, profile snippet, init block

**JSON entry**:
One value an installer adds to an array in a JSON file the operator owns, such as an agent's settings file, named by the file's path and the member names that lead to the array. The installation record holds the value an installer added, rather than the file's digest, because the file is the operator's, and it never holds a value the operator added by hand. The installer adds, replaces, or removes only that item, creating a member the array needs when the file lacks it, and keeps every byte of the file outside the array it changes.
_Avoid_: Settings patch, JSON patch, merge

**Development build**:
An application whose release facts read `source` or `development`: the source run while the author works, an artifact built with no facts, or an artifact built for development. A defect or declaration fault shows the author its Developer Diagnostic, and checks that only development runs report author mistakes a distributed build tolerates.
_Avoid_: Debug mode, dev mode, source mode

**Distributed build**:
An application whose release facts read `distributed`: what an operator installs. A defect or declaration fault that `run()` reports shows the generic defect message. Operator failures print the same bytes in both builds.
_Avoid_: Production, release mode, shipped mode

**Exit code**:
The status `run()` resolves and writes to its process handle. It reports whether the invocation succeeded and, if not, which category of failure, which failure class, or which cancellation ended it. 0 is success, 1 and 2 are core's failure categories, 3 through 125 appear as declared exit codes, which may also be 1 or 2, any code from 0 through 255 may be the code a middleware's takeover stated, such as an external command's, 129 is a cancellation by `SIGHUP`, 130 a cancellation by `SIGINT`, by the caller, or by the action's `cancel()`, 131 a cancellation by `SIGQUIT`, 141 a closed pipe, and 143 a cancellation by `SIGTERM`.

**Declared exit code**:
The exit code a failure class states as its static `exitCode`, read from the nearest ancestor that declares one, so every failure of one class exits with one code. Its type is a whole number from 1 through 125; 0 and 126 and above are reserved.
_Avoid_: Custom exit code, error code, status override

**Run signal**:
The one cancellation signal a run creates and hands to every middleware and the action. A caller-supplied signal, a shutdown, the action's `cancel()`, or a closed pipe aborts it, with a `CancellationReason` naming the cause.
_Avoid_: Abort controller (for the concept), cancellation token, interrupt

**Closed pipe**:
The reader of a run's stdout closing the pipe, as `head -1` does once it has its line, so the run's next stdout write fails with `EPIPE`, or with `ENOTCONN` on a macOS socket. It ends the run as a cause of the run signal and exits 141, following the `SIGPIPE` convention; it is not a broken destination, which every other failed write is.
_Avoid_: Broken pipe (for the run's end), SIGPIPE (core receives no signal)

**Shutdown**:
What an ending signal, `SIGINT`, `SIGTERM`, or `SIGHUP`, starts while core listens: core aborts the signal of every live run whose process handle shares the signal source, gives the runs the shutdown budget to unwind, then calls every pending `onShutdown` handler synchronously, newest first, and re-raises the signal, so the process dies by it. It ends at the first of every run resolving, the budget running out, or a second ending signal. `SIGQUIT` ends the process the same way with no budget.
_Avoid_: Cooperative claim, immediate path, force path, graceful shutdown (for core's), exit backstop

**Shutdown budget**:
How long a shutdown waits for the runs to unwind before it ends the process: `shutdown.timeout` on the Application, 500 ms unless the Application sets another, the longest among the live runs' Applications. A small budget keeps Ctrl-C instant.
_Avoid_: Grace period, deadline (for the setting), timeout (alone, for the concept)

**Shutdown handler**:
A synchronous function registered through `onShutdown`, on the action or middleware context for a run or exported from `@loomcli/core` for the process, that restores what must not outlive the process, such as raw mode or the cursor. It runs once, at the shutdown's end or at the process's own `exit` event, newest first. A run's handler is removed when the run ends outside a shutdown.
_Avoid_: Cleanup, defer, disposer, finalizer, exit handler, process event

**Signal lane**:
What one signal source's listeners, live runs, and shutdown, suspend, and resume handlers are kept in. Core listens and re-raises through the lane of each run's signal source, so a shutdown aborts every run that shares it. The real process's lane lives under `globalThis[Symbol.for('loomcli.processLane')]`, shared by every copy of `@loomcli/core`, and holds a map from every other source, such as a mock's, to its lane, so one source has one lane however many copies of core ask. Its shape is a contract across versions of core that only grows.
_Avoid_: Process lane (for the lane of any other source), process events, signal registry

**Suspend**:
What `SIGTSTP` does while core listens for it, from Ctrl-Z at a cooked terminal or a reader that raises it for a raw Ctrl-Z byte: core calls each `onSuspend` handler, newest first, which restores cooked mode and shows the cursor, then removes its listener and re-raises `SIGTSTP`, so the default action stops the process. It cancels no run.
_Avoid_: Pause, background (for the event)

**Resume**:
What follows a suspend once the process runs again, after the `SIGCONT` that `fg` sends or at once where nothing stops the process, as in an orphaned process group or on a mock: core calls each `onResume` handler in registration order, which enters raw mode again and redraws.
_Avoid_: Continue, foreground (for the event)

**Interrupt key**:
Ctrl-C, Ctrl-\, or Ctrl-Z, which a cooked terminal turns into `SIGINT`, `SIGQUIT`, or `SIGTSTP` and raw mode delivers as the byte 0x03, 0x1c, or 0x1a. A reader that reads keys in raw mode passes what it read to `raiseInterruptKeys`, which raises each key's signal through `host.raise`, or, where the stdin is not its signal source's own terminal, cancels the run for Ctrl-C and Ctrl-\ and drops Ctrl-Z, and drops the unread keys once a signal is raised, as a cooked terminal does.
_Avoid_: Control key, signal key, break key

## Output

See [styles](core/styles.md), [views](core/views.md), [results](core/results.md) and [pack views](plugins/pack-views.md) for the contracts of these terms.

**Out**:
The output channel object an action or a middleware receives, carrying the semantic methods, the neutral render call, the region call that opens a live region on stderr, the draw call that draws one frame there, the text call that returns what the render call would write without writing it, the result call, and the fatal path. On a Command that declares a result, the action's `print` and `render` move to stderr beside `info`, `success`, `warn`, and `error`, `results` owns stdout, and `fatal` still throws without writing; a middleware's `out` keeps the default destinations and its `results` accepts no value, typed `never`, and no method is ever removed.
_Avoid_: Logger, console, writer, printer

**Semantic output**:
A message written through one of the five purpose-named methods: `print`, `info`, `success`, `warn`, and `error`, which tell the operator. The method is the message's level: its fixed default destination and the verbosity it writes at. Its look is the method's lane view, or a view over the message the call passes, and the method ends the message with one line break. The message is a string, or an async iterable of its text, which makes it a streamed message. The run's verbosity decides whether `info` and `success` write. Detail an operator asks for with `-v` is no semantic output: it is logged through `log` and shows as a log line.
_Avoid_: Log level (a log level belongs to a log event), styled output

**Message level**:
What a semantic method decides about its message apart from its look: the destination it writes to and the verbosity it writes at. The method names it, so `out.info(text, step())` writes a step at `info`'s message level, hidden under `-q`, and a view the call passes changes the look alone.
_Avoid_: Log level (a log level belongs to a log event), lane (for the level), severity

**Streamed message**:
A semantic message whose text arrives as an async iterable of chunks, such as a model's answer, passed in place of the string. It keeps the method's message level, draws through the lane view and never through a passed view, and once its iterable ends has written what the method writes for the joined text. On a terminal that redraws, each chunk shows as it arrives: a `print` grows its unfinished line at the cursor, and every other method redraws its unfinished row. Elsewhere, a captured run included, each line is written once it completes. A hidden one is read to its end.
_Avoid_: Stream (for the message; a stream is stdout or stderr), live message, partial message, chunked output

**Unfinished row**:
The last row of a streamed message on a terminal, for every semantic method but `print`, which core redraws as chunks arrive, above the open live regions. The rows before it are finished and permanent, and it becomes a finished row, with the message's closing line break, when the iterable ends. Core never draws or erases one wider than the screen: the message then writes each row once it is finished. It is not a live region, but it holds an `onLiveRegions` span as a frame does.
_Avoid_: Live row, pending line, frame (a frame belongs to a live region)

**Unfinished line**:
The line a streamed `print` is writing on a terminal, which grows at the cursor as chunks arrive and is never erased or redrawn, so the terminal wraps it as it wraps a whole `print`. While it is unfinished, every other write to that terminal waits for its line break, and it holds an `onLiveRegions` span as a frame does. It is not a live region.
_Avoid_: Unfinished row (for `print`), partial line

**Captured run**:
A run whose stdout and stderr core writes to streams a caller reads back rather than to a terminal: an invocation by name, whose `output` and `messages` hold what it wrote, an MCP tool call, and a run on a mock process whose streams are its recording streams. Its streams are not terminals, so its output follows the rules for a pipe.
_Avoid_: Headless run, captured output (for the run)

**Rendered output**:
Text a view produces from one value and `out.render` writes, after core resolves its markup for the destination stream. It has no semantic identity and no destination parameter, and from an action it goes to stderr on a Command that declares a result.
_Avoid_: Formatted output, verbatim output

**Live region**:
An area at the bottom of stderr that core redraws in place while it is open, which `out.region()` opens and whose handle draws frames into it. Open regions stack in the order they opened, below every other write, which core writes above them, and a closing region's last frame stays in scrollback. Core draws one only when stderr is a terminal that moves its cursor, which it does unless the plain switch is on or `TERM` is `dumb`, and, unless it is an input region, only when the run is also neither under CI nor quiet. Core closes one left open when what opened it finishes: the action's return for the action's regions, and the middleware chain's unwinding for a middleware's or a configuration source's. `out.draw` is a region of one frame that core writes above the open regions, as it writes every other write, at every verbosity.
_Avoid_: Status area, live area, spinner area, region broker, sticky footer

**Frame**:
The text one draw of a live region renders through a view. Core keeps a region's latest frame, redraws it after every other write, and recounts its rows at the current width before it erases it.
_Avoid_: Screen, snapshot, render (for the text)

**Input region**:
A live region opened with `input: true`, which reads the operator's keys, as a question does. While it is open, core draws no frame of any other region and draws each latest frame once when it closes, and one input region is open at a time. It draws at every verbosity and under CI, and never with the plain switch on or under `TERM=dumb`, where its `live` reads `false` and a question asks line by line.
_Avoid_: Prompt region, modal, focus

**Progress event**:
The typed value a live region's report builds, `{ id, label, state, completed?, total? }`, whose state is `started`, `updated`, `ended`, `failed`, `skipped`, `warned`, or `cancelled`. A region's own `end()` decides between `ended`, `failed`, `skipped`, and `warned`. An invocation by name delivers each one to its `onProgress` observer, and the MCP plugin sends each one as `notifications/progress`. It is not a log event.
_Avoid_: Progress notification (for the event; the MCP message is one), log event, progress log

**View**:
A pure, synchronous value whose view functions turn typed data and the supplied view context into the marked text core resolves and writes, in one of two shapes: a whole view renders one value through `render`, and a row view renders a sequence one row at a time through `row`. The write site decides whether the view owns its trailing newline. A bare view is chosen at the call site or named in a result's views. A declared view also carries an identity, is named by reference, and is the unit an override replaces.
_Avoid_: Renderer, template, widget, presenter, formatter (for a view), serializer

**Declared view**:
The value `view(identity, definition)` returns: a view that carries an identity, holds its default view function, and is invariant in the data it presents, so it names one data type alone. It is the unit an override keys on, and an application or a plugin names it by reference, the way it names an extension descriptor, never by spelling its identity.
_Avoid_: Named renderer, registered view, view id

**View function**:
The `render` function of a whole view, or the `row`, `head`, and `tail` functions of a row view: data and context in, marked text out. A default view supplies them, and a replacement view of the same shape supersedes them.
_Avoid_: Renderer, render callback

**Pack view**:
A view the plugin pack ships as a configured factory, such as `table({ columns })`, `records({ identifier })`, `list({ ordered })`, or `heading({ level })`. The factory's return is a bare view typed from the data it is written against: the row type for the table, the records list, and the list, a string for the heading, the rule, prose, the step, and a text box, and the framed view's data for a box with content. Its configuration is plain data the returned view holds and never publishes, and a pack view is replaced by name alone, through a result's `views()` and never through an override.
_Avoid_: Built-in view, formatter (for a pack view), widget

**Column**:
One entry of a table view's `columns` list: a key of the row, an optional header, an optional alignment, and an optional `format` that renders that cell. The list order is the column order, a key may appear twice, and an omitted list makes every key that appears in the rows a column in first-seen order. A column is as wide as its widest header or cell when the table fits the destination's columns, and otherwise the widest columns shrink by levelling, down to a floor, the widest unit `wrap` keeps whole, such as a word or a `nowrap` frame, and their text wraps inside them.
_Avoid_: Field (for a column), table column definition, Columns (the destination's width, a separate term)

**Field**:
One entry of a records view's `fields` list: a key of the row and an optional `format`. The formatter's `--fields` option uses the word for a top-level key of its json or jsonl output, which it keeps, and applies to no records view. A field carries no header and no alignment, because the key is the label the line prints and the value column is one lane. An omitted list makes every key that appears in the record a field in first-seen order. On a terminal its value wraps at the width left after the key column, and a table whose columns cannot fit renders its rows in this layout.
_Avoid_: Column (for a field), property, attribute, row key

**Identifier**:
The required key of a records view's configuration, naming the field whose value identifies each record. The view styles that value apart from the rest so a reader scanning a list finds the record it names. It is a presentation choice alone, and it is neither a uniqueness claim nor a fact any other reader consumes.
_Avoid_: Key, id, primary key, unique key, name (for the identifier)

**Row view**:
The second structural shape of a view, which renders a sequence one row at a time: a `row` function over one row, its index, and the context, with optional `head` and `tail` functions that open and close the sequence, where `head` takes the context alone and `tail` takes the number of rows rendered and then the context. Every function is pure and synchronous. Core tells a row view from a whole view by the function present, and feeds a row view as the source yields while it buffers a sequence for a whole view.
_Avoid_: Item view, stream view, incremental renderer

**Whole view**:
A view with a `render` function, named in contrast to a row view when both are in play. Under a rows result core buffers the whole sequence before calling it.
_Avoid_: Document view, buffered view

**View override**:
The pairing of a key, a declared view or a failure class, with a replacement view whose view function supersedes the default, listed under `views` on an Application or a plugin. Resolution runs the application's overrides, then each plugin's in installation order, then the declaring contributor's default, walking a failure-class key's prototype chain in full at each contributor.
_Avoid_: Failure renderer, registration, hook

**Lane view**:
The declared view behind one of the five semantic methods, exported by core under `lanes`, each over the message string. An override of a lane view owns its glyph gutter and its wrapping, and the line break the method appends when the view's text does not end with one is outside the view. A call that passes its own view replaces the lane view for that call alone, and a streamed message always draws through it. The bare word lane also names an output area of core, as in the results lane.
_Avoid_: Channel, log level (a log level belongs to a log event), stream (for the lane view)

**Columns**:
The effective width of the destination a view's text reaches, read live at render time: just before each render call core takes the destination's real width and passes it to the view as the context's `columns` member. It is `undefined` when that destination is not a terminal, such as a pipe, a file, an invocation by name, or an MCP tool call. `COLUMNS` only narrows it, under [the rule in the core reference](core/styles.md#width-padding-and-multiline-lanes): it never widens a layout past the width a terminal reports. The same context offers `wrap(text, columns)`, which breaks lines at spaces when the view runs and never splits a word, and `expandTabs(text)`, which turns each tab into the spaces that reach its stop, so text placed at an offset shows as it measures, and core's `nowrap(text)` marks a path or a URL that `wrap` and a table's floor keep whole, and `context.wrap(text, context.columns)` leaves the text alone when `columns` is `undefined`. `host.terminal` reports the real, live width and never reflects `COLUMNS`. A Column, one entry of a table view's `columns` list, is a separate term.
_Avoid_: Terminal width (for the view context member), screen width, line length, Column (a table view's entry)

**Token**:
A semantic name for a theme-defined appearance, carried as markup until core resolves it for the destination. Core supplies seven names, and theme configuration introduces custom names in one Application vocabulary.
_Avoid_: Color, style name, class

**Adaptive style**:
A theme entry, built by `style.adaptive({ dark, light })`, that holds one concrete style for each background, so core resolves its token to the side that matches the run's background each time it emits it. A plain entry looks the same on both backgrounds. An adaptive style styles no text itself.
_Avoid_: Light palette (for the entry), dual style, theme variant

**Glyph**:
A named, unstyled mark from core's inventory with main and compatibility forms. Glyph identity is independent of theme appearance.
_Avoid_: Icon, symbol, emoji, bullet

**Media type**:
The type of the text a view writes, such as `application/json`. Callers use the [media type](core/results.md#media-types) to interpret output independently of the name the author gave the view.
_Avoid_: Encoding (for the fact), format, content type, encoding name

**Result**:
The typed value or sequence of rows a Command promises to produce for its consumer. The action emits it through `out.results`. The [result declaration](core/results.md) names the available views, and a view determines the encoding.
_Avoid_: Return value, payload, output value, document, stream (for the declaration)

**View name**:
A key in a result's `views` record: the bare-token name by which `--format` selects that view and by which `views()` replaces it. Names are unique by construction and belong to the Command, not to the view.
_Avoid_: Presentation, presentation name, format name, view identity, encoding name

**Selected view**:
The view a result renders through on one run: the view name a middleware assigned to `view` on its context before the dispatch boundary, else the view an invocation by name started with, else the declaration's default when stdout is a terminal and its piped view otherwise.
_Avoid_: Active view, current format, output mode

**Piped view**:
The view a result uses by default when stdout is a pipe, file or captured stream. An explicit selection takes precedence. [Failure encoding](core/failure-views.md#failure-view-context) uses the declared default in place of the automatic piped choice.
_Avoid_: Machine default, non-TTY view, script view, pipe format

**Result transform**:
The function a middleware assigns to `transform` on its context before the dispatch boundary, which reshapes a run's result before the selected view renders it: a value once, and each row of a rows result as it arrives under a row view or when the collected rows render under a whole view. The view stays pure; the formatter's `--fields` sets one.
_Avoid_: Filter, projection (for the function), view map (a view's own `map` belongs to the view)

## Failures

**Failure**:
A problem reported through the [ordinary failure path](core/failures.md#the-ordinary-failure-path). Its structured facts support both human-readable messages and machine-readable reports. Cancellation has its own outcome.
_Avoid_: Exception (as the model term), error object

**Usage error**:
A failure that means the invocation is wrong: unknown command, missing subcommand, unknown or misplaced option, missing value, unexpected value, repeated option, unexpected argument, or rejected input. It exits 2.
_Avoid_: User error, CLI error, validation error (as the class name)

**Structure error**:
A parse-time fault in the invocation's words, such as an unknown or misplaced option or a missing value. It is held, the first in word order, and ranks after an unknown command and ahead of a group's missing subcommand and every validator issue.
_Avoid_: Syntax error, parse error

**Input error**:
The usage error that carries the whole validation phase: every omitted required input, every value a validator rejected, and every native content preparation problem, in authoring order, followed by broken option groups in their declaration order.
_Avoid_: Validation error, schema error

**Declaration error**:
A failure caused by the author's declarations. A declaration fault throws at the earliest moment that holds the data proving it: the authoring call or constructor, the attach, or graph build. A declared default or implied value its validator rejects and a validator that throws or returns a malformed result are declaration errors found during a run. It names the declaration, or, for a validator factory's argument, the factory, and carries its Developer Diagnostic. One that `run()` meets reports with exit 1, as a defect in a distributed build; one thrown at a call or an attach is an uncaught exception whose message holds the diagnostic.
_Avoid_: Config error, definition error, developer error (in the class name)

**Fatal error**:
The failure `out.fatal()` throws to end an action with a message. It exits 1 and carries no category prefix. An application subclasses it for its own failures, and a subclass may declare its own exit code.
_Avoid_: Abort, panic, crash

**Internal error**:
A failure core wraps around an unexpected exception no translator answered, a throw from a view, a translator, or an `onFailure`, `onLog`, `onLiveRegions`, or `onEnvironment` hook among them, a broken failure view, or a broken destination whose write failure no translator answered, or raises when an action breaks the result contract: a promised result not emitted, or emitted twice. It exits 1.
_Avoid_: Unhandled error, bug (in output)

**Defect**:
A failure only the author can fix: an unexpected exception no translator answered, a broken view, hook, translator, or result contract, or an author fault that reached a run. It is the application's equivalent of an HTTP 500. In a distributed build the operator sees one generic message, `<application>: Something went wrong.`, with no reason, class name, or code detail; in a development build the author sees its Developer Diagnostic. A log record that a logging plugin the author installed writes to the console is not an operator message, and may carry the defect's detail.
_Avoid_: Bug, crash, internal error (for the concept rather than the class)

**Diagnostic**:
The text core writes to stderr for one failure: the prefix the view chooses, which is the application name on every problem line of a usage failure and on a `WorkingDirectoryError`'s line, and nothing for a `FatalError`, whose authored sentence stands alone, then the sentence, its correction, and the hints the view prints. A defect or declaration fault writes the generic defect message or a Developer Diagnostic instead, by build.
_Avoid_: Error message (when the class is meant), log line, log record

**Developer Diagnostic**:
The author-facing report of a declaration fault or a defect: a banner with the rule's headline and identity, the sentence, the findings, an explanation of why the rule exists, the correction, and an optional docs link. It is not a view, and in a development build core renders it before consulting any override. Findings rebuild the declaration from graph facts, and a defect's findings show the author's own source lines.
_Avoid_: Stack trace, error page, debug output, verbose error

**Diagnostic rule**:
One reason a declaration can be wrong, or one kind of defect, declared once with `diagnosticRule` and shared by every site that raises it. Its identity is the declaring package's name and any kebab-case subpath segments that name the part of the package that owns it, which together form an identity, then a kebab-case rule name, joined by `/`, such as `@loomcli/core/spelling-taken` or `@loomcli/plugins/manifest/failure-code-conflict`, and it carries the headline, the explanation, and an optional docs link.
_Avoid_: Error code (for a rule), check

**Operator message**:
Any message that runs after the application is built and shipped, read by the operator who ran it and cannot change its code. Every operator message Loom ships says what went wrong and what to do instead.
_Avoid_: User message, runtime error, end-user error

**Author message**:
A message that runs while the author develops the application, such as a declaration fault's Developer Diagnostic, addressed to the author who can change the code. A distributed build shows the generic defect message in its place.
_Avoid_: Developer error (for the message), debug message

**Message module**:
The internal `messages.ts` beside one concept module's code in a Loom package, which holds the operator messages that code raises or writes in English as named exports, each a function of the values it repeats or a constant, and exports nothing but sentences. A voice test per package reads the message modules and holds their sentences to the failure message voice. No entry point exports one, but each export's name and values are public through its package's member of `MessagePackages`, so a phrasebook can say the sentence in another language.
_Avoid_: Message catalog (the validator catalog is the validators `@loomcli/validators` ships), strings file, locale file, message keys, resource bundle

**Wording module**:
The internal `wording.ts` in a concept module, which holds phrasing that another module's sentences or a Developer Diagnostic compose, such as core's `quoted` and its Command subjects. The voice test reads it as it reads a message module, and no phrasebook covers it, because a translation composes its own phrasing.
_Avoid_: Fragments file, helpers (for shared phrasing)

**Locale**:
The operator's language and region as a canonical BCP 47 tag, such as `de-AT` or `sr-Latn-RS`, which core reads into the host from the POSIX variables `LC_ALL`, `LC_MESSAGES`, and `LANG`, once per run. `C` and `POSIX` read `en`. The run's language is its first subtag.
_Avoid_: Language (for the whole tag), culture, locale setting

**Phrasebook**:
One package's sentences in one language, written by an author or a community: a partial set of the sentences the package's message modules export, keyed by module and export name, each a constant or a function of the same values as the English export. `phrasebook()` makes one and checks it against the package's message modules, so a wrong name or value type fails to compile. Loom ships English alone, as the message modules themselves.
_Avoid_: Catalog, message catalog (the validator catalog is the validators `@loomcli/validators` ships), translation (a translator turns a foreign throw into a failure), language pack, locale file

**Phrase**:
One sentence of a message module said with its values, with its English text computed on first read and where a phrasebook finds the sentence. A failure line, an `out` line, a log template, a hint, an issue, a view's label, or text in a [view's data](core/localization.md#translated-text-in-a-views-data) carries a phrase, and a phrase may stand for a string value of another, so sentences compose. Core renders it in the run's language where it renders text for a person, falling back to the English, while every surface a machine reads keeps the English.
_Avoid_: Message key, message reference, localized string

**Localization**:
Rendering Loom's own sentences in the operator's language from the phrasebooks the installed plugins hold for the run's language, which the localization plugin installs. It changes text for a person alone; failure codes, the failure form, records, and every machine-read surface stay English.
_Avoid_: Internationalization (for this mechanism), i18n, translation

**Concept module**:
A folder directly under a Loom package's `src`, which holds the code of one concept, such as core's `failures` or `inputs`, or one plugin's folder in `@loomcli/plugins`. A package whose `src` has no folders is one concept module.
_Avoid_: Feature folder, layer

**Voice test**:
The test of Loom's own repository, `tests/message-voice.test.ts` in each package whose sentences reach an operator, that reads the package's message modules and holds them to the banned words, the escaping rule, and the rule against outside text, and scans the package's other sources for a sentence written outside a message module and for a read of an error's text that could reach one. In a package that joins localization, it also checks the package's registry, the shape of each message-module export, and that only a `phrases.ts` imports values from a message module. Each known exception is pinned in it with the reason it holds. It checks Loom's sentences, never an application's.
_Avoid_: Message lint, voice rule (for the test), message check

**Failure view**:
The view core declares for one failure class, keyed by the class, whose function receives the failure instance and the failure view context: the stderr view context, the application name, the path routing walked, the hints plugins added, the failure's sentence in the run's language, whether the run received argv or names, and the view the result would render through when the run failed, a middleware's assignment, else the view an invocation by name started with, else the Command's declared default view whether or not stdout is a terminal, with that view's media type. An application or plugin replaces it with a view override keyed by the class, and resolution follows the thrown failure's prototype chain, most derived first. A failure carries what went wrong, and the context carries where the run was.
_Avoid_: Failure renderer, error handler, error formatter, catch

**Failure code**:
The kebab-case name a failure class declares as its static `code`, such as `unknown-option` or `path-not-found`, read from the nearest ancestor that declares one, so a machine reader tells failures apart where many share an exit code. Every defect and declaration fault reads `internal`, in both builds.
_Avoid_: Error code, failure name, exit name, rule identity (for a failure)

**Failure form**:
One failure as plain data, `{ code, exitCode, message, hints }`: its failure code, its declared exit code, its sentence as plain text without the application-name prefix, by build for a defect, and the hint lines. Core builds it for every reported failure, and an invocation by name's outcome, a failure encoder, and the MCP tool error read it.
_Avoid_: Error object, error payload, error JSON, failure document

**Failure encoder**:
A function a plugin registers for one media type that turns a failure form into text. When a failed `run()`'s media type is that one, core writes the encoder's text to stderr in place of the failure view, and that line is the run's only failure text there, with no incomplete-result line. A run whose failure no encoder writes, such as a cancelled stream or a broken encoder, keeps that line. One media type has one encoder, and core encodes nothing itself.
_Avoid_: Error formatter, JSON failure view, error serializer, failure override

**Hint**:
A line a plugin adds under a failure message through its `onFailure` lifecycle hook. Hints from every installed plugin accumulate in installation order and reach the failure view, which decides whether to print them; core's default text prints each on its own line under the sentence. A hint adds to a diagnostic and never replaces a view.
_Avoid_: Suggestion (a hint is a line under the sentence, not the near match inside it), tip, help text, note

**Suggestion**:
The near match a plugin's failure view offers as the fix inside the sentence for a mistyped Command or option, such as `Did you mean "get"?`. It is never an alias, a hidden member, or a deprecated member, and core's own sentence never offers one.
_Avoid_: Did-you-mean (as the term), correction, autocorrect, hint (for the match)

**Translator**:
A function registered by the application or a plugin, keyed by a foreign error class, that turns a foreign throw into one of the author's failure classes, or passes. Core offers it each throw from an action or a middleware where the throw leaves the middleware chain, a middleware's own throw while it unwinds after `next()` included, each throw from a row source or destination write the action set going, and each throw from an input source. Translators resolve in the order view overrides do, and the first failure returned wins.
_Avoid_: Error mapper, catch, handler, adapter

**Issue**:
One rejection returned by a validator or native content preparation, with its message and optional path inside the value. Core keeps every field a validator attached, including issue codes and their parameters, while its native content issues carry no code.
_Avoid_: Validation error, problem (for the schema-level record)

**Issue code**:
The namespaced name of one sentence a validator package prints, such as `@loomcli/validators/integer-range`, carried on an issue with that sentence's parameters, the rule's settings. An author reads it through the package's typed descriptor to reword the sentence.
_Avoid_: Error code, message key, validation code

**Problem**:
One entry in an input error: an omitted required input, a rejected value together with its issues, or a broken option group naming its members.

## Logging

Log, Bound fields, Redaction, Log event, Message template, Log line, Change event, and Log destination follow the [logging contract](core/logging.md) and the [`onLog` hook](core/lifecycle-hooks.md#observing-log-events); Log record follows the [logging plugin](plugins/logging.md).

**Log**:
The member of the action, middleware, source, provider, `onEnvironment`, and `onFailure` contexts, and of a log destination, that records what happened, with the methods `trace`, `debug`, `info`, `warn`, and `error`, each taking a message template and fields, and `with`, which returns a Log that carries bound fields. Each call becomes a log event when an `onLog` hook hears it or the verbosity shows it as a log line, and does nothing otherwise. Out tells the operator and Log records: one call for each job.
_Avoid_: Logger, console, out (for the log)

**Bound fields**:
The fields `log.with(fields)` copies once and adds to every event of the Log it returns, as a pino or winston child logger does. A call's own field wins over a bound one of the same name, a nested `with` wins over the Log it is called on, and a bound field fills a message template's placeholder as a call's field does.
_Avoid_: Child logger, context fields, default metadata, tags

**Redaction**:
The field paths an Application declares once, as `log: { redact }`, whose values core replaces with `"[Redacted]"` when it copies an event's fields, so no `onLog` hook, log line, or log record reads them. A path is dotted object keys from the top of the fields, and it steps through every item of an array it meets. Loom redacts no name of its own.
_Avoid_: Masking, scrubbing, filtering, censoring

**Log event**:
The frozen value one `log` call or one failure core reports creates: its time, level, message, fields copied as JSON, application, run id, path, the plugin that logged it, and, on core's failure events, the failure form and a defect's detail. Core hands it to every `onLog` hook.
_Avoid_: Log entry, log message, log line (for the event)

**Log level**:
The severity of a log event: `trace`, `debug`, `info`, `warn`, `error`, or `fatal`, the OpenTelemetry severity names. `fatal` is core's alone, for a defect; `log` has no `fatal`.
_Avoid_: Severity class, verbosity (for the level), message level (a semantic method's destination and verbosity)

**Message template**:
A log event's message written as a Message Template, from messagetemplates.org: constant text in which `{name}` names where the field of that name goes and `{{` and `}}` write a brace. A log line fills it from the fields and trails the fields it does not place as `name=value`; the record keeps the template as written, so the message stays constant and searchable.
_Avoid_: Format string, interpolated message, rendered message (for the record)

**Log line**:
The line core shows on stderr for one log event the verbosity asks for: at `-v` each event at `debug` and above, at `-vv` `trace` too, never a failure event. It fills the event's message template, trails its unplaced fields as dim `name=value`, escapes every value, and draws through the declared `logLine` view. It follows the outermost run's verbosity.
_Avoid_: Debug line, trace line, debug lane, verbose output

**Log destination**:
The outermost run's `env`, `home`, `platform`, `uid`, and `stderr`, its `out.warn`, and a `log` bound to the hook's plugin, that core passes an `onLog` hook beside each event: the parent run's under an action's `invoke`, and a `null` stderr under `app.invoke`. An event logged through its `log` shows as a log line at the outermost run's verbosity and reaches every other hook, never the hook itself. A log record never enters an invocation's captured output.
_Avoid_: Sink, transport, target

**Change event**:
An `info` log event a first-party plugin records for one change it makes outside the process, from four shared messages: `File written.` and `File removed.` with `path`, `Program run.` with `program`, `arguments`, and `code`, and `Binary replaced.` with `path`, `from`, and `to`. A read and a failed change record none.
_Avoid_: Audit event, side-effect log, change record

**Log record**:
One log event as the logging plugin writes it to a file or console logging destination: one JSON line, the same in both. An OpenTelemetry logging destination emits an OpenTelemetry log record instead, mapped from the same event.
_Avoid_: Log line (a log line is what `-v` shows), log entry

**Logging destination**:
One entry of the logging plugin's `destinations` list, described by `LoggingDestinationSettings`: a file, the console, or the author's OpenTelemetry logger, each with its own level, and for a file its own path, protection, rotation, and callbacks. It names where records are written, distinct from the Log destination core passes an `onLog` hook.
_Avoid_: Log destination (the hook's context), sink, transport, target

**Logging plugin**:
The first-party plugin `@loomcli/plugins/logging`, one `onLog` hook that writes log records to an ordered list of independently filtered logging destinations: files, the console, and OpenTelemetry loggers. Its single-destination shorthand chooses one file or stderr. It reads the operator variables, names the log file under a failure, and publishes the Log file fact.
_Avoid_: Logger, log sink

**Operator variable**:
One of the two environment variables named after the application, such as `HEIMDALL_LOG_LEVEL` and `HEIMDALL_LOG_FILE`, through which the operator sets the logging plugin's file level and redirects its first file without a rebuild. The operator's value beats the author's setting, and an unusable one warns and keeps it.
_Avoid_: Log override, env override

**Log file fact**:
The logging plugin's extension value `loggingFiles` on the root Command: each file destination's declared `file`, level, owner, group, and permission bits, a number that stands for the author's `place` function, and the operator variables' names. It holds no host fact; `resolveLoggingFiles` turns it and a host into the files a run writes.
_Avoid_: Log files node, graph.logging

## Product surface

**Projection**:
A representation of the built application derived from the Command graph, such as help, a manifest, completions or the MCP tool listing. A projection can use run-specific information to present the graph, such as the width of the terminal or the candidates a completer supplies.
_Avoid_: Export, output format, adapter

**Help page**:
The projection of one routed Command that the help plugin prints: its masthead, usage, visible members with the values each input accepts and the names of the variables and the configuration key bound to each option, never their values, examples, and epilogs, with meaning independent of styling. It has two variants, compact help and extended help, and the spelling the operator typed selects one.
_Avoid_: Usage text, man page, help screen

**Help section**:
A named set of Command rows or option rows on a help page, under one heading or an outer and an inner heading. A section groups rows for the reader and does not define a routing Group.
_Avoid_: Group (for help grouping), category, plane

**Row set**:
The help page rows that share one left column: an outer heading's direct rows, or the rows under one inner heading. On a terminal a row set whose indent, left column, and floor exceed `columns` stacks, each left cell on its own line with its right cell below it.
_Avoid_: Column group, Group (for help rows)

**Compact help**:
The help page the help option's short spelling prints, `-h` unless the application chose another, for a reader who needs the syntax: the extended page without the details and the examples, its last hint a pointer to the extended page when that page holds more, then the epilogs.
_Avoid_: Short help, summary, brief help

**Extended help**:
The help page the help option's long spelling prints, `--help` unless the application chose another, for a reader who is learning the Command: the whole page, with the details and the examples. Help prints it whenever the help option was not typed by its short spelling.
_Avoid_: Long help, full help, man page

**Details**:
A Command's teaching prose, written in Markdown inline or brought in from a file with a text import, which extended help renders as a stated subset after the masthead, keeping the author's lines off a terminal and reflowing its paragraphs to `columns` on one, and the manifest carries as written.
_Avoid_: Long description, body, help text, Markdown asset

**Epilog**:
Text in Markdown that ends a help page, such as where to report a bug or where the documentation lives. A page prints the epilog of the routed Command and of each ancestor, the routed Command's first and the Application's last, on compact and extended help alike, and the man page prints the same under NOTES.
_Avoid_: Footer, after-help, trailer

**Help paging**:
The help plugin's opt-in rule, `help({ paging: true })`, under which a help page that holds at least as many lines as the terminal has rows goes to the pager instead of straight to stdout, when stdout is a terminal, `TERM` is set, not empty, and not `dumb`, and the run is not under CI. Compact help and extended help page alike, a paged page holds the bytes help prints unpaged, and nothing else the application prints pages.
_Avoid_: Pagination, paged output, more mode

**Pager**:
The program the operator's `PAGER` names, `less` when it is unset, which help runs through `/bin/sh -c` and `exec` with the page on its standard input and the run's stdout and stderr as its own, ignoring every exit code but the shell's could-not-start codes, 126 and 127, which print the page unpaged, as a shell that cannot start does. Ctrl-C cancels the run and ends the pager with it. A `PAGER` that is empty, holds only whitespace, or holds `cat` with surrounding whitespace alone turns help paging off.
_Avoid_: Viewer, scroller, less (for the pager in general)

**Help Command**:
The help plugin's opt-in plugin Command, `help`, attached by `help({ command: true })`, whose words name a Command path from the root, aliases and hidden Commands included, and which prints that Command's extended help, the page `--help` after the path prints. A word that names no child is the ordinary unknown-command failure.
_Avoid_: Help subcommand, help topic, `helpCommand` (the extension that carries a Command's help values)

**Completion**:
The projection a shell reads while the operator types: a script, printed or installed, that calls back into the application on each Tab and inserts the offered words that fit the word under the cursor: the canonical Command names, option spellings, closed-set values, the Commands a `commands` value hint reaches, and the values a named completer returns. Where a value hint or the lead of an attached value calls for file names, the Bash, Zsh, Fish, and PowerShell scripts list them themselves, filtered by the hint, and the Nushell script leaves the listing, unfiltered, to Nushell. It offers a visible alias only where its member's canonical name does not match, never any other alias, a hidden member, or a deprecated member, and it never evaluates what was typed.
_Avoid_: Autocomplete, suggestions, candidates (for the offered words), tab completion plugin

**Value hint**:
The one static fact an author gives about how an option's or an argument's value completes when its schema names no closed set: file names, files of some extensions, directories only, nothing, the name of a completer, or, for an argument only, the Commands the argument's earlier words have reached. It is a `completionInput` value on an option or a `completionArgument` value on an argument, which completion reads and core reports as any extension value.
_Avoid_: completion type, value kind

**Completer**:
The author's function, held in the completion plugin's `values` setting under a name, that supplies an option's or an argument's values at Tab time. An input names it with the `values` value hint. It reads the word being completed, the typed inputs, the run signal, and the host, and returns the values to offer, which completion filters by the typed word and offers under its exact-or-omitted rules. It runs only in an answer to a shell, never for help, the manifest, MCP, or `inspect()`.
_Avoid_: Completion function, completion callback, value provider

**Typed inputs**:
The words the earlier words of an unfinished invocation gave each option and each argument, by public name, exactly as the parser read them and before any validation, which a word position reports as `typed`. The word being completed is in none of them.
_Avoid_: Parsed values, partial values, line state

**Man page**:
The projection of one Command that the manpage plugin writes as a section-1 roff file for `man`: its name and summary, usage, details, members with their environment and configuration bindings, and examples. Each Command that is neither hidden nor under a hidden Command has one, named for the Command's path, such as `jsonkit-get`, and a page's bytes depend only on the graph.
_Avoid_: Manual page, manpage (outside the plugin's name), roff page, help page

**Command reference**:
The projection of one Command as a Markdown file: its usage, visible aliases, terminal need, deprecated mark, description, arguments, standard input, options, result, skill guidance, and the details, examples, and failures the manifest carries, with no option alias. The skills plugin generates one for each Command a skill selects that is neither hidden nor under a hidden Command, named for the Command's path, such as `notes-note-list.md`, under the installed skill's `references/commands/`, beside an `index.md` that lists them and the global options and is not a command reference itself. The `loom` bin's `loom docs` writes the same file, without the skill guidance, for every Command of an application that an operator can find, into a directory the author names, each ending with a marker line that says `loom docs` generated it. A command reference's bytes depend only on the graph. It is not one of the author's reference files, which the skill supplies.
_Avoid_: Command docs, generated skill file, man page, reference file (for a generated one)

**MCP tool**:
One opted-in Command as the MCP plugin serves it to a Model Context Protocol client: a name that is the Command's path joined with `_`, or the application name for the root, with each `-` written as `_`, a description for an agent, the Command's inputs as one object keyed by declared name, and the effect hints its author set. A Command is a tool only when it carries an `mcpCommand` value, and an alias never is. A call of the tool is an invocation by name of its Command.
_Avoid_: Endpoint, function, MCP command, tool (for a Command that has not opted in)

**MCP registration**:
An entry in one coding agent's own MCP configuration that names the application and the command line that starts its MCP server, made and removed through that agent's own command-line interface. The MCP plugin replaces or removes only the registrations the installation record lists, unless the operator forces an install.
_Avoid_: Installation (for the registration), host configuration, agent target (the agent is one program, not a folder layout), MCP install

**Agent hook**:
A command a coding agent runs at one of its own events, such as the start of a session, which an application declares to the agent hooks plugin as an event, an optional matcher, and the argument words to run the application with. What the command prints or answers when the agent runs it is the author's. A plugin's lifecycle hook is a different thing: it takes part in the application's own run.
_Avoid_: Hook (alone, in author-facing text), agent lifecycle hook, session hook, MCP registration

**Agent hook entry**:
The matcher group the agent hooks plugin writes into one agent's own file for one event and matcher, holding one command handler for each agent hook that declares that pair. The plugin adds it through the installation record as a JSON entry at the agent's user level, in Claude Code's `settings.json` and Codex's `hooks.json`, and replaces or removes only an entry the record lists.
_Avoid_: Registration (the agent has no command that registers a hook), hook install, settings patch

**MCP endpoint**:
The one URL where the MCP plugin's HTTP server answers, `http://<host>:<port>/mcp`, when `mcp --http <address>` starts it, written as the run's one stdout line. It serves the same tools as the stdio server, refuses any request that carries an `Origin` header, and lets an author's `authorize` hook judge each request from its headers. A loopback endpoint is reachable by every user and process on the machine.
_Avoid_: Endpoint (for a tool), route, URL (alone, for the endpoint), server (for the endpoint)

**MCP session**:
The connection the MCP plugin's HTTP server keeps for one client that opened with `initialize` on an initialize-era revision, named by the `MCP-Session-Id` the server issues with a successful `InitializeResult`: the negotiated revision, the requests it has in flight by id, and the rule that no request reuses the id of one still in flight. It is the protocol package's state, as one stdio run is, not an HTTP connection, which is the transport's socket. It ends by DELETE, after it sits idle for the plugin's `sessionIdleMs`, or when the server stops. A `2026-07-28` request belongs to no session.
_Avoid_: HTTP connection (for the session), run, login

**Formatter**:
The first-party plugin, `@loomcli/plugins/format`, that puts `--format` on every Command that declares a result, so a run selects a view by name, with a description that names the default view and any piped view, and that ships `json()` and `jsonl()` as whole views whose map reshapes the value under `result()` and the collected rows under `rows()`, `jsonlRows()` as the row view of `jsonl` that the hook declares under `rows()` so each line prints as the row arrives, failure encoders for their two media types, and `--fields`, which keeps the named top-level keys of its own json and jsonl output through a result transform, applies to no view an author declared, and is absent from a Command whose author declares both json and jsonl. A result has no encoding outside the view model: a machine view is a view like a table is.
_Avoid_: Format plugin, encoder (for the plugin), serializer, format (for the view), output mode

**Theme**:
The optional plugin that maps semantic tokens to concrete colors, modifiers, resets, or their combinations, or to an adaptive style that holds one for each background. A theme owns no glyphs, layout, or terminal policy, and an absent mapping inherits its surroundings.
_Avoid_: Color scheme, skin, style sheet, palette (for the plugin)

**Plugin pack**:
The one first-party package that ships every first-party plugin as its own separately installable subpath export.
_Avoid_: Bundle, standard library, batteries, default set

**Question**:
One prompt an action asks through `@loomcli/prompts`, of the kind text, secret, confirm, select, multiselect, or editor, drawn in an input region on stderr while the interaction decision is on, or asked line by line where that region is not live, and answered from the operator's keys on stdin, or, for an editor question, from the file the operator's editor saves. It is part of the action, never a run stage or an input source.
_Avoid_: Prompt (for one question; the package is prompts), wizard step, input source

**Line-based question**:
A question asked line by line, which a question is when interaction is on and its input region is not live, under the plain switch or `TERM=dumb`. Each piece it prints, its asking row with the default in brackets, a select's or multiselect's numbered list, and a rejected answer's sentence, is printed once through the `questionLine` view and never redrawn, and the operator types the answer and presses Enter. It reads its keys in raw mode through the reader a question that redraws uses, and echoes each typed character itself once its turn has come, with a terminal line mode's `\b \b` erasure for Backspace, Ctrl-U, and Ctrl-W; a secret echoes nothing.
_Avoid_: Accessible prompt, plain prompt, fallback prompt

**Choice**:
One answer a select or multiselect question offers: a string, which is its own value and label, or an object with a `value` the question returns, a `label` the frame draws, an optional `description`, and an optional `disabled` state with its reason. A linked question's choice values are strings. Select and multiselect take the same choices, and a separator in the list is not a choice.
_Avoid_: Option (which is an input), item, entry, candidate

**Separator**:
A `{ separator: text }` entry in a list of choices that draws a dimmed row between them and is never highlighted, selected, or returned. A static search drops it while the term is not empty. A choice or a separator is an entry of the list, the type `ChoiceEntry`, and only a choice is a `Choice`.
_Avoid_: Group, divider, header (for the entry)

**Search term**:
The text an operator types into a select or multiselect that searches, held as a typed line on the question's first line. With `search: true` it filters the choices by label; with a `source`, each change to it calls the source for the choices it names. It is never the answer.
_Avoid_: Query, filter (for the text), input

**Choice source**:
The author's function, `source(term, { signal })`, that returns the choices of a select or multiselect for a search term, as an array or a promise of one. Each new call aborts the previous call's signal, and a stale call's result is discarded. It is author code, so Loom adds no debounce, timeout, or retry to it.
_Avoid_: Loader, provider (which is a core term), fetcher, autocomplete

**Selection**:
The choices a multiselect question holds selected while it asks, in the order the operator toggled them on, from static choices or a source alike, which Enter submits as the answer's values. It survives a change of the search term, never holds more than the question's `max`, and Enter submits it only when it holds at least `min`.
_Avoid_: Checked items, picks, values (before submission)

**Linked input**:
The input of the routed Command a question names: a linked option, the local option it names with `option`, or a linked argument, the argument it names with `argument`, never both. Its raw supplied value prefills the question, and its validated value answers the question when the question is skipped. A select or multiselect that asks passes each chosen value through the linked input's validator, so its answer is the input's validated value either way.
_Avoid_: Bound option, backing option, bound argument

**Typed line**:
The text a text, secret, or confirm question holds while it asks, or the search term of a select or multiselect that searches, and its cursor, a grapheme index from 0 to the line's grapheme count. The editing keys of the prompts reference move the cursor and change the line. At a text, secret, or confirm question Enter submits it, and a search term is never submitted: Enter there acts on the list. A secret's typed line reaches no view.
_Avoid_: Buffer, input field, answer (before it is submitted)

**Question hint**:
The prefill a text question draws dimmed while its typed line is empty. Enter on the empty line accepts it, typing replaces it, and Tab, Right, or Ctrl-F copies it into the line for editing; it is never part of the line until copied. A confirm question draws its prefill in the same place as the legend `[Y/n]` or `[y/N]`, which no key copies and which is not a question hint.
_Avoid_: Hint (alone, which is a failure line from an `onFailure` hook), placeholder, default (for what is drawn), ghost text

**Editor question**:
A question that waits for Enter and then opens the operator's editor, the command line `VISUAL`, `EDITOR`, or `vi` names, in that order, on a private temporary file holding its prefill, and answers the text the file holds when the editor exits. It lends the terminal to the editor while the editor runs.
_Avoid_: Editor prompt, multiline text, external editor

**Terminal lend**:
The span in which a run hands the terminal to a child program that draws on it, through `out.lendTerminal`. Core ends the bottom frame's row before the child starts, draws no live region's frame while the child's work runs, and then, when the child's work settles, writes one line break and draws a fresh stack at the start of the row it opens. Core does not erase or overwrite anything the child wrote, so the frame drawn before the lend stays in scrollback.
_Avoid_: Handoff, pause, suspend (which stops the process)

**Progress line**:
One line of work in flight that an action shows through `progress()` from `@loomcli/prompts`, drawn in its own live region, or, for a task of a task group, in its root's: a spinner while the work has no total, and a bar with counts once it has one. While it runs, it keeps to one row, its label clipped with the ellipsis on a narrow terminal, and the end line it leaves keeps its whole text. It ends as a success line, a failure line, a skipped line, a warned line, or a cancelled line that stays in scrollback, or, when its author calls `clear()`, leaves nothing, except that a frame drawn before the terminal was lent stays where it was drawn, so a line cleared during or after a lend leaves that frame, and a task of a large task group cleared just before a lend can leave it too. When its region is not live it writes one start line and, unless it is cancelled or cleared, one end line through the semantic lanes, a task's text stepping in under its parent's after the glyph. Only the author's code removes a line, through its own `clear()`, or, for a task, through the success or skip of a group above it, core's close for completion included: a line that fails, warns, or is cancelled keeps its text and its log unless such a group then removes it, and `end` and `skip` remove the log rows and keep the end line. It reports each change as a progress event, and a cleared line reports as ended. A running line whose author sets `estimate` also shows its progress estimate, and one whose author calls `log()` shows the newest lines of its progress log under it. A line may open tasks under it through `task()`, which makes it a task group.
_Avoid_: Spinner (for the whole line), progress bar (for the whole line), task (for a line no other line opened), step

**Progress estimate**:
The rate and the time left a running progress line shows after its elapsed time when its author sets `estimate`, such as `3.3 files/s · about 24s left`. The line computes both from the counts its author reports and the clock it reads for the elapsed time, the rate over its window, which reaches back to the latest report at least 10 seconds older than the newest and never past a report whose count went backward, so reports a minute apart are measured over that minute, and the time left counting down between reports, so it adds no timer. Neither shows until the reports span a second, and neither shows on an end line or where the line does not draw. The progress view receives both whether or not `estimate` is set, and no progress event carries them.
_Avoid_: ETA (a moment, where the time left is a span), speed, throughput

**Progress log**:
The lines a progress line's author adds through `log()`, one line, text that holds several, or an async iterable of text such as a child program's output. Where the line draws, its newest lines, 5 by default, show under it as dim rows, each clipped to one row, and older ones scroll out; the rows a line draws are its share of the terminal's height, which the run's open lines divide among them. An end, a skip, or a clear removes them. A failure, a warning, or a cancellation writes the lines the line kept, the newest 1000 by default, above its end line through `out.error` or `out.warn`, where they stay in scrollback, and says how many earlier lines were dropped. A task whose tree draws holds them until its root writes the tree, and they go unwritten when a group above the task succeeds or is skipped, or when the task is cleared. Where the line does not draw, nothing shows while it runs, and the kept lines are written on the same ends. No progress event carries a log line.
_Avoid_: Task log, output pane, transcript

**Task group**:
A progress line and the tasks opened under it through `task()`, to any depth. A task is a full progress line with the same handle, whose depth is one more than its parent's. Every line with tasks heads a group of its own, whose collapse and `keepTasks` are its own. The line `progress()` opened and every task under it, at every depth, are one tree, and that line is the tree's root, its depth 0. The root's region draws the whole tree as one frame, each task indented two columns for each level in the order the tasks opened, and each task reports its own progress events through a region of its own that never draws. A finished task's end line that its tree shows while the root runs is a finished row, drawn on one row as a running line is, which gives way first to the terminal's height. A task still open when its parent ends takes the parent's end. A group that ends as a success or a skip leaves its own end line alone, unless its `keepTasks` keeps its tasks, and one that fails, warns, or is cancelled keeps them under it. Where the tree does not draw, each line writes its plain lines when they happen, a task's text stepping in after the glyph, inside the message, so an application's lane override draws them. The author's code decides what runs when.
_Avoid_: Task list, subtask tree, steps, job (for the group), root Command (for a tree's root)

**Progress style**:
The spinner frames, their interval, and the bar cells every progress line of an application draws with, set by the optional `progressStyle()` plugin in the shape of a cli-spinners entry, `{ frames, interval }`. One call may pass its own spinner, and without the plugin the library's defaults apply.
_Avoid_: Theme (for the style), spinner theme, progress theme

**Manifest**:
A machine-readable [projection](plugins/manifest.md) of the built application for the routed Command. It tells a caller how to construct inputs and what outputs and failures to expect. Other projections read the Command graph directly.
_Avoid_: Schema (for the whole document), spec, descriptor, tool listing

**Input schema**:
The JSON Schema an input's validator publishes through the Standard JSON Schema channel, or core publishes for a native content path, carried on the Command graph as a core fact so every projection reads what the input accepts. It describes one supplied value rather than an action's transformed value or content handle, and a multiple option or variadic argument publishes the same schema for each value. It is unknown, not unconstrained, where neither the validator nor core publishes one. A published input schema is sound: every accepted value satisfies it, so it may be looser than validation and never stricter.
_Avoid_: Constraint facts, choices, enum fact, shape (for the graph fact)

**Plugin**:
A frozen, explicitly installed value with a fixed identity that contributes options, one middleware, lifecycle hooks, extensions, views and view overrides, a configuration source, Commands attached to the root, or a slot claim through the same public contract first-party packages use. Its code runs where core calls it, at a hook or inside an invocation. Core installs none by default.
_Avoid_: Extension (for the whole plugin), addon, bundled plugin

**Identity**:
The string that names a plugin, an extension, or a declared view, fixed at the `plugin()`, `extension()`, or `view()` call that declares it. By convention it is an npm package name, scoped or unscoped, then zero or more kebab-case subpath segments joined by `/`, such as `help`, `@acme/config`, or `@loomcli/plugins/help/page`. It keys contributions and prefixes the declaring package's diagnostic rule identities, which add a rule name.
_Avoid_: Name (when the key is meant), id (in prose)

**Plugin identity**:
A plugin's identity. By convention it is the package name, or the package name with a kebab-case subpath when one package ships several plugins, and the plugin's extensions and views take it as their prefix.
_Avoid_: Plugin name (when the key is meant), id (in prose)

**Contribution**:
One thing a plugin adds to an Application: an option, a middleware, a lifecycle hook, an extension, a declared view, a view override, a configuration source, a Command attached to the root, or a slot claim. Contributions compose in installation order.
_Avoid_: Registration, feature

**Lifecycle hook**:
A function a plugin supplies for a [specific event](core/lifecycle-hooks.md), such as attaching a Command, judging the built graph or observing a log event. Middleware wraps an invocation and can decide whether to continue.
_Avoid_: Event handler, listener, callback, plugin API

**Slot**:
A core-declared position that exactly one plugin may claim. A second claim is a declaration error. The theme and the configuration source are the slots.
_Avoid_: Singleton, capability (for the position)

**Configuration source**:
The one optional `source` a plugin definition declares, which answers for configuration-bound options: those carrying a value of the plugin's own binding extension. It may also declare `schema`, the configuration's Standard Schema, whose JSON Schema core publishes as the graph's `configuration` fact and never validates with. Core loads it lazily only when such an option is still unfilled after argv and the environment and holds no environment fault, calls it once, and fills each option it answers, with a label core prints in failure messages. A fill the option's validator rejects is dropped and the option falls back as if no tier supplied it, unless its answer is marked strict, when the rejection fails the run as an environment fill's does. Core holds no store, file format, or path grammar; the plugin owns what the binding means.
_Avoid_: Config loader, config provider, settings store

**Dotenv file**:
One of the files in the working directory from which the dotenv plugin imports every variable the process has not set, unless an allow list or a deny list narrows the import: `.env`, `.env.<mode>`, `.env.local`, and `.env.<mode>.local`, from least to most specific, the more specific file winning. It adds variables before inputs are read and leaves existing values, including empty values, unchanged. A value may reference another variable, and an unquoted value ends at any `#`.
_Avoid_: Configuration file (for this file), env source, input-source tier

**Dotenv mode**:
The value of `NODE_ENV` in the environment the dotenv plugin receives, which names the mode files `.env.<mode>` and `.env.<mode>.local`. With `NODE_ENV` unset or empty there is no mode and no mode file, and under the mode `test` the plugin skips `.env.local`. A dotenv file never sets the mode.
_Avoid_: Environment (for the mode), stage, profile

**Configuration file**:
The one file the first-party configuration plugin reads in a run, JSON, or TOML or YAML when the application passes that format's configuration reader, never merged with another: the file `--config` names, or the file the author's variable names, or else the first found in the configuration scopes the author chooses: the walk from the start directory up to below the home directory, to the ceiling, or to a root marker, then the home file, then the XDG user file. A run under `--no-config` reads none. A JSON file may hold comments and trailing commas. Only the file `--config` names can fail a run for being missing; a broken file found any other way warns and leaves the run with no configuration, unless the plugin's `strict` setting is on, when it fails the run with the failure class and code of a broken named file. Under `strict`, a value in whichever file the run reads can fail it too.
_Avoid_: Config, settings file, rc file, dotfile

**Configuration scope**:
One of the places the configuration plugin's lookup looks, which the author chooses for an application: the project scope is the walk up from the start directory, for an application run from a project, and the user scope is the home file and then the XDG user file, for an application run from the operator's shell. The project scope is always read before the user scope, and an application that names none reads both. `--config` and the author's variable belong to no scope.
_Avoid_: Config level, search strategy, layer

**Root marker**:
A name, such as `package.json` or `.git`, whose presence in a directory ends the configuration plugin's project walk after it looks in that directory, so a file above the project is never read. The author names it with `root`; with none, the walk runs to the directory below home, to the ceiling, or to the filesystem root.
_Avoid_: Project root (for the marker), stop file, boundary file

**Ceiling**:
A directory a process handle may name, which core copies into `host.ceiling`, above which the configuration plugin's project walk never looks: the walk looks in the ceiling itself and in no ancestor of it, and ends at whichever stop it meets first, below home, the ceiling, a root marker, or the filesystem root. The real process's handle names none, and `mockProcess()` names its working directory unless the test names a higher one, so a test's walk never reads a file above its sandbox. It bounds the walk alone, not the user scope or any other read.
_Avoid_: Sandbox (for the ceiling), walk limit, boundary

**Configuration schema**:
The one Standard Schema an author writes for the whole configuration file, in which every object key outside an array item or a record value is optional so that an empty file passes. Application code reads its output as the configuration's provided value. The configuration plugin passes it to the configuration source with a `$schema` property added, so core publishes the file's JSON Schema as the graph's `configuration` fact, which the manifest prints.
_Avoid_: Section schema, config type, settings schema

**Dropped value**:
A value in the configuration file that is set aside so that its fallback applies: removed from the configuration when the configuration schema rejects it, and kept there but not given to an option that cannot take it or whose validator rejects it. It never fails the run and is named at `-v` alone, except where the configuration plugin's `strict` setting covers it: there the value fails the run instead of dropping.
_Avoid_: Invalid config, lenient input, ignored key (for an unknown key, which has its own entry)

**Unknown key**:
A key in the configuration file that a closed object of the configuration schema's published JSON Schema does not list. It is no dropped value: it never fails the run unless the configuration plugin's `strict` setting covers it, and it is named at `-v` alone, in a line of its own, where the schema publishes a JSON Schema. Under a schema that publishes none, such as valibot's, it is named at no verbosity, and `strict` cannot fail the run on it.
_Avoid_: Ignored key, invalid key, extra key

**Start directory**:
The directory the configuration walk begins in: the value of the configuration plugin's directory option when the author declares one and the operator gives it, and the working directory otherwise. It never changes `host.cwd`.
_Avoid_: Project root, base directory, cwd (for the start directory)

**File pattern**:
The configuration plugin's `file` setting: a file name or relative path whose last segment's extension alone may be `*` or a brace list such as `{toml,yaml}`, naming candidates in order. In each directory the plugin looks in, the first present candidate is the file it finds, and it warns about every other present one. A literal extension locks the file's format.
_Avoid_: Glob (for the whole setting), wildcard path, file mask

**Configuration reader**:
The parser of one configuration file format beyond JSON, which an application passes to the configuration plugin in `formats`: `toml` from `@loomcli/plugins/config/toml` reads `.toml` files, and `yaml` from `@loomcli/plugins/config/yaml` reads `.yaml` and `.yml` files. The plugin reads JSON itself and imports no reader, so an application bundles only the parsers it passes, and one that passes none reads JSON alone. A file pattern names a TOML or YAML file only with its reader passed, and `*` names the passed readers' extensions and then JSON's. A reader loads its parser only when a run reads a file of its format.
_Avoid_: Format plugin, parser setting, loader

**Middleware**:
A plugin’s part in the [chain](core/middleware.md) that wraps an invocation. Middleware can take over or call `next()` and handle the outcome. Only always-active middleware runs on an [unknown command](core/middleware.md#options-on-an-unknown-command).
_Avoid_: Hook, interceptor, terminal option, handler (for the chain entry)

**Activation**:
A middleware's declared condition for running and loading: a list of its plugin's own option names, any of which being present activates it, or always. Present means supplied as a token or filled by the input-source stage, never by a default.
_Avoid_: Trigger, gate, filter

**Provider**:
A value of its own that hands an action a typed value, such as a database pool, a session, or data derived from validated global options. It has a name, a lifetime, the providers it uses, and an opener, the function its `load` imports, which builds the value from the global options it states, and it may declare a `close`. A Command or the Application's root opts in to a provider through `uses`; no plugin or Application installs one. A provider gives a value, where a middleware wraps a run.
_Avoid_: Context provider, service, resource, contribution, dependency injection

**Provided value**:
The value a provider's opener built, which an action reads under `provided` by its provider's name when its Command opts in. Core builds it at the dispatch boundary and closes it at the end of its lifetime, through the provider's `close` or the disposal protocol.
_Avoid_: Context value, injected value, resource

**Ephemeral**:
The default provider lifetime: the value is built at a run's dispatch boundary and closed when that run's action settles, so each nested `invoke` builds its own.
_Avoid_: Per-request, transient, scoped

**Persistent**:
The provider lifetime of the outermost run, the `run()` or `app.invoke` call that every action's `invoke` nests inside: the value is built the first time a run inside it needs it, shared by every nested `invoke`, and closed when the outermost run's action settles. It never outlives the outermost run, so it is not a process lifetime.
_Avoid_: Singleton, global, process-wide, cached

**Extension**:
A typed fact a plugin defines for a Command, option or argument. A declaration carries the value under the extension’s identity. See [extensions](core/extensions.md) for how authors and plugins supply values.
_Avoid_: Metadata, annotation, field, decorator

**Collecting extension**:
An [extension](core/extensions.md#collecting-extensions) that accumulates one value per contributing layer in order. Within one layer, the last value for that identity wins.
_Avoid_: Contribution queue, queue, channel, contribution (for one value)

**Supplier**:
The author or a plugin whose lifecycle hook gives a value to a collecting extension.
_Avoid_: Contributor, producer, publisher

**Core fact**:
A fact core owns on the Command graph, such as an option’s input schema. Projections can read it independently of each other, even when only a plugin uses it.
_Avoid_: Built-in metadata, reserved field

**Plugin Command**:
A Command a plugin lists under its definition's `commands`, which core attaches to the root ahead of the application's own Commands. It is an ordinary Command in every other way: every Command rule applies to it, every projection reads it without a special case, and the graph does not record which plugin attached it. Its action's `log` alone names that plugin, from a record core keeps beside the graph. The application cannot rename or remove it.
_Avoid_: Plugin subcommand, built-in command, contributed command

**Core**:
The part of each implementation that owns declarations, graph build, invocation, host capture, output, failures and the plugin contract. Core installs no plugins.
_Avoid_: Framework (for the package), runtime, engine

## Releases

**Release unit**:
A set of packages that share one version, changelog, set of change fragments and tag. This repository’s TypeScript workspace has two, the libraries and the Loom tool, as the [release workflow](maintaining/release-workflow.md#release-units) describes.
_Avoid_: Lane, release train, package group

**Participating library**:
A publishable first-party package under the workspace directory's `packages/` other than the `@loomcli/loom` tool, included in the libraries' synchronized version and package set.
_Avoid_: Release target, public workspace

**Workspace directory**:
The directory that holds this repository’s `pnpm-workspace.yaml`, `packages/`, `.changes/` and `CHANGELOG.md`. The TypeScript release commands and PR guard run there and name paths relative to it.
_Avoid_: Repository root (for the workspace), package directory

**Public export**:
A name a published library's entry points export. Every public export is judged as a function or constant, an input type, an output type, or a class the author may or must not subclass, and a change to it is classified by that judgment.
_Avoid_: Public surface (for exported names alone), internal export, private export

**Input type**:
A public type whose values an author may hand to a Loom function, so the author may have created them, such as `CommandOptions`, `PluginDefinition`, a view, a validator, or a testing builder's input. A type that goes both ways is an input type unless only Loom can create its values, and a new required member on one is breaking.
_Avoid_: Author-built type, construction type, supplied type

**Output type**:
A public type whose values Loom hands to the author's code as a parameter, a context member, or a result, and which no author hands back unless only Loom can create its values, such as `Command` or `Plugin`. The author reads it and may pass it to their own functions, and a new member on it is not breaking.
_Avoid_: Sealed type, core-built type, received type

**Change fragment**:
A pending record of one pull request's consumer-visible changes and any required migration, kept in a package's fragment folder, `.changes/` unless the toolchain configuration file names another, until a cut consumes it. Its kind is breaking, feature, or fix.
_Avoid_: Changeset, release note draft

**Breaking fragment**:
A change fragment, named `breaking.<slug>.md`, for a change that forces a consumer to change its code or requirements. It carries a migration section, and its minimum bump is the major version from `1.0.0` and the minor below it.
_Avoid_: Major fragment, breaking changeset

**Feature fragment**:
A change fragment, named `feature.<slug>.md`, for a compatible addition. Its minimum bump is the minor version.
_Avoid_: Minor fragment, enhancement

**Fix fragment**:
A change fragment, named `<slug>.md` with no kind prefix, for a compatible correction. Its minimum bump is the patch version.
_Avoid_: Patch fragment, bugfix

**Ordinary fragment**:
A feature or fix fragment. The [package changelog](toolchain/changelog.md) specifies the minimum version change for each kind.
_Avoid_: Patch fragment, minor fragment

**Fragment minimum**:
The lowest release part a cut may choose under the [version rules](toolchain/changelog.md). A prerelease such as `0.12.0-rc.1` meets a `0.12.0` minimum.
_Avoid_: Computed version, minimum bump (for the version)

**Prerelease cut**:
A package cut to a version with a SemVer prerelease part, such as `0.11.0-rc.1`. It sets the version and writes no changelog section, and the fragments stay pending until a stable cut consumes them.
_Avoid_: Release candidate cut (for every prerelease), preview cut

**Shared version**:
A package's version carried by other `package.json` files, or other `Cargo.toml` files in a Rust package, that its `loom.config.json` lists under `sharedVersion`, which one cut sets together, so several binaries ship from one tag. In a Rust package the cut also sets, in the listed files, the version requirement of each path dependency on a package it versions.
_Avoid_: Synchronized version (this repository's release set), workspace version

**Release cut**:
The reviewed commit that consumes a release unit's pending change fragments and sets its version and changelog for one release. The [PR guard](maintaining/pr-guards.md#release-prs) limits what can change in it.
_Avoid_: Version bump, release build

**Cut commit**:
The first-parent commit on `main` that set a release unit's current version. For the libraries it is the material-change baseline for the next cut. The release workflow publishes a unit only while the files its build reads are unchanged since that commit.
_Avoid_: Release tag, version tag, tagged commit

**Material change**:
A change to a library, a library dependency, or a shared build input that can affect the library's published contents.
_Avoid_: Direct change, visible change

**Replacement cut**:
The ordinary release cut that follows an abandoned unpublished version or a defective published one. It takes a version above the one it supersedes and never rewrites, republishes, or retags that version.
_Avoid_: Retry, rebuild, republish, repair

**Packed consumer**:
A throwaway package that installs the tarballs a release would publish, compiles against their declarations, and runs what it built as processes under Node and Bun. It is the closest proof of what an author installs from the registry, and it runs on every pull request that changes code and before every publication.
_Avoid_: Smoke test, integration package, runtime fixture

**Attestation**:
A statement, signed through Sigstore, that a run of a GitHub Actions workflow built a release asset with a given name and SHA-256 digest. Its certificate names the workflow file, the repository the run belongs to, and the ref the run started on. A release workflow makes one with `actions/attest-build-provenance`, and GitHub stores it. When the author sets `attestation`, self-update verifies one before it downloads the asset: from the workflow the author pinned, run in the application's repository on the release's own tag. Where `SHA256SUMS` proves that an asset is the file the release lists, an attestation shows which workflow run built it, not who started that run. The value the author passes to turn this on is the attestation setting, not an attestation.
_Avoid_: Signature (for the whole bundle), provenance (for the attestation), checksum

**Release asset**:
One platform's binary on an application's GitHub Release of the tag `v<version>`, or `<tag prefix>v<version>`, named `<name>-<os>-<arch>`, where `<name>` is the release name, with `-musl` for a musl Linux build, and listed with its digest in the release's `SHA256SUMS`. The installer script and self-update read this shape; each repository's own release workflow publishes it.
_Avoid_: Artifact, download

**Release name**:
The application's name in its release assets, `<name>-<os>-<arch>`, and in a release binary's default path: `loom build --name`, else the `name` key of `loom.config.json`, else the name `package.json` `bin` gives. The Homebrew formula and the npm target install the command under it; the installer script requests its asset by it and installs under the name `loom init` scaffolds with.
_Avoid_: Binary name, asset prefix

**Tag prefix**:
The text before `v<version>` in the tag of each of a package's releases, set by the `tagPrefix` key of `loom.config.json` for a repository that releases several packages or languages under their own tags, such as `typescript/` in `typescript/v0.21.0`. The installer script and the Homebrew formula read it for a release a version names, and a release build bakes it into the release facts, where self-update reads it for every release it looks up, downloads, or names; with none, the tag is `v<version>`.
_Avoid_: Tag namespace, release prefix

**Homebrew formula**:
A Ruby file in a Homebrew tap that describes how to install and test an application. `loom release formula` renders it from the release's package metadata and the checksums of the macOS and glibc Linux release assets.

**Self-update**:
The plugin Command that replaces the running binary with a verified release asset from the application's GitHub repository, the newest on its release channel or a version the operator names. It replaces only a binary whose installation record reads the method `script` and whose digest still matches, rewrites `install.json` afterwards, and keeps no copy of what it replaced.
_Avoid_: Auto-update, upgrade (for the Command), updater

**Update notice**:
The one `out.info` message the self-update plugin prints on stderr after the action of a run at a terminal, when its cache names a newer release on the running binary's release channel. A detached copy of the application refreshes the cache about once a day, so no run waits on the network, and the author or the operator can turn notices off.
_Avoid_: Update check (for the line), nag, banner

**Update check**:
The self-update plugin's look for a newer release behind the update notice: the middleware reads the cache, `update.json`, and starts a detached refresh of it when it is stale. The `-v` and `-vv` lines name it, such as `Read the update check from <cache>.` and `Skipped the update check: CI is set.`; the line the check may print is the update notice.
_Avoid_: Update notice (for the check), version check, update poll

**Service unit**:
The file that has the platform supervise one of the application's own Commands, named by the application's reverse-DNS label. For a **user service** it is a systemd user unit on Linux or a launchd user agent on macOS, and for a **system service**, which starts at boot and runs as an account the operator names, a systemd system unit or a launchd daemon. The service plugin writes it, runs `host.program` with the declared argument words, and starts, stops, restarts, reports, and removes it.
_Avoid_: Daemon (for the file), job, supervisor config

**Start window**:
The three seconds between the service plugin's two readings of a unit when it confirms a start or checks a running service with `status --check`. The plugin compares the process ids and restart counts the manager reports.
_Avoid_: Observation window, startup timeout, grace period, health check

**Install start**:
When a service unit that `install` put in place starts: `now`, after a start window that passed, or `at-login`, for a launchd agent installed with no login session, which starts at the user's next login. It is the `start` member of the install result.
_Avoid_: Activation (that is a middleware's condition)

**Agent skill**:
A folder of instructions a coding agent loads to use the application, holding `SKILL.md` and any reference files beside it, named by a skill name of lowercase letters, digits, and hyphens. The application ships its skills inside itself, and the skills plugin writes each one where agents read it as a whole folder, with a command reference for each Command the skill selects, so an installed skill speaks the surface of the binary that installed it.
_Avoid_: Prompt, plugin (for the folder), instructions file

**Agent target**:
One of the folder layouts agents read skills from: `claude`, which Claude Code alone reads, and `agents`, the shared folder that Codex and other agents following the Agent Skills standard read. Each has a global folder under the user's home and a project folder at a repository's root.
_Avoid_: Host (the process environment), agent (for the folder), provider

**Skill state**:
What `skills status` reports for one skill at one agent target: `missing`, nothing at its folder's path, for a default skill or one the installation record lists; `available`, nothing at the path of an optional skill the record does not list; `unmanaged`, something there that nothing records as the skill's folder, at global scope because the installation record does not list it, and at project scope because it is not a folder; `modified`, a recorded folder whose generated command reference changed on disk since the install wrote it; `stale`, a folder that lacks a file the running version installs, holds one with other content or another executable bit, or still holds a recorded file the running version no longer installs; or `current`, none of these. The first that applies wins, in that order. An edit to an author's file, such as `SKILL.md`, reads `stale`, never `modified`, an entry the record does not list changes no state, and project folders, which have no record, are never `modified`. `unmanaged` says only that nothing records what is at the path; it is unrelated to `loom init`'s Managed file, under [Toolchain](#toolchain), whose edited copies init calls drifted.
_Avoid_: Drift, sync state, outdated (for stale), dirty or edited (for modified)

**Optional skill**:
An agent skill whose entry in the skills plugin's settings sets `optional`, so `skills install` writes it only when the operator names it. Every other declared skill is a **default skill**, which an install that names none writes.
_Avoid_: Extra skill, disabled skill, recommended skill

**Skills folder**:
The folder an application names in the skills plugin's `folder` setting, each directory directly inside it one agent skill named for the directory. A source run and a test read it from disk, and `loom build` carries it into the bundle or binary it builds.
_Avoid_: Skills directory, operator skills path, `paths.skills`; not the folder an agent target reads installed skills from

## Toolchain

**Package directory**:
The directory of the nearest `package.json` or `Cargo.toml` at or above where a `loom` command runs. Every command acts on that one package, never on a repository as a set of packages.
_Avoid_: Project root, workspace, repository root

**Language adapter**:
The part of the `loom` toolchain that does, for one implementation's applications, the jobs that differ by language: building a binary, scaffolding a new application, writing the version into the package's manifest, and loading the application to read its command graph. The manifest that depends on Loom's core decides which adapter serves a package; every other toolchain job is the same in every language.
_Avoid_: Language plugin, backend, driver, cargo loom

**Reader crate**:
The throwaway crate the Rust language adapter writes under a package's Cargo target directory to read the application's command graph for `loom docs` and `loom skills export`. It depends on the library target by path and on the Loom crates the package resolves, calls `application()`, and writes what it read to a result file; it runs no action, and nothing of it reaches the binary an operator runs.
_Avoid_: Helper crate, shim, probe binary

**Toolchain configuration file**:
`loom.config.json`, the configuration file the `loom` bin reads at or below the package directory and never above it. Its `paths` key names where the package keeps what the bin reads and writes, each path defaulting to the convention and resolving against the package directory, `paths.skillRoot` among them except when it holds `<repository>`. `paths.skillRoot` is the one key `loom init` itself may write. The file's `postInstall` key holds the post-install command and message, and its `npm` key turns on the launcher package and platform packages. A command option beats the file, and the file beats the convention.
_Avoid_: Loom config, toolchain settings, rc file

**Entry**:
The module that calls `run()`, by default `src/main.ts`, or the toolchain configuration file's `paths.entry`, and in a Rust package the binary target's root, by default `src/main.rs`. `loom build` bundles from it in a TypeScript package and cargo builds it in a Rust one, and a test never imports it, because importing it runs the application.
_Avoid_: Main file, bin script

**Application module**:
The module that exports the Application, by default `src/application.ts`, or the toolchain configuration file's `paths.application`, and in a Rust package the library's `application` module, by default `src/application.rs`. A test imports it and passes the Application to the assembly check, which reads every fault, and a `node` or `bun` bundle carries it beside the entry, so a caller imports the built Application with its baked release facts.
_Avoid_: App file, application entry

**Scaffold file**:
A file or `package.json` key `loom init` writes once, when it is missing, and never overwrites or tracks, because it is the author's code from the moment it is written, such as `src/application.ts`.
_Avoid_: Template, generated file, boilerplate

**Managed file**:
A file `loom init` keeps current, such as the fragment guide, marked by a header that holds a checksum of its content, and in a skill's file the version of the `loom` that wrote it. Init re-renders it while the checksum matches, removes an unedited one in a skill's folder that the running version no longer renders, leaves a skill a newer `loom` wrote, and warns once it drifts; deleting the header makes it the author's file.
_Avoid_: Generated file, owned file, vendored file

**Skill root**:
The directory under which `loom init` writes the skills it manages: each skill's folder at `.agents/skills/<name>/` and a relative symbolic link to it at `.claude/skills/<name>`. `paths.skillRoot` in the toolchain configuration file names it, as a path or as `<repository>`: the nearest directory at or above the package that holds `.git`, or else a workspace file, or with neither the package directory. Without the key, init finds that directory, confirms it at a terminal, and writes the answer as the key; off a terminal the skill root is the package directory.
_Avoid_: Skills root, repository root (for the setting), skills folder, agent target

**Authoring skill**:
The skill `loom init` writes as managed files under the skill root, which teaches a coding agent to author a Loom application: how the parts fit, which the code and its doc comments do not show. It is written by hand, never generated, and its `metadata.version` names the release of its own language it was last reviewed against. Each language has its own, named for the language: the TypeScript one is `loom-typescript`, at `.agents/skills/loom-typescript/`, and the Rust one is `loom-rust`, at `.agents/skills/loom-rust/`. Init removes the TypeScript one's earlier `loom` folder.
_Avoid_: Loom skill, author guide

**Changelog skill**:
The skill `loom init` writes as a managed file at `.agents/skills/loom-changelog/` under the skill root, which teaches a coding agent to record change fragments and cut a version. Its text names no package's paths, so one copy serves every package that shares the skill root: it tells the agent to work in the package being changed and read that package's paths from its toolchain configuration file.
_Avoid_: Changelog guide, release skill

**Cargo launcher**:
The Rust program in the `loomcli` crate that runs the [standalone Loom toolchain](toolchain/install.md#install-loom-with-cargo) as `loom` or `cargo loom`. It selects the version pinned in the Cargo manifest or its own fixed default. It is published with each tool release, at the [tool's version](maintaining/release-workflow.md#the-cargo-launcher).
_Avoid_: Launcher package, language adapter

**Launcher package**:
The npm package, named for the application's own package, that `loom build --target npm` writes when `loom.config.json` sets `npm.launcher`. It holds a Loom-rendered Node.js launcher as its bin and lists each platform package as an optional dependency at the exact version. When the launcher runs, it finds the platform package that matches the host, at its own version, and replaces itself with that package's binary, passing its arguments, or, on a Node without `process.execve`, runs the binary as a child and ends as the child ended. It has no dependencies and no install script.
_Avoid_: Wrapper package, shim, meta package, root package

**Platform package**:
An npm package named `<pkg>-<os>-<arch>`, with `-musl` for a musl Linux build, after the release asset it matches, that holds one platform's compiled binary for the launcher package `<pkg>`. Its `os`, `cpu`, and, on Linux, `libc` fields let the package manager install only the one that matches the host. It links no bin of its own.
_Avoid_: Binary package, native package, optional package, platform target

**Installer script**:
The managed `install.sh` that `loom init` renders for an application with a GitHub repository. Under POSIX `sh` on Linux and macOS it installs the platform's release asset, verified against the release's `SHA256SUMS`, and writes `install.json` in the installation record with the method `script`, so self-update may later replace the binary. When `loom.config.json` declares them, it runs its post-install command and prints its post-install message. Under `--unmanaged` it installs a side copy instead, writes no record, and runs no post-install command.
_Avoid_: Installer (alone), bootstrap script, setup script

**Post-install command**:
The one command a package declares as argument words in `postInstall.command` of `loom.config.json`, such as `setup`, that the installer script runs as the installed binary once the binary is verified, placed, and recorded. The script announces it first, gives it the operator's terminal or `/dev/null` as stdin, warns and still succeeds when it fails, and skips it under `--skip-post-install`; self-update never runs it. What it writes is the application's.
_Avoid_: Post-install hook, setup hook, install script, lifecycle script

**Post-install message**:
The text a package declares in `postInstall.message` of `loom.config.json` that the installer script prints last, each line opening with the application's name, whether the post-install command ran, failed, or was skipped.
_Avoid_: Caveats, notes, install notice

**Lint rule**:
A check over an application's source, shipped in Loom's lint plugin for ESLint and oxlint, that guides an author where a type cannot express the rule, in the editor and in CI. Unlike a diagnostic rule, it reports source before anything runs, and adding one changes Loom's public surface.
_Avoid_: Diagnostic rule (for a lint rule), `loom check`

**Assembly check**:
The check from `@loomcli/testing` that a test runs to prove an Application assembles: it applies every build rule except the validation of declared defaults and implied values, and fails the test with each fault's Developer Diagnostic.
_Avoid_: `loom check`, smoke test, health check

**Built context**:
The context `@loomcli/testing` builds for one author function, an extracted action handler, a middleware, an `onFailure` hook, a provider's opener, a view, or an `onEnvironment` hook, so a unit test calls that function with no Application. The test states the function's input records whole, typed as the context types them, and every member it does not state does nothing, gives an inert answer, or throws a sentence telling the test to state it. Nothing in it comes from core: no host, style, measure, or default.
_Avoid_: Fake context, stub context, mock context (a mock is a process handle)

**Process test**:
A test that starts the application as a child process, kept for behavior only a process has, such as a real signal and its exit status, a pseudo-terminal, a real shell, or stdio framing. Every other test runs the application in the test's own process through `run()` or `invoke` on a process handle, usually a mock, or calls one author function with a built context.
_Avoid_: End-to-end test, integration test, acceptance test

## Implementations

**Implementation**:
Loom written natively in one programming language, such as TypeScript or Rust.

**Parity**:
The [operator experience and capabilities](core/architecture.md#what-implementations-share) that implementations share, with each language’s deliberate deviations documented separately.

**Reference implementation**:
The implementation through which shared features enter first. TypeScript fills that role. Its public tests supply evidence for the shared behavioral contract.
