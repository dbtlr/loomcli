---
description: The @loomcli/prompts reference. The six question kinds an action asks, text, secret, confirm, select, multiselect, and editor, the choices a select or multiselect offers and how it searches them or reads them from a source, how an editor question opens the operator's editor on a private temporary file and lends it the terminal, how a question links a local option or an argument, how the run's interaction decision resolves it, the keys and sequences the reader reads, how a paste reads, how a typed line is edited, what each kind draws and accepts and how its frame fits one row, how each kind asks line by line under the plain switch or TERM=dumb, and how a question leaves the terminal, and the progress lines an action shows around its work, their style plugin, their view, and their plain lines off a terminal.
binds: mixed
---

# Prompts reference

`@loomcli/prompts` is a library an action imports to ask an operator a question at a terminal and to show [progress](#progress) around its work. Questions and progress lines need no plugin: an application installs nothing to use them, and the library registers no option. The one plugin it ships, `progressStyle()`, is optional and sets how progress lines look across the application. Core supplies what a question reads, the run's [interaction decision](../core/interaction.md), the [`supplied`](../core/interaction.md) record, [`out.region`](../core/output.md#live-region), [`out.lendTerminal`](../core/output.md#lending-the-terminal), [`host.spawn`](../core/host.md#child-programs), and `cancel()`, and the library owns the key reader, the frames, and the progress timer.

```ts
import { Application, Command } from '@loomcli/core';
import { interaction } from '@loomcli/plugins/interaction';
import { confirm, secret, select, text } from '@loomcli/prompts';
import { oneOf, port } from '@loomcli/validators';

const setup = new Command('setup')
  .option('backend', { type: 'string', validate: oneOf(['sqlite', 'postgres']), required: 'non-interactive' })
  .option('database-url', { type: 'string' })
  .option('port', { type: 'string', validate: port(), required: 'non-interactive' })
  .action(async (context) => {
    await context.out.info('Mimir keeps its work state in a database.');
    const backend = await select(context, {
      message: 'Storage backend',
      choices: ['sqlite', 'postgres'],
      option: 'backend',
      skipIfSupplied: true,
    });
    const url = backend === 'postgres'
      ? await secret(context, { message: 'Postgres connection URL', option: 'database-url', skipIfSupplied: true })
      : undefined;
    const listen = await text(context, { message: 'Service port', option: 'port', default: '4317', validate: port() });
    const install = await confirm(context, { message: 'Install the background service?', default: true });
    // ...
  });

export const app = new Application('mimir', { plugins: [interaction()] }).command(setup);
```

At a terminal this run reads, once every question is answered:

```text
$ mimir setup
ℹ Mimir keeps its work state in a database.
? Storage backend · postgres
? Postgres connection URL
? Service port · 8080
? Install the background service? · yes
✔ Mimir is set up.
```

With `--no-input`, `--backend` and `--port` are required before the action runs, `--database-url` is required when the action reaches its question, and the unlinked confirm fails with `InteractionUnavailableError`.

## Calling a question

Each kind is a function of the action context and one settings object, and returns a promise of the answer.

```ts sketch
type LinkKey<Options> = keyof Options & string;
type Answer<Inputs, Key, Output> = [Key] extends [never]
  ? Output
  : Output | Inputs[Key & keyof Inputs];
// A linked select or multiselect answers its input's value; an unlinked one, its choices' values.
type ChoiceAnswer<Options, Key, Args, Argument, Output> = [Argument] extends [never]
  ? [Key] extends [never]
    ? Output
    : Options[Key & keyof Options]
  : Args[Argument & keyof Args];

function text<
  Options,
  const Key extends LinkKey<Options> = never,
  Output = string,
  Args = unknown,
  const Argument extends LinkKey<Args> = never,
>(
  context: ActionContext<Args, Options, unknown>,
  settings: TextSettings<Key, Output, Argument>, // validate?: StandardSchemaV1<string, Output>
): Promise<Answer<Args, Argument, Answer<Options, Key, Output>>>;
function secret<
  Options,
  const Key extends LinkKey<Options> = never,
  Output = string,
  Args = unknown,
  const Argument extends LinkKey<Args> = never,
>(
  context: ActionContext<Args, Options, unknown>,
  settings: SecretSettings<Key, Output, Argument>,
): Promise<Answer<Args, Argument, Answer<Options, Key, Output>>>;
function confirm<Options, const Key extends LinkKey<Options> = never>(
  context: ActionContext<unknown, Options, unknown>,
  settings: ConfirmSettings<Key>,
): Promise<Answer<Options, Key, boolean>>;
function select<
  Options,
  const Entry extends ChoiceEntry = ChoiceEntry,
  const Key extends LinkKey<Options> = never,
  Args = unknown,
  const Argument extends LinkKey<Args> = never,
>(
  context: ActionContext<Args, Options, unknown>,
  settings: SelectSettings<Key, Entry, Argument>,
): Promise<ChoiceAnswer<Options, Key, Args, Argument, ChoiceValue<Entry>>>;
function multiselect<
  Options,
  const Entry extends ChoiceEntry = ChoiceEntry,
  const Key extends LinkKey<Options> = never,
  Args = unknown,
  const Argument extends LinkKey<Args> = never,
>(
  context: ActionContext<Args, Options, unknown>,
  settings: MultiselectSettings<Key, Entry, Argument>,
): Promise<ChoiceAnswer<Options, Key, Args, Argument, ChoiceValue<Entry>[]>>;
function editor<
  Options,
  const Key extends LinkKey<Options> = never,
  Output = string,
  Args = unknown,
  const Argument extends LinkKey<Args> = never,
>(
  context: ActionContext<Args, Options, unknown>,
  settings: EditorSettings<Key, Output, Argument>, // validate?: StandardSchemaV1<string, Output>
): Promise<Answer<Args, Argument, Answer<Options, Key, Output>>>;
```

Each signature above takes the whole action context, and any action context fits, a Command's without the [passthrough mode](../core/options.md#passthrough) included, because the slice reads `passthrough` as optional. The parameter the package declares is `PromptContext<Options, Args>`, the slice of the action context a question reads, which the root export holds so a helper that asks several questions can name the context it passes on:

```ts
import { select, text, type PromptContext } from '@loomcli/prompts';

interface DeployOptions {
  region: string | undefined;
  name: string | undefined;
}
const regions = ['us-east', 'eu-west'];

async function askTarget(context: PromptContext<DeployOptions>) {
  const region = await select(context, { message: 'Region', option: 'region', choices: regions });
  const name = await text(context, { message: 'Service name', option: 'name' });
  return { name, region };
}
```

The type tests prove the generic plumbing against the action context's real parameters; the results above are what it must produce. `Args` and `Argument` follow every type parameter a kind already had, so a call that passes type arguments explicitly keeps compiling. Select's second type parameter is the type of one entry of its list, a [choice or a separator](#choices), and `ChoiceValue` reads the answer's values from it. A string is its own entry and value, so `select<Options, 'sqlite' | 'postgres'>` keeps compiling and answers that union, and `select<Options, 'sqlite' | 'postgres', 'backend'>` keeps compiling and answers the option's value type, under [Resolving a question](#resolving-a-question).

| Setting          | Kinds                  | Meaning                                                                                     |
| ---------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `message`        | All                    | The question's title, a marked string of one line.                                          |
| `option`         | All                    | The key of the local option the question links.                                             |
| `argument`       | All but confirm        | The name of the routed Command's argument the question links.                               |
| `skipIfSupplied` | All                    | `true` skips the question at a terminal when the linked input was supplied. Needs `option` or `argument`. |
| `default`        | All but secret         | The question's own default: a string for text and editor, a Boolean for confirm, a choice's value for select, and a list of choice values for multiselect. |
| `validate`       | Text, secret, editor   | A Standard Schema value that checks a submitted answer and may transform it.                |
| `extension`      | Editor                 | The [file](#the-file)'s extension, such as `.md`, so the editor picks its syntax highlighting. |
| `choices`        | Select, multiselect    | A list of [choices](#choices) and separators, with at least one choice that is not disabled. |
| `search`         | Select, multiselect    | `true` filters `choices` as the operator types, under [Searching](#searching).              |
| `source`         | Select, multiselect    | A function that returns the choices for a search term, under [Searching](#searching). Never beside `choices`. |
| `min`            | Multiselect            | The fewest choices Enter submits, 0 when omitted.                                           |
| `max`            | Multiselect            | The most choices the operator can select, no limit when omitted.                            |

Question validation receives the captured Loom run context through the Standard Schema options channel, with `phase: 'question'`. A question linked to an option identifies its local option, a question linked to an argument identifies its argument with `kind: 'argument'`, and an unlinked question identifies its title with `kind: 'question'`. The host, route, passthrough tail, and supplied values come from the same run, with separate copies for each validator call. Shipped validators such as `path()` and `dateTime()` use the host's working directory and time zone. A skipped question never calls its question validator.

Secret declares no `default`, and its types reject one.

The types reject `choices` beside `source`, `search` beside `source`, which always searches, `min` and `max` on select, a `default` that is not one of the choices' values, a choice object without a `label` whose `value` is not a string, and, on a linked question, a choice or a `source` result whose `value` is not a string.

The return type is the question's own output: the validator's output for text, secret, and editor, or `string` without one, `boolean` for confirm, the union of the choices' values for an unlinked select, and an array of that union for an unlinked multiselect. A linked text, secret, editor, or confirm question can also return the linked input's validated value, so `Answer` adds the option's or the argument's action value, `undefined` included, because a validator may return `undefined` for a supplied value. The union collapses when the two agree, as `port()` on both the option and the question does. A linked select or multiselect returns the linked input's validated value whether it asks or not, under [Resolving a question](#resolving-a-question), so `ChoiceAnswer` is the option's or the argument's action value alone: `string | undefined` for an option with no validator, the validator's output type for one with a validator, and an array of it for a multiple option or a variadic argument.

## Choices

```ts sketch
interface ChoiceDetails {
  readonly description?: string;
  readonly disabled?: boolean | string; // a string is the reason
}
// The string values among Value, and every string when Value is unknown.
type StringValue<Value> = unknown extends Value ? string : Extract<Value, string>;
type ChoiceObject<Value = unknown> =
  | (ChoiceDetails & { readonly value: StringValue<Value>; readonly label?: string })
  | (ChoiceDetails & { readonly value: Value; readonly label: string });
interface Separator {
  readonly separator: string;
}
type Choice<Value = unknown> = StringValue<Value> | ChoiceObject<Value>;
type ChoiceEntry<Value = unknown> = Choice<Value> | Separator;
type ChoiceValue<Entry> = Entry extends Separator
  ? never
  : Entry extends string
    ? Entry
    : Entry extends { readonly value: infer Value }
      ? Value
      : never;
type ChoiceSource<Value = unknown> = (
  term: string,
  options: { readonly signal: AbortSignal },
) => readonly ChoiceEntry<Value>[] | PromiseLike<readonly ChoiceEntry<Value>[]>;

// Not exported: the list a question reads, and the string values a linked question takes.
type ChoiceList<Entry> =
  | { readonly choices: readonly Entry[]; readonly search?: boolean; readonly source?: never }
  | {
      readonly source: (
        term: string,
        options: { readonly signal: AbortSignal },
      ) => readonly Entry[] | PromiseLike<readonly Entry[]>;
      readonly choices?: never;
      readonly search?: never;
    };
type LinkedChoices<Key, Argument> = [Key | Argument] extends [never]
  ? unknown
  : { readonly choices?: readonly ChoiceEntry<string>[]; readonly source?: ChoiceSource<string> };

type SelectSettings<Key = never, Entry extends ChoiceEntry = ChoiceEntry, Argument = never> =
  Link<Key, Argument> &
    ChoiceList<Entry> &
    LinkedChoices<Key, Argument> & {
      readonly message: string;
      readonly default?: NoInfer<ChoiceValue<Entry>>;
    };
type MultiselectSettings<Key = never, Entry extends ChoiceEntry = ChoiceEntry, Argument = never> =
  Link<Key, Argument> &
    ChoiceList<Entry> &
    LinkedChoices<Key, Argument> & {
      readonly message: string;
      readonly default?: readonly NoInfer<ChoiceValue<Entry>>[];
      readonly min?: number;
      readonly max?: number;
    };
```

`Link` is the existing union that admits `option`, `argument`, or neither, with `skipIfSupplied` beside a link. `ChoiceList` admits `choices` or `source`, never both, so `choices` is optional on `SelectSettings` and `MultiselectSettings`, and code that reads `settings.choices` from either type checks that it is present. A choice object has a `label` that is optional exactly when its `value` is a string: `ChoiceObject<string>` admits `{ value: 'a' }`, and `ChoiceObject<number>` requires `label`. `Choice` is a string or a choice object, and a separator is not a choice, so the list's entry type, which admits both, is `ChoiceEntry`.

```ts
import { multiselect, select, type PromptContext } from '@loomcli/prompts';

enum Feature { Backups, Telemetry }

export async function choose(context: PromptContext<unknown>) {
  const engine = await select(context, {
    message: 'Storage backend',
    choices: [
      'sqlite',
      { value: 'postgres', label: 'PostgreSQL', description: 'A server you run or rent.' },
      { separator: 'Hosted' },
      { value: 'neon', label: 'Neon', disabled: 'needs an account' },
    ],
  }); // 'sqlite' | 'postgres' | 'neon'
  const features = await multiselect(context, {
    message: 'Features',
    choices: [{ value: Feature.Backups, label: 'Backups' }, { value: Feature.Telemetry, label: 'Telemetry' }],
    min: 1,
  }); // Feature[]
  return { engine, features };
}
```

Select and multiselect offer the same choices, so one list serves either kind.

- **A string.** A string choice is shorthand for a choice whose value and label are that string.
- **A choice object.** `value` is what the question returns, `label` is what the frame and the answered line draw, `description` draws under the list while the choice is highlighted, and `disabled` draws the choice dimmed, with its reason, where navigation never stops. A choice is disabled when `disabled` is `true` or a string, and a nonempty string is its reason. The types require `label` unless `value` is a string, and a string `value` without a `label` is its own label.
- **A separator.** `{ separator: 'Hosted' }` draws a dimmed row of its text between choices. It is never highlighted, selected, or returned, and an empty string draws an empty row. The entry is a plain object rather than a class instance, so a `source` returns it as data and a list needs no import.
- **Any value.** An unlinked question's `value` may be any type, and the answer is the chosen choice's `value` itself. A linked question's values are strings, because a supplied value is a string: with `option` or `argument`, the types reject a choice whose `value` is not a string.
- **Matching a value.** An unlinked question's `default` matches the choice whose `value` is `Object.is` the default, or, for multiselect, each element of the default. A linked question's prefill, the raw supplied value, its `default`, or its input's declared default, matches the choice whose `value` is the same string. A value that matches no choice matches nothing, and two choices with one value match the first. A prefill list that names one value twice, such as `--feature a --feature a`, matches its choice once, and the choice counts once toward `max`.
- **Plain text.** A label, a description, a reason, and a separator's text are plain text, because a `source` often builds them from data. They are not marked strings, so they carry no styles, and an override of `questionFrame` styles them. The default views draw each as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it, in the frame and in the answered line, as they draw a typed line, so a control character or a bidirectional control in a label shows as its escape, such as `\u001b`, and never styles, moves, or reorders the frame. Fitting measures that escaped form. A static search matches the raw label, before escaping.
- **The answer's types.** Select infers its entry type from `choices` or from the `source` result under `const` inference, and `ChoiceValue` reads the values from it: a string adds its literal, a choice object adds its `value`'s type, and a separator adds nothing. So the first call above answers `'sqlite' | 'postgres' | 'neon'`, and the choices `[{ value: 1, label: 'One' }, { value: { id: 2 }, label: 'Two' }]` answer `1 | { readonly id: 2 }`. A `source` answers the values its result declares, so one typed `ChoiceSource<Repository>` answers `Repository`. A linked question answers its input's value type instead, under [Resolving a question](#resolving-a-question).

## Linking an input

A question links at most one input of the routed Command: `option` names a local option, and `argument` names an argument. The types admit the keys of the action's `options` for `option` and of its `args` for `argument`, and they reject `option` and `argument` together, `argument` on confirm, and `skipIfSupplied` without either. The runtime link check refuses an option that declares an [arity](../core/options.md#option-value-arity), whose tuple, or list of tuples on a multiple option, no question kind answers. A linked argument works as a linked option does throughout [Resolving a question](#resolving-a-question): its raw supplied value prefills the question, and its validated value answers a skipped one. A multiselect links a list, a multiple string option or a variadic string argument, whose raw tokens preselect the choices they match and whose validated list answers a skipped question. A linked select or multiselect that asks passes each chosen value through its input's own validator, so its answer is that input's validated value either way.

```ts
import { Command } from '@loomcli/core';
import { text } from '@loomcli/prompts';
import { url } from '@loomcli/validators';

const clone = new Command('clone')
  .argument('url', { required: 'non-interactive', validate: url() })
  .action(async (context) => {
    const source = await text(context, { message: 'Repository URL', argument: 'url', skipIfSupplied: true });
    // ...
  });
```

`app clone https://example.com/repo.git` skips the question, `app clone` at a terminal asks it, and `app clone --no-input` fails before the action with `Argument "url" requires a value when input is not interactive. Supply a value for "url".`

`option` is the name the action reads the option by. At the call, the library finds the option through the context's [`ownOption`](../core/plugin-contract.md#a-plugins-own-names), so a question in a plugin Command's action keeps its link when the application renames the option. `ownOption` is optional in `PromptContext`, and a context built by hand without it finds the option by its public name in `context.command`. When the application [removed](../core/plugin-contract.md#a-removed-option) the plugin's option, the link is the undeclared-option fault below, and never reaches another owner's option of that name. The library then checks the declaration and throws a `DeclarationError` under the rule [`@loomcli/prompts/link`](../core/diagnostics.md#loomclipromptslink) for each of these, which a run reports with exit 1:

- **A declared input.** The linked key is a local option the routed Command declares, or the linked name is an argument it declares: `The question "Repository URL" links argument "url", which Command "clone" does not declare.`, corrected by `Link an argument of the routed Command.` An undeclared option keeps its sentence, `... links option "port", which Command "setup" does not declare.`, corrected by `Link a local option of the routed Command.`
- **A local option.** The linked option is not a global option.
- **One string value.** A text, secret, select, or editor question links a string option or a string argument that takes one value, never a multiple, arity, content, or counted option and never a variadic or content argument. The sentence names the input, `The question "Tags" links option "tag", which is not a string option that takes one value.` or `The question "Files" links argument "files", which is not a string argument that takes one value.`, and both read the correction `Link a string option or argument that takes one value.`
- **A list of string values.** A multiselect question links a multiple string option or a variadic string argument, never an option or argument that takes one value, an arity option, and never a content or counted option or a content argument. The sentence names the input, `The question "Features" links option "feature", which is not a multiple string option.` or `The question "Files" links argument "file", which is not a variadic string argument.`, and both read the correction `Link a multiple string option or a variadic string argument.`
- **A Boolean.** A confirm question links a Boolean option and no other.
- **Choices.** A select or multiselect question with `choices` can be answered, which a computed list may fail before the question resolves. It offers at least one choice that is not disabled: `The select question "Storage backend" has no choice that is not disabled.`, or `The multiselect question "Features" has no choice that is not disabled.`, each corrected by `Supply at least one choice that is not disabled.` A multiselect's `min` is at most its `max`: `The multiselect question "Features" has min 3 above max 2.`, corrected by `Set min at or below max.` And it offers at least `min` choices that are not disabled: `The multiselect question "Features" has min 3 and 2 choices that are not disabled.`, corrected by `Supply at least min choices that are not disabled.` A question with `source` is checked for its `min` and `max` alone, because its choices arrive as the operator types.

The rule's explanation reads `A question asks in one line of prose and links at most one local option or argument of the routed Command, of the kind the question accepts, and a select or multiselect question offers enough choices that are not disabled to be answered.` The types reject the other malformed settings, such as `skipIfSupplied` without a link, `option` beside `argument`, a `default` that is not one of the choices' values, a `default` on secret, a choice whose `value` is not a string on a linked question, `choices` beside `source`, and a `validate` that is not a Standard Schema value, so they get no rule. The root Command reads as `the root Command`.

## Resolving a question

A question first reads the run's interaction decision, `context.interactive`, and the linked input's raw value: `context.supplied.options[option]` for an option and `context.supplied.args[argument]` for an argument, each `undefined` when the input was omitted or left to its declared default, and `[]` for a multiple option or a variadic argument. A multiselect's linked input is supplied when its raw list is not empty, and an empty raw list is neither a supplied value nor a prefill.

A link to an [option without CLI input](../core/options.md#options-supplied-by-the-host) always follows the interaction-off column, even at a terminal. It never asks for or displays the host value. On omission it uses [the guidance for that option](../core/interaction.md#missing-options-without-cli-input), even when interaction is on. Other questions keep the run's interaction decision.

| Linked input             | Interaction on, `skipIfSupplied` | Interaction on, without it | Interaction off             |
| ------------------------ | -------------------------------- | -------------------------- | --------------------------- |
| Supplied                 | Skipped                          | Asked, prefilled           | Skipped                     |
| Not supplied             | Asked                            | Asked                      | Missing-input error, exit 2 |
| No link                  | Asked                            | Asked                      | `InteractionUnavailableError`, exit 1 |

- **Skipped.** The question draws nothing and returns the linked input's validated value, `context.options[option]` or `context.args[argument]`. The question's own validator does not run.
- **Asked.** The prefill is the first that applies: the raw supplied value, the question's `default`, the linked input's declared default, or none. An empty raw list, which an omitted multiple option or variadic argument reads, does not apply, so the order moves on to the question's `default` and then the declared default, and either preselects at a multiselect whose input was omitted. A Boolean option's implicit absent value is never a default. A select highlights the choice its prefill matches, under [Matching a value](#choices), and the first choice that is not disabled when the prefill matches none or matches a disabled one. A multiselect's prefill is a list, and it starts with each choice the list matches selected, once each, in the list's order, except a disabled choice and any match past `max`. Under a `source`, the prefill matches the result of the first call, under [Searching](#searching). Secret takes no prefill: asked, it starts empty even when its input was supplied, and only `skipIfSupplied` or interaction off answers it from the input. An editor's prefill is the text its [file](#the-file) starts with, and it starts empty with none. An accepted prefill is a submitted answer and passes through `validate` as a typed one does, or through the linked input's validator at a select or multiselect.
- **A supplied value that selects nothing.** A raw supplied value that a select does not highlight or a multiselect does not select, because it matches no choice, after a `source`'s lookup under [Searching](#searching), matches a disabled choice, or falls past `max`, is named in the issue the first frame after the prefill resolves draws. A value that matches no choice or a disabled one reads `Cannot select "mysql". Choose from the list.`, or `Cannot select "foo", "neon". Choose from the list.` for several. A value that matches a choice the multiselect could select, but falls past `max`, is in the list, so its sentence names the limit and the way past it instead: `Cannot select "neon": at most 3 can be selected. Deselect a choice to select it.`, or `Cannot select "neon", "redis": at most 3 can be selected. Deselect a choice to select one.` for several, with `max` in place of 3. When both apply, the issue holds both sentences, the list's first. Each such value appears once, in supplied order, quoted and drawn as `escapeControlCharacters` writes it. So an operator who supplied a value and was asked anyway sees what the question could not take before an Enter answers without it. A `default` that selects nothing is the author's, and draws no issue.
- **The linked input's validator.** Select and multiselect take no `validate` of their own, and no validator sees a multiselect's whole list. An unlinked one returns the chosen values themselves. A linked one that asks calls core's `validateLinkedValue(context, { message, option }, value)`, or `{ message, argument }` for an argument, once for each chosen value, as its raw string, under [Validation](../core/validation.md#validation-context). The linked input's validator checks one value per call, just as it does for a collected input, with the options `questionValidationOptions` builds for the same link: `phase: 'question'` and the input's identity, as every linked question's validator reads. Their `supplied` is a copy of the run's supplied inputs, so for the linked input it holds the raw value the operator supplied, or `undefined` or `[]` when it was omitted, never the selection: a validator there cannot read the other chosen values, as an invocation's validator reads the whole raw list. An input that declares no validator passes each value unchanged, and the result types each output as one element of the input's value, `LinkedValue`, so the answer needs no type assertion. A context core did not build, such as an `actionContext` whose `graph` is not one `inspect()` returned, throws rather than pass a value unvalidated, under the same section. A multiselect validates its values in selection order and stops at the first rejection. A rejection keeps asking, with the term, the highlight, and the selection kept, and draws the first issue's message, after the rejected choice's label and `: ` at a multiselect: `Telemetry: Not available on this plan.` The answer is the validators' outputs, in selection order at a multiselect.
- **Skipped, for a list.** A skipped select or multiselect returns the linked input's validated value, which for a multiple option or a variadic argument is the list each value of which passed the same validator, so asked or skipped, a linked question's answer is its input's value, the type `ChoiceAnswer` names. A multiselect's `min` and `max` bound what the operator selects at a terminal, never a skipped question's list.
- **Missing input.** For a link to an option without CLI input, the rule above the table applies. For other links the question throws core's ordinary `InputError` for its input, which [`missingInputError`](../core/interaction.md) builds: `missingInputError(context, option)` for an option, `Option "--database-url" is required when input is not interactive. Supply a value.`, named by its public name under an invocation by name, and `missingInputError(context, { argument })` for an argument, `Argument "url" requires a value when input is not interactive. Supply a value for "url".` A multiselect's multiple option reads `Supply at least one value.`, and its variadic argument `requires at least one value`, as core's own sentences for them do. For argv, a confirm's Boolean option reads `Supply "--install" or "--no-install".` in place of `Supply a value.`, naming the spellings its polarity accepts. Under an invocation by name, the fix remains `Supply a value.` A default never answers here. An input that declares `required: 'non-interactive'` never reaches this row, because core reports it before the action.
- **Interaction unavailable.** `InteractionUnavailableError` extends `FatalError` with the failure code `interaction-unavailable` and exit 1. Its sentence names the question and the routed Command: `The question "Install the background service?" needs an interactive terminal, and this run is not interactive. Run "mimir setup" at a terminal.`
- **A Command that needs a terminal.** An action that works only at a terminal, whatever questions it asks, such as a full-screen view, declares [`needsTerminal()`](../core/commands.md#a-command-that-needs-a-terminal) on its Command. Core then refuses the run before the action where stdin or stderr is not a terminal or the run is under CI, with `TerminalUnavailableError`, exit 1, and `--no-input` does not refuse it, because the interaction mark turns questions off and says nothing about the terminal.

A [`source`](#searching) is never called when the question does not ask, so a skipped question, a missing input, and an unavailable interaction call no author code. An editor question that does not ask starts no editor and creates no file. An invocation by name, and so every MCP tool call, is not interactive, so a select or multiselect resolves there by the last column, as every kind does.

## Reading keys

Each kind reads keys from stdin in raw mode, through one reader that every question of the run shares, whether it redraws or asks [line by line](#asking-line-by-line), except while an editor question's editor runs, under [Lending the terminal to the editor](#lending-the-terminal-to-the-editor). The reader turns the bytes a terminal sends into keys, in the encodings xterm-compatible terminals, rxvt, and the Linux console send, so the keys an operator presses in a shell work in a question. A read is one chunk of bytes the reader receives from stdin. In the table, CSI is `\u001b[` and SS3 is `\u001bO`.

| Key                         | Bytes the reader reads as the key                                               |
| --------------------------- | ------------------------------------------------------------------------------- |
| Enter                       | `\r`, `\n`, or `\r\n`, which reads as one Enter                                 |
| Backspace                   | `\u007f`, and `\b`, which is also Ctrl-H                                        |
| Delete                      | CSI `3~`                                                                        |
| Tab                         | `\t`, which is also Ctrl-I                                                      |
| Escape                      | A lone ESC, `\u001b`, under [A lone Escape](#a-lone-escape), which is what terminals send; also CSI `27u`, the form the kitty keyboard protocol sends once an application enables it, which Loom never does |
| Up, Down, Right, Left       | CSI or SS3 followed by `A`, `B`, `C`, or `D`                                    |
| Home                        | CSI `H`, SS3 `H`, CSI `1~`, and CSI `7~`                                        |
| End                         | CSI `F`, SS3 `F`, CSI `4~`, and CSI `8~`                                        |
| Ctrl-Right, Ctrl-Left       | CSI `1;5C` and CSI `1;5D`, and SS3 `c` and SS3 `d`, as rxvt sends them          |
| Alt-Right, Alt-Left         | CSI `1;3C` and CSI `1;3D`, and Right or Left with an [Alt prefix](#sequences), `\u001b\u001b[C` and `\u001b\u001b[D`, as rxvt sends them |
| Alt-Backspace               | ESC followed by `\u007f` or `\b`                                                |
| A paste                     | CSI `200~`, the pasted text, and CSI `201~`, under [Pasting](#pasting)          |
| Ctrl and a letter           | The letter's code with its upper three bits cleared, `\u0001` for Ctrl-A through `\u001a` for Ctrl-Z, except the bytes a row above names |
| Alt and a character         | ESC followed by a printable character other than `[`, `O`, `]`, `P`, `_`, and `^`, as a terminal that sends Meta as ESC writes it |
| A printable character       | Each code point from U+0020, Space, upward, other than U+007F and the C1 controls U+0080 through U+009F |

- **Interrupt keys first.** Core reads Ctrl-C, Ctrl-\\, and Ctrl-Z out of each read before the reader sees it, under [Leaving a question](#leaving-a-question), so no kind reads them as keys.
- **A key a kind does not list is ignored.** Enter submits, and the submitted answer, typed or an accepted prefill, passes through `validate` when the question has one. A rejected answer keeps what was typed and shows the first issue's message on the line below until the next Enter, which either accepts an answer or replaces the issue. Keys that arrive after an Enter, typed ahead or pasted without bracketed paste, stay queued for the run's next question, except after a secret, under [Pasting](#pasting), and keys still queued when the action ends are discarded.
- **Escape cancels nothing.** Escape never cancels a question and never ends the run, so an operator who presses it out of habit from an editor loses no answer. Ctrl-C is the one key that cancels. Escape's one meaning is to clear the search term of a select or multiselect that [searches](#searching), and every other kind and state ignores it.

### Sequences

An ESC starts what the byte after it says:

| Byte after the ESC                       | What the ESC starts                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| `[`                                      | A CSI sequence                                                                     |
| `O`                                      | An SS3 sequence                                                                    |
| `]`, `P`, `_`, or `^`                    | An OSC, DCS, APC, or PM string                                                     |
| ESC that starts a CSI or SS3 sequence    | An Alt prefix: the sequence is its key with Alt                                    |
| Any other ESC                            | Nothing: the first ESC is the Escape key, and the second starts what its own next byte says |
| `\u007f` or `\b`                         | Alt-Backspace                                                                      |
| Another printable character              | Alt and that character                                                             |
| Any other control byte                   | Nothing: the ESC is the Escape key, and the byte reads on its own                  |
| None, because the ESC ends the read      | What the next read says, under [A lone Escape](#a-lone-escape)                     |

- **The CSI grammar.** A CSI sequence is CSI, then any run of parameter bytes, 0x30 through 0x3F (`0` through `9`, `:`, `;`, `<`, `=`, `>`, and `?`), and intermediate bytes, 0x20 through 0x2F (Space and `!` through `/`), in any order, then one final byte, 0x40 through 0x7E (`@` through `~`). The sequence is every byte from the ESC through the final byte.
- **The SS3 grammar.** An SS3 sequence is SS3, then any run of parameter and intermediate bytes in any order, then one final byte, in the byte ranges and with the unlisted-sequence rule a CSI sequence uses, so a modified function key an older xterm sends, such as SS3 `2P` for Shift-F1, reads as one key.
- **The Linux console's function keys.** CSI followed directly by `[` and then one byte from 0x40 through 0x7E is one key, as the Linux console sends F1 through F5, CSI `[A` through CSI `[E`. No kind reads it, so it is ignored.
- **Strings.** An OSC, DCS, APC, or PM string is its introducer, then any bytes, up to BEL, `\u0007`, or ST, `\u001b\\`, whichever comes first, for every kind of string. The reader reads it whole and ignores it, so a reply that arrives after core's [background query](../core/background.md) stopped reading, such as an OSC 11 color report later than the query's deadline, never types into a question.
- **Unlisted sequences.** A complete CSI or SS3 sequence the key table does not list, such as Shift-Left, CSI `1;2D`, or F5, CSI `15~`, is read whole and ignored, so its bytes never reach a typed line. An arrow with a modifier parameter other than 3 and 5 is such a sequence, and so is a sequence whose parameter bytes follow its intermediate bytes.
- **An Alt prefix.** An ESC directly before the ESC of a CSI or SS3 sequence makes the sequence its key with Alt, as rxvt and a terminal that sends Meta as ESC write Alt with a cursor key. Right or Left with an Alt prefix is Alt-Right or Alt-Left. Every other key with an Alt prefix, such as Alt-Up or Alt-Delete, is read whole and ignored.
- **A sequence spans reads.** Once a CSI sequence, an SS3 sequence, or a string has started, the reader keeps its place in it across reads, with no timer, until the sequence ends, as the reader already keeps an unfinished CSI sequence. So a sequence a slow link splits across reads reads as one key, and the trailing bytes of a sequence never become text.
- **A malformed sequence.** A byte that cannot belong to the sequence ends it. In a CSI or SS3 sequence that is any byte outside 0x20 through 0x7E: a control byte, ESC included, DEL, or a code point from U+0080 upward. In a string it is a C0 control byte other than BEL and ESC, DEL, or an ESC not followed by `\`. The reader drops the sequence read so far and then reads that byte normally, as if it were the first byte of a read: ESC starts a new sequence, Enter submits, Backspace deletes, and a code point from U+0080 upward is text. A terminal never sends such a byte inside a sequence, so it is the operator's own key, and it keeps its meaning. The bound is the operator's next key of that kind: a sequence left unfinished by a lost byte swallows the bytes after it until the next control key, which acts, or, in a CSI or SS3 sequence, until the next letter, whose byte is a final byte and ends the sequence with it.

### A lone Escape

The reader's 50-millisecond window decides one thing alone: whether an ESC that ends a read is the Escape key.

- **Held.** An ESC that ends a read is held, together with the ESC before it when the two could form an Alt prefix. A read that arrives within 50 milliseconds continues it under [Sequences](#sequences), so `\u001b` and then `[A` in the next read is Up. When 50 milliseconds pass with no read, each held ESC is the Escape key.
- **Only there.** An ESC with a byte after it in the same read never waits, and a sequence that has started never waits either: it spans reads under [Sequences](#sequences).
- **At a release.** A held ESC belongs to the run's keys, not to a question, so it outlives the release of stdin when a question closes, as typeahead does. The reader keeps the time it held the ESC: when the next read arrives, for the same question or a later one, an ESC held 50 milliseconds or longer is the Escape key, and one held for less continues under [Sequences](#sequences). So `x\r\u001b` that answers one question, followed 200 milliseconds later by `b\r` at the next, answers `b`, while a sequence a slow link splits across the release still reads as one key.
- **Not a limit.** The window is the reader's own timing for telling one key from another, not a limit on the operator: its timer runs only while an ESC is held, is unref'd, and is cleared when the reader releases stdin.

## Pasting

- **Bracketed paste.** While the reader holds stdin in raw mode, it puts the terminal in bracketed paste mode, so a terminal that supports the mode wraps each paste in CSI `200~` and CSI `201~` and the reader tells pasted text from typed keys. The library writes CSI `?2004h` with the sequence that hides the cursor when the reader enters raw mode, and CSI `?2004l` on every path that leaves raw mode, under [Leaving a question](#leaving-a-question), so the terminal never keeps the mode after a question.
- **One key.** The bytes between the two markers are one paste key, which spans reads as a sequence does. Inside it the reader looks for CSI `201~` alone: an ESC that does not start it is dropped, and the bytes after that ESC are pasted text.
- **What a paste inserts.** Text, secret, and confirm insert a paste at the cursor as one edit, after three changes to its text, and so does a select or multiselect that searches, into its search term. It ends at its first line break, `\r`, `\n`, or `\r\n`, and that line break and everything after it are discarded, never queued for a later question, so a paste never submits and a trailing line break adds nothing. Each tab becomes one space, because the field has no tab stops and the Tab key would copy the question hint. Every other control character, C0, DEL, and C1, is dropped. A select or multiselect that does not search ignores a paste, and so does an editor question.
- **Without bracketed paste.** A terminal that ignores the mode sends a paste as plain bytes, and the reader reads them as typed keys: printable characters insert, a line break is Enter, which submits, a tab is the Tab key, and the keys after that Enter stay queued for the run's next question.
- **After a secret.** When a secret's answer is accepted, every key still queued from the read that held its Enter is discarded, a sequence or a paste that read started included. One still open when the answer is accepted keeps its place, under [A sequence spans reads](#sequences), and yields no key when it ends in a later read, so its trailing bytes never become text and the rest of a multi-line paste never lands in a question that echoes it. The reader cannot tell a typed key from a pasted one there, so the discard reaches keys typed ahead in that read too. A rejected secret discards nothing, so its next answer may follow in the same read. Text, confirm, select, and multiselect keep the keys queued after their Enter, because what the operator pasted or typed into them is already on the screen, and an operator may type or paste the next answer ahead.

## Editing a typed line

Text, secret, and confirm hold a typed line: the text typed so far and a cursor. A select or multiselect that searches holds its search term as a typed line, with the exceptions [Searching](#searching) lists. The cursor is a grapheme index, from 0, before the first grapheme, to the line's grapheme count, after the last. A grapheme is an extended grapheme cluster, as `Intl.Segmenter` segments text with `granularity: 'grapheme'`, so an emoji or a letter with a combining accent moves and deletes as one.

| Keys                                   | Effect on the typed line                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------- |
| A printable character                  | Inserts the character at the cursor                                          |
| A paste                                | Inserts the paste's first line at the cursor, under [Pasting](#pasting)      |
| Left, Ctrl-B                           | Moves the cursor one grapheme left                                           |
| Right, Ctrl-F                          | Moves the cursor one grapheme right; on an empty text line, copies the question hint |
| Alt-B, Ctrl-Left, Alt-Left             | Moves the cursor to the start of the letter-or-number word before it         |
| Alt-F, Ctrl-Right, Alt-Right           | Moves the cursor to the end of the letter-or-number word after it            |
| Home, Ctrl-A                           | Moves the cursor to the start of the line                                    |
| End, Ctrl-E                            | Moves the cursor to the end of the line                                      |
| Backspace                              | Deletes the grapheme before the cursor                                       |
| Delete                                 | Deletes the grapheme at the cursor                                           |
| Ctrl-D                                 | On an empty line, ends input; otherwise, as Delete                           |
| Ctrl-W                                 | Deletes from the start of the whitespace word before the cursor to the cursor |
| Alt-Backspace                          | Deletes from the start of the letter-or-number word before the cursor to the cursor |
| Ctrl-U                                 | Deletes from the start of the line to the cursor                             |
| Ctrl-K                                 | Deletes from the cursor to the end of the line                               |
| Tab                                    | In text, copies the question hint into an empty line; otherwise, nothing     |
| Enter                                  | Submits the line                                                             |

- **Bounds.** A move or a deletion with nothing in its direction does nothing: Left and Backspace at 0, and Right, Delete, and Ctrl-K at the end. Right on an empty text line that shows a question hint copies the hint, as Tab does, and so does Ctrl-F, because it is the same key, as fish accepts an autosuggestion with Right and Ctrl-F alike.
- **Whitespace words.** Ctrl-W reads words as readline's `unix-word-rubout` does: a whitespace grapheme is one whose first code point has the Unicode `White_Space` property, and a whitespace word is a run of graphemes that are not whitespace. The start of the whitespace word before the cursor is found by moving left over whitespace graphemes and then over the others, and stops at 0.
- **Letter-or-number words.** Alt-Backspace, Alt-B, Alt-F, Ctrl-Left, Ctrl-Right, Alt-Left, and Alt-Right read words as readline's `backward-kill-word`, `backward-word`, and `forward-word` do: a word grapheme is one whose first code point is a letter or a number, Unicode general category `L` or `N`, and every other grapheme, whitespace, punctuation, and symbols, separates words. The start of the word before the cursor is found by moving left over separators and then over word graphemes, and stops at 0. The end of the word after the cursor is found by moving right over separators and then over word graphemes, and stops at the end.
- **The two side by side.** With the cursor at the end of `connect postgres://db.local:5432/app`, Ctrl-W leaves `connect `, Alt-Backspace leaves `connect postgres://db.local:5432/`, and a second Alt-Backspace leaves `connect postgres://db.local:`.
- **Where the cursor lands.** Every edit replaces one range of the line, the cursor's position for an insertion, with new text, which is empty for a deletion. Afterward the cursor sits at the first grapheme boundary of the new line at or after the end of the new text, so a combining mark typed after a letter joins it, and the cursor stays after the combined grapheme.
- **What a line holds.** A line holds the printable characters the key table reads and the text a paste inserts, so no C0 control, DEL, or C1 control ever enters it or the answer: no key types one, and a C1 code point only arrives from a terminal sending 8-bit controls, which Loom never enables. The bidirectional controls and marks, U+202A through U+202E, U+2066 through U+2069, U+200E, U+200F, and U+061C, and the separators U+2028 and U+2029 are text: they enter the line and the answer as typed or pasted, because a right-to-left input method types the marks, the answer is the text the operator gave, and the question's validator may reject them. The default view draws a grapheme that holds one of them as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it, such as `\u200f`, so none reorders or breaks the frame, and the frame's fitting measures that drawn form.
- **Nothing else.** The line keeps no history, so Up and Down do nothing in it, beyond moving a search's highlight, and it has no kill ring, so Ctrl-Y yanks nothing. Ctrl-T, Ctrl-L, undo, and a vi mode are not keys of a typed line.

## The kinds

- **Text.** Edits a typed line. The prefill is its question hint: with an empty line, the question hint draws dimmed and Enter accepts it. The first character typed replaces the question hint, and a line emptied again shows it again. Tab, or Right or Ctrl-F on the empty line, copies the question hint into the line with the cursor at its end, so the operator edits the default rather than retyping it, and Enter then submits the line as edited. A question with a question hint cannot submit the empty string, so an author who needs blank as an answer omits the default. Without a prefill, Enter on an empty line submits the empty string, and the validator decides whether it is valid.
- **Secret.** Edits a typed line with every key text has but Tab, and with nothing echoed: the frame does not change while the operator types or moves the cursor, and no frame shows a question hint, a mask, the length, or the cursor's place. The typed value reaches no view. The editing keys still work on the hidden line, so an operator who knows a typo can Ctrl-U and type again, as at a shell's password prompt.
- **Confirm.** Edits a typed line. Enter accepts `y`, `yes`, `n`, and `no` in any case. Enter on an empty line accepts the prefill when there is one, and otherwise shows the issue `Type y or n.`, as any other text does. Its legend reads `[Y/n]` for a yes prefill, `[y/N]` for a no prefill, and `[y/n]` with none, and the view receives it as `hint`. The legend names the keys and is not text the line can hold, so Tab, Right, and Ctrl-F on an empty line do nothing.
- **Select.** Moves a highlight through its choices, under [Moving through choices](#moving-through-choices), and Enter selects the highlighted choice and returns its value. At most seven rows, choices and separators, show at once, fewer when stderr has fewer rows, and the window scrolls with the highlight. A dim `↑ 3 more` or `↓ 5 more` line marks the rows hidden in that direction. The highlighted choice's description draws under the list, and the last line is the key help `↑↓ move · Enter select`. When even one choice with the ordinary frame cannot fit, the frame turns compact, under [Fitting a list](#fitting-a-list). The clipping uses the view context’s `columns`, which is stderr’s width by the rule in [Width, padding, and multiline lanes](../core/styles.md#width-padding-and-multiline-lanes), because a question draws on stderr: the real width, narrowed by a smaller valid `COLUMNS`, or `COLUMNS` alone on a terminal that reports no width. Each frame reads `columns` and `rows` when it draws, so the select window’s visible count follows a resize at the next frame, and a question does not redraw by itself on a resize. The default view clips at 80 columns when `columns` is `undefined`. That 80-column fallback applies to clipping alone: the select window’s height estimate assumes no wrapping when `columns` is `undefined`. The returned value is always the choice's `value`, never a clipped label.
- **Multiselect.** Moves a highlight as select does and keeps a selection, the choices the operator has selected, in the order they were toggled on, whether they come from `choices` or a `source`. Without a search, Space toggles the highlighted choice in and out of the selection, and Tab toggles it too, so Tab is the one toggle key that works at every multiselect and an operator who learned it in a search keeps it. With a search, `search: true` or a `source`, Tab toggles and Space types into the term, under [Searching](#searching), as fzf's multi-select toggles with Tab. Enter submits the selection, the empty list included when `min` is 0, and returns the selected choices' values in the selection's order, through the linked input's validator when it links one. With fewer than `min` selected, Enter keeps asking and draws the issue `Choose at least 1.`, with `min` in place of 1. With `max` selected, a choice outside the selection cannot be toggled in: it draws dimmed, navigation still reaches it, and a toggle on it does nothing until a toggle out of the selection makes room, while the key help's count reads `3/3 selected`. Its window, markers, description, compact frame, and issues follow select's rules, and its key help reads `↑↓ move · Space toggle · Enter submit`, then the count, `· 2 selected`, or `· 2/3 selected` with a `max`. The answered line joins the selected labels with `, `, and an empty selection answers the empty string, which the default view draws as a dim `none` rather than in `highlight`, so it never reads as a choice labelled `none`. The view tells it by the answered line's `kind`, so a text question's empty answer still draws as the empty string.
- **Editor.** Waits for Enter, which opens the operator's editor on a [private temporary file](#the-file) that holds the prefill, and answers the text the file holds when the editor exits, under [The editor question](#the-editor-question). Its answered line draws the answer's first line and a count of the others.
- **A list's issue.** A select's or multiselect's issue, from `min`, an empty search, the linked input's validator, or a supplied value that selects nothing, draws on the line below the key help and stays until the next Enter, as every kind's issue does, or until the next key that changes the term or the selection, whichever comes first. A navigation key keeps it. So `No choice can be selected. Change the search.` clears as the operator changes the search.

### Moving through choices

| Keys               | Effect                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Up, Ctrl-P         | Moves the highlight to the previous choice that is not disabled                          |
| Down, Ctrl-N       | Moves the highlight to the next choice that is not disabled                              |
| Home, End, Ctrl-A, Ctrl-E | Move the highlight to the first or last choice that is not disabled, when the question does not search |
| Enter              | Selects the highlighted choice, or submits a multiselect's selection                     |
| Space              | Toggles a multiselect's highlighted choice when it does not search                       |
| Tab                | Toggles a multiselect's highlighted choice, with or without a search                     |

- **Stops, no wrap.** The highlight stops at the first and last choice that is not disabled: Up at the first and Down at the last do nothing, so a list never wraps. Ctrl-P and Ctrl-N are readline's and fzf's previous and next keys, which no typed line uses.
- **One key, Home or Ctrl-A.** The reader reads Ctrl-A as Home and Ctrl-E as End, under [Reading keys](#reading-keys), so in a list that does not search they jump as Home and End do, and in a search all four move the term's cursor, under [Editing a typed line](#editing-a-typed-line).
- **Skips.** Navigation passes over separators and disabled choices, which are never highlighted, and the window scrolls far enough to show the choice it lands on.
- **The window.** The window is the run of rows, choices and separators, that the frame shows. When the highlight is on the first choice that is not disabled, the window starts at the list's first row, and when it is on the last, the window ends at the list's last row, each as far as the window's size allows while it holds the highlight, so a separator heading before the first choice or a disabled choice after the last stays in view. Otherwise a move keeps the window where it is while the highlight stays inside it, and shifts it the fewest rows that bring the highlight in. When the question opens, the window starts at the list's first row and then shifts the fewest rows that bring the highlight in, and when the list changes under [Searching](#searching), or nothing is highlighted, it starts at the list's first row.
- **Nothing to highlight.** When the list shows no choice that is not disabled, which only a search reaches, because a list of `choices` offers one under [Linking an input](#linking-an-input), nothing is highlighted. Enter at a select then keeps asking and draws the issue `No choice can be selected. Change the search.`, and Enter at a multiselect submits its selection, which the search term never changes.
- **No paging and no select-all.** PageUp and PageDown read as unlisted sequences, because the window holds at most seven rows and a search narrows a long list. A multiselect has no key that selects every choice or inverts the selection: Ctrl-A is Home, a printable letter would type into the term, and selecting every choice is undefined under `max` and disabled choices. An author who wants an "all" answer offers a choice for it or a `default`.

## Searching

```ts
import { multiselect, select, type PromptContext } from '@loomcli/prompts';

export async function choose(context: PromptContext<unknown>, api: string) {
  const countries = ['Canada', 'Japan', 'Norway'];
  const country = await select(context, { message: 'Country', choices: countries, search: true });
  const repositories = await multiselect(context, {
    message: 'Repositories',
    source: async (term, { signal }) => {
      const response = await fetch(`${api}/repositories?q=${encodeURIComponent(term)}`, { signal });
      const found: { name: string; summary: string }[] = await response.json();
      return found.map(({ name, summary }) => ({ value: name, label: name, description: summary }));
    },
  });
  return { country, repositories };
}
```

A select or multiselect searches when it has `search: true` or a `source`. It holds a search term, which the operator types on the question's first line, and its list shows the choices for that term. The answer is always a choice: a typed term is never an answer, and no key submits it.

- **The term.** The term starts empty and is a [typed line](#editing-a-typed-line) with every editing key, a paste included, except these. Up, Down, Ctrl-P, and Ctrl-N move the highlight, and Enter selects or submits, under [Moving through choices](#moving-through-choices). Tab toggles a multiselect's highlighted choice and does nothing at a select, because a search has no question hint, Space types a space into the term, as any printable character does, and Right and Ctrl-F only move the cursor. Escape clears the term, and does nothing when it is already empty. Ctrl-D on an empty term ends input, under [Leaving a question](#leaving-a-question), and otherwise deletes, as on any typed line.
- **Where the term draws.** The first line is the question's asking line, `?`, the message, a dim `›`, and the term with the cursor block, fitted as a text frame's line is, under [Fitting one row](#fitting-one-row). The key help reads `↑↓ move · type to search · Enter select` at a select, and `↑↓ move · Tab toggle · Enter submit` and the count at a multiselect.
- **Static search.** With `search: true`, the list shows each choice whose label contains the term, compared after `String.prototype.toLowerCase` lowers both, in the authored order, disabled choices included. Separators drop out while the term is not empty. An empty term shows the whole list. Matching on the description, fuzzy matching, and ranking are a `source`'s to do.
- **A source.** `source(term, { signal })` returns the choices for the term, as an array or a promise of one. The question calls it with `''` when it opens, before its first frame, and again with each change to the term, and a key that leaves the term as it was, such as a cursor move, calls nothing. The list shows the result as it is returned, separators included, so the source does the matching and the order.
- **One call at a time.** A new call aborts the previous call's `signal`, and so does the end of the question, answered, cancelled, or failed. A call whose `signal` has aborted is stale: its result, or its rejection, is discarded, so a `fetch` that rejects with an `AbortError` after the operator typed on ends nothing. Loom adds no debounce timer, under [principle 1](../principles.md#1-loom-owns-what-it-ships-the-author-owns-what-they-write): a source that should wait for the operator to pause waits on its own `signal`.
- **Loading.** While the latest call has not settled, the frame's `loading` is true and the list keeps the rows the last settled call returned. Before any call has settled the list has no rows, and the frame draws its loading state alone, with no `No matches` row, because nothing has been searched yet. A call that returns an array settles at once and draws no loading frame. The question draws a frame when the latest call settles.
- **Keys wait for the list.** While the latest call has not settled, a key that acts on the list, a navigation key, a toggle, or Enter, waits until it settles, and each key after it waits in turn, so every key acts on the list for the term typed before it. A test or an operator that types `uni`, Down, and Enter in one read selects the second choice the source returns for `uni`. Ctrl-C, Ctrl-\\, and Ctrl-Z never wait, because core reads them first, so a source that never settles leaves the operator Ctrl-C.
- **When the list changes.** Under `search: true`, the list changes at each key that changes the term. Under a `source`, it changes when a call settles without going stale, which a key that changes the term starts. A key that leaves the term as it was, such as a cursor move, changes nothing. When the list changes, the highlight moves to its first choice that is not disabled, or to nothing when it shows none, as fzf's does on a new query, so the best match a source returns first is the one Enter takes, and the window starts at the list's first row. The one exception is the list of a source's first call, under the next rule, where a prefill that matches decides the highlight instead.
- **The first call.** Under a `source`, the first call is the first call that settles without going stale, which is the call with `''` unless the operator changed the term before it settled. The prefill decides the highlight and a multiselect's starting selection once, under [Resolving a question](#resolving-a-question), matched against the first call's result, and where it matches it wins over the first choice that [When the list changes](#searching) would highlight. A prefill that matches nothing leaves that first choice highlighted. A `default` that result does not contain selects nothing.
- **A supplied value the first call lacks.** A source's first result is often a page, so a value the operator supplied may be valid and still be missing from it. For each distinct raw supplied value the first call's result does not contain, in supplied order, the question calls the source once with that value as the term, and the choice in that lookup's result whose `value` is the same string, if any, joins the prefill as if the first call had returned it: a multiselect selects it, in its place in the supplied order, and a select opens with that value as its term, the lookup's result as its list, and that choice highlighted, as if the operator had typed the value. A value still unmatched is named in the issue of [A supplied value that selects nothing](#resolving-a-question). The lookups run one at a time, each with its own `signal`, which the question's end aborts, and each is a call of the source, so one that throws or rejects ends the question under [When the source fails](#searching). A lookup is an ordinary call with a term, so a source needs no code of its own to serve one.
- **Keys wait for the prefill.** When the linked input was supplied, every key waits from the question's opening until the prefill resolves, after the first call and its lookups, except Ctrl-C, Ctrl-\\, and Ctrl-Z, which core reads first. So the first call is the call with `''`, the operator's first key acts on the opened question, and a lookup never races a term the operator typed. Without a supplied value, a key that changes the term acts at once, under [Keys wait for the list](#searching).
- **The selection survives the term.** A multiselect's selection holds the chosen choices themselves, so a choice the term hides, or that a later call no longer returns, stays selected and is submitted. A row shows as selected when its `value` is `Object.is` the value of a selected choice, so a source that returns object values returns the same objects for the same choice.
- **When the source fails.** The source is author code. When the latest call throws or rejects, the question ends: it draws its cancelled line and rejects with the same error, unchanged, which takes the [ordinary failure path](#when-author-code-fails). Loom adds no retry, no timeout, and no guard on what a source returns.

## The editor question

```ts sketch
type EditorSettings<Key = never, Output = string, Argument = never> = Link<Key, Argument> & {
  readonly message: string;
  readonly default?: string; // the text the file starts with
  readonly validate?: StandardSchemaV1<string, Output>;
  readonly extension?: string; // such as '.md'; none when omitted
};
```

```ts
import { Command } from '@loomcli/core';
import { editor } from '@loomcli/prompts';

const release = new Command('release')
  .option('notes', { type: 'string' })
  .action(async (context) => {
    const notes = await editor(context, {
      message: 'Release notes',
      option: 'notes',
      skipIfSupplied: true,
      extension: '.md',
      default: '## Changes\n\n',
    });
    // ...
  });
```

At a terminal, `app release` asks `? Release notes › Press Enter to open your editor`, and Enter opens the operator's editor on a file that holds `## Changes` and a blank line. Once the operator adds `- Fix the parser.` below the blank line, saves, and closes the editor, the line reads `? Release notes · ## Changes (+2 lines)`, and `notes` holds `## Changes\n\n- Fix the parser.\n`, the saved text. `app release --notes 'Fix the parser.'` skips the question, and `app release --no-input` without `--notes` fails with the missing-input error, as a text question does.

An editor question asks for text that runs to several lines, a commit message or release notes, in the editor the operator already uses, as git asks for a commit message. It links, prefills, skips, and validates exactly as a [text question](#the-kinds) does, under [Linking an input](#linking-an-input) and [Resolving a question](#resolving-a-question): `option` or `argument` names a string option or a string argument that takes one value, the prefill is the raw supplied value, the question's `default`, or the input's declared default, a skipped question returns the input's validated value, and with interaction off a linked question takes its supplied value or fails with the missing-input error, exit 2, and an unlinked one fails with `InteractionUnavailableError`, exit 1. An invocation by name, and so every MCP tool call, is never interactive, so no editor starts there. There is no secret editor question, under [Not shipped](#not-shipped).

### Which editor

- **The order.** The editor is the command line `VISUAL` in `host.env` holds, then `EDITOR`, then `vi` when neither is set. The order is literal, whatever `TERM` holds. A variable that is empty or holds only whitespace counts as unset.
- **Through the shell.** The editor's command line is the operator's own, so the question runs it through the shell, as [help paging](../plugins/help.md#help-paging) runs `PAGER` and git runs its editor: a quoted path and arguments such as `code --wait` work. It starts `/bin/sh` through [`host.spawn`](../core/host.md#child-programs) with four arguments: `-c`; the script `exec 1>&2; exec`, the command line, and `"$@"`, such as `exec 1>&2; exec code --wait "$@"`; the command line again, which the shell reads as `$0` and names in its own messages; and the file's absolute path. So the shell replaces itself with the editor's program, which receives the path as its last argument and is the child the question ends.
- **The redirect comes first.** `exec 1>&2` is a command of its own, ahead of the command line, so a `#` or a line break in the command line cannot comment it out or split it off. Such a command line can still drop the path, as `"$@"` after a `#` is a comment, and then the editor opens no answer file, as git's editor does with the same command line.
- **Its streams.** The editor's stdin is `inherit`, the run's own, so it reads the operator's keys, and its stderr is `inherit`. Its stdout is `ignore`, and the shell points it at stderr with `exec 1>&2` before it starts the editor, because a question draws on stderr and the [interaction decision](../core/interaction.md) reads stdin and stderr alone: under `app release > notes.log`, a terminal editor still draws on the terminal, where git's would draw into the log. The editor's environment is `host.env` and its working directory `host.cwd`. The question passes `host.spawn` a signal that aborts when the run's signal or its own region's signal aborts, so either ends the editor, and adds no time limit, because how long the operator edits is the operator's.

### The file

- **A private folder.** At the first Enter, the question creates a folder in [`host.tmpdir`](../core/host.md#the-home-and-temporary-folders) named for the application and six random characters, such as `/tmp/mimir-x1Fq9Z`, readable and writable by the operator's user alone, mode `0700`, and in it the file `answer` followed by `extension`, such as `answer.md`, created new with mode `0600`. An answer may be private, and the folder covers every file the editor writes beside the answer file, such as a swap or a backup file, whatever mode the editor gives it. A file an editor keeps elsewhere, as Neovim keeps its swap and undo files and VS Code its backups in folders of their own, is the editor's to protect. A question that ends before its first Enter creates nothing.
- **The extension.** `extension` is the file's extension with or without its leading dot, so `'.md'` and `'md'` both name `answer.md`, and with no `extension`, or an empty one, the file is `answer`. The question adds no rule for an extension that holds a path separator.
- **What it starts with.** The file starts with the prefill, encoded as UTF-8 with no byte order mark, or empty with no prefill. After an issue, Enter opens the editor on the file as the editor left it, so the operator edits the saved text, not the prefill again.
- **Removed on every path.** The question removes the folder and everything in it when it ends: once it is answered, when it fails, when the run is cancelled, after the editor has exited, and when core closes its region. While the editor runs, it holds a run-scoped [`onShutdown`](../core/signals.md#onshutdown) handler that sends the editor `SIGTERM` and removes the folder, so a shutdown that cuts the run off, `SIGQUIT` included, still leaves no answer behind. A suspend keeps the folder, because the run goes on. A removal that fails, because another program changed the folder, is ignored. A process killed outright, by `SIGKILL`, leaves the folder, as any program's temporary file.
- **A file the question cannot create.** When the folder or the file cannot be created or written, the run fails with `EditorError`: `Cannot write the editor's file in "/tmp" (EACCES). Set TMPDIR to a folder you can write to, then run the command again.`, with `host.tmpdir` and the system error's code. A mock's default `tmpdir` names a folder that does not exist, so a test of an editor question states a real one, under [Testing an editor question](#testing-an-editor-question).

### Lending the terminal to the editor

The editor and the question share one terminal, so the question gives it up while the editor runs and takes it back when the editor exits.

- **Before the editor starts.** At Enter, the question draws its editing frame, `Waiting for your editor to close the file…`, which a graphical editor such as `code --wait` leaves on the screen while it is open. It stops reading stdin, discards every key still queued, the rest of the read that held the Enter included, because those keys were typed for an editor that cannot receive them, leaves raw mode, turns bracketed paste off, and shows the cursor. It then starts the editor inside [`out.lendTerminal`](../core/output.md#lending-the-terminal), which ends the editing frame's row with a line break, so whatever the editor writes starts on a row of its own, and holds every live region still while the editor runs: no region draws, a progress line's timer included.
- **After the editor exits.** The lend ends, and core writes one line break and draws a fresh stack at the start of the row it opens. Core does not erase or overwrite anything the editor or its shell wrote, so every row they wrote stays intact, and the editing frame drawn before the lend stays above, in scrollback, because core never erases rows the child may have written. The cost is one blank row after an editor that leaves the cursor at the start of an empty row. The question then reads the file. When it keeps asking, it enters raw mode again, turns bracketed paste on, hides the cursor, and reads keys. When the question is answered or fails, it enters raw mode again only while another question of the run is open.
- **Keys typed while the editor runs.** The terminal is cooked while the editor runs, so a key the editor does not read, such as an Enter pressed while `code --wait` holds its window, echoes on the terminal and waits there. Node and Bun cannot flush terminal input, so the question cannot discard those keys: when it reads again they arrive as typeahead, the same as keys typed after the editor exits, and an Enter typed there can reopen the editor after a rejected answer or answer the next question. The echo stays on the screen.
- **Ctrl-C.** A Ctrl-C that reaches Loom ends the run with the code of its cancellation, 130 for Ctrl-C (`SIGINT`), as everywhere else: one pressed while the question waits for Enter, under [Leaving a question](#leaving-a-question), and one the terminal delivers as `SIGINT` while a graphical editor such as `code --wait` runs, which starts the [shutdown](../core/signals.md#the-shutdown). Inside a terminal editor such as vim or nano, Ctrl-C belongs to the editor, because the editor turns the terminal's interrupt key off. An operator backs out of a terminal editor by quitting it with an error, such as vim's `:cq`, which fails the run with `EditorError` naming the editor and its exit code, under [When the editor fails](#when-the-editor-fails), as git aborts a commit.
- **Cancellation while the editor runs.** When the run's signal aborts while the editor runs, from Ctrl-C or any other cause, `host.spawn` sends the editor `SIGTERM`, and the question draws its cancelled line in the region's abort, as every question does. Core holds that line while the terminal is lent and writes it when the lend ends, once the editor has exited, or at the shutdown's end when that comes first. The question then removes the folder and throws `context.signal.reason`, and the run ends with its cancellation's code, 130 for Ctrl-C (`SIGINT`), as with help's pager and as [Signals](../core/signals.md) states. Core closing the question's region ends the editor the same way, and the question then rejects with the region signal's reason.
- **Ctrl-Z.** An editor that suspends, as vim does on Ctrl-Z, stops the whole process group, the run included, and `fg` continues both. While the editor runs, the question's own suspend and resume handlers do nothing, because the terminal is the editor's: a resume enters no raw mode and hides no cursor. Core's suspend and resume write nothing while the terminal is lent, under [Lending the terminal](../core/output.md#lending-the-terminal), so nothing draws over the editor when it continues. So after `fg` with a graphical editor open, no frame shows below the shell's job-control lines until the editor exits and the lend's end draws the stack.

### Keys while waiting

An editor question holds no typed line. While it waits for Enter, it reads these keys and ignores every other, Escape, printable characters, and a paste included:

| Keys    | Effect                                                                 |
| ------- | ---------------------------------------------------------------------- |
| Enter   | Opens the editor on the file                                           |
| Ctrl-D  | Ends input, under [Leaving a question](#leaving-a-question)            |

- **Typeahead.** When the question opens, once its first frame shows, it discards every key still queued from a read an earlier question took a key from, so an Enter an earlier question already read never opens the editor before the operator has seen the question. An editor question asked at once with another, as `Promise.all` asks them, opens when the question before it has closed, so it discards there the rest of the read that answered that question, and a later read of their shared entry stays, as keys typed for the editor question. A key typed into the terminal between questions, while no question reads, waits in the terminal's input, so the question reads it as its own, as it reads a key typed after it opens: an Enter pressed during a slow action before the question opens it. Keys typed while its editor runs are not discarded, under [Lending the terminal to the editor](#lending-the-terminal-to-the-editor).
- **Interrupt keys.** Ctrl-C, Ctrl-\\, and Ctrl-Z mean what they mean at every question, because core reads them first.

### The answer

- **The saved text, exactly.** When the editor exits with code 0, the answer is the text the file holds, trailing line break included. An editor that exits without saving leaves the prefill, which is then the answer, as git takes a message the operator did not change. Loom trims nothing and strips no comment line, so an author who wants the answer trimmed does it in `validate`, which may transform.
- **A launcher that returns at once.** A command line that starts an editor and exits 0 at once, such as `EDITOR=code` without `--wait`, answers before the operator edits, so the answer is the prefill. `--wait`, or the editor's own flag for it, keeps the command running until the file is closed.
- **UTF-8.** The file's bytes decode as UTF-8 with a leading byte order mark kept, as `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` decodes them, so a byte order mark some editors write is part of the answer, U+FEFF, and the question changes nothing it decodes. Removing it is the validator's, as trimming is.
- **Validation.** The answer passes through `validate` as a typed answer does. A rejected answer draws the first issue's message on the line below the frame, and Enter opens the editor again on the file as saved.
- **A file the editor removed.** When the file is gone after the editor exits, the question draws the issue `The editor removed the answer's file. Save the answer before you close the editor.`, and Enter writes the bytes the file held when that editor opened back into a new file and opens the editor on it.
- **A file the question cannot read.** Any other failure to read the file after the editor exits, such as `EACCES`, or a folder the editor left in the file's place, is handled as a removed file: the question draws the issue `The question cannot read the answer's file (EISDIR). Save the answer as a file before you close the editor.`, with the system error's code, and Enter removes what stands in the file's place, writes the bytes the file held when that editor opened into a new file, and opens the editor on it.
- **A file that is not UTF-8.** When the bytes are not valid UTF-8, the question draws the issue `The saved answer is not UTF-8 text. Save it as UTF-8.` and leaves the file as saved, so Enter opens the editor on the same bytes.
- **The issue's life.** An editor question's issue stays until the next Enter, as every kind's does, and the editor question keeps asking until an answer is accepted or the run ends.

### When the editor fails

The editor is the operator's program. Three outcomes end the run rather than ask again, as git ends a commit, and each fails with `EditorError`, which extends `FatalError` with the failure code `editor-failed` and exit 1, as `InteractionUnavailableError` does. Its facts are `editor`, the command line the question ran, and `status`, the code the shell or the editor exited with, `undefined` when nothing exited: when `host.spawn` reports the shell `unstarted`, and when the question cannot write the file. Each sentence quotes the command line, escaped with `style.escape`, as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it.

- **The editor could not start.** When `host.spawn` reports the shell `unstarted`, or the shell exits 127 or 126 because it could not find or run the command, the run fails with `The editor "nano" could not start. Set VISUAL or EDITOR to an editor you have installed, then run the command again.` What the shell wrote about the command stays on stderr above the failure, because the lend's end erases nothing the shell wrote: dash, Debian's `/bin/sh`, writes `nano: 1: exec: nano: not found`, where `nano` before the colon is the command line, the shell's `$0`. In Rust, a `VISUAL` or `EDITOR` outside UTF-8 fails with the same sentence before a file is made or a shell starts, because `host.spawn` takes the command line as text; the sentence shows each byte outside UTF-8 as `\xFF`.
- **The editor exited with an error.** Any other code but 0 fails the run with `The editor "vim" exited with code 1, so the question has no answer. To answer it, set VISUAL or EDITOR to another editor if you need one, then run the command again.`, with the code in place of 1. An operator who quits vim with `:cq` to abandon the edit meets this sentence, as git aborts a commit on it. A command line the shell cannot parse, such as one with an unmatched quote, makes the shell write its syntax error and exit non-zero (2 under dash and bash, the usual `/bin/sh`), which reads as an editor that exited with that code, with the shell's line above the failure.
- **The file cannot be written.** When the folder or the file cannot be created or written, the run fails with the sentence under [The file](#the-file), and `status` is `undefined`.
- **Cancellation first.** An editor that exits because the run's signal aborted ends the question as a cancellation, whatever its code, never with `EditorError`.

### Testing an editor question

The editor starts through `host.spawn`, so a test under [`mockProcess`](../../typescript/docs/reference/testing.md#mockprocess) scripts `/bin/sh` in `programs`, and the script writes the answer to the file whose path is its last argument. The mock's keyboard hands its next entry each time the question enters raw mode, so the Enter that opens the editor is one entry, and the question takes another only when it keeps asking. A keyboard holds no keys while the terminal is lent, so a test cannot type during the lend.

```ts sketch
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { key, mockProcess } from '@loomcli/testing';
import { expect, test } from 'vitest';

import { application } from './application.js';

test('release takes its notes from the editor', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'release-test-'));
  try {
    const mock = mockProcess({
      argv: ['release'],
      env: { EDITOR: 'nano', TMPDIR: folder },
      terminal: { columns: 80, rows: 24, keys: [key.enter] },
      programs: {
        '/bin/sh': ({ args: [, , , file = ''] }) => {
          writeFileSync(file, 'Fix the parser.\n');
          return {};
        },
      },
    });
    expect(await application.run({ process: mock })).toBe(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
```

The script receives `-c`, `exec 1>&2; exec nano "$@"`, `nano`, and the file's path. It answers `{ code: 127 }` to stand for an editor that cannot start, and `{ code: 1 }` for one that exits with an error. A test that leaves `/bin/sh` unscripted meets the mock's sentence for a program it has no script for, and one that states no real `TMPDIR` meets the `EditorError` for a file the question cannot create.

### Platforms

The editor runs through `/bin/sh`, as help's pager does, so an editor question needs a POSIX shell there: Linux and macOS, the platforms `loom build` targets. Where `/bin/sh` cannot start, the run fails with the sentence for an editor that could not start.

## Asking line by line

A question asks line by line when interaction is on and its input region is not [live](../core/output.md#live-region), which on a terminal means the run's [plain switch](../core/output.md#the-plain-switch) is on, from `--plain` or `ACCESSIBLE` set and not empty, or `TERM` is `dumb`. Each piece it prints is printed once and never redrawn, and the operator types an answer and presses Enter. The run at the top of this page reads, at a terminal with `ACCESSIBLE=1`, once the operator has answered `2`, a connection URL, `80800`, `8080`, and Enter alone:

```text
$ ACCESSIBLE=1 mimir setup
ℹ Mimir keeps its work state in a database.
Storage backend
  1. sqlite
  2. postgres
Enter a number [1]: 2
Postgres connection URL:
Service port [4317]: 80800
✘ Expected a port number from 1 through 65535.
Service port [4317]: 8080
Install the background service? [Y/n]:
✔ Mimir is set up.
```

The question echoed each answer but the secret's, and the echoed line is the record of the answer: no answered line follows it, except at an editor question. Whether a question asks at all is decided as before, under [Resolving a question](#resolving-a-question): a skipped question prints nothing, and with interaction off a question takes its supplied input or fails, so `--no-input` and CI keep their meaning with the switch on.

- **Never redrawn.** The question never moves the cursor up, never erases a row, and writes no escape sequence of its own: no cursor movement, no erasure, no sequence that hides or shows the cursor, and no bracketed paste switch. The one control bytes it writes are the erasure of a typed character a terminal in its line mode writes, under Keys and the echo below. Every piece renders through the declared view [`questionLine`](#line-pieces) and reaches stderr through `out.draw`, so the theme, the rendering policy, glyph forms, and character widths apply, and color and glyphs stay as the theme has them. No piece is fitted or clipped: the terminal wraps a long row.
- **Text.** The asking row is the message, the prefill in brackets when there is one, and `: `, as `Project name [my-app]: `, or `Project name: ` without a prefill. Enter alone takes the prefill, and without one submits the empty string for the validator to judge. Any other line is the answer, its spaces kept.
- **Secret.** The asking row is the message and `: `, as `Token: `. Nothing typed is echoed, and the row shows no prefill, mask, or length. At Enter the question writes the line break.
- **Confirm.** The asking row is the message, the legend in brackets, and `: `, as `Deploy now? [y/N]: `, where the capital letter is the prefill, and `[y/n]` with none. Enter alone takes the prefill. `y`, `yes`, `n`, and `no` in any case answer, and any other line, Enter alone without a prefill included, is refused with `Type y or n.`
- **Select.** The question prints its message on a row of its own, then its numbered list, then the asking row `Enter a number [1]: `. The number in brackets is the choice the prefill matches, under [Matching a value](#choices), or 1 when the prefill matches none or matches a disabled choice, and Enter alone takes it. A line that is one of the list's numbers, with spaces around it ignored, chooses that choice, and any other line is refused with `Type a number from 1 to 3.`, with the list's highest number.
- **Multiselect.** As select, with the asking row `Enter numbers separated by commas [1,3]: `. The numbers in brackets are the choices the prefill selects, in the prefill's order, joined with `,`, and Enter alone takes them; with none the row reads `Enter numbers separated by commas: `, and Enter alone submits the empty selection. A line is split at each comma, the spaces around each item are ignored, and an empty item is ignored; each other item is one of the list's numbers, a number given twice counts once, and the answer's order is the line's. A line with any other item is refused with `Type numbers from 1 to 4, separated by commas.`, with the list's highest number. Fewer than `min` choices is refused with `Choose at least 1.`, with `min`, and more than `max` with `Choose at most 3.`, with `max`.
- **The numbered list.** Each entry of the list is a row of its own, in the list's order. Every choice that is not disabled takes a number, counted from 1, and a disabled choice is listed without one, so no number chooses it. A separator is listed without a number too.
- **A search.** A select or multiselect that searches, with `search: true` or a `source`, prints its message, then asks `Search: `. The line the operator enters is the term, Enter alone the empty term, and the question prints the matches for it as a numbered list: under `search: true`, the choices whose label contains the term, under [Static search](#searching), and under a `source`, the result of one call with the term, which the question prints when it settles. It then asks `Enter a number, or text to search again [us-east]: `, with the default in brackets. A line whose every comma-separated item is a number, spaces aside, chooses from the list just printed, as at the select's or multiselect's asking row, Enter alone takes the default, and any other line is a new term, whose matches the question prints before it asks again. So a term of digits alone searches only from the `Search: ` row.
- **A search's default.** The default is the choices the prefill selects, under [Matching a value](#choices), shown by their labels, and at a multiselect joined with `,` as the form without search joins its numbers, `[us-east,eu-west]`. Under `search: true` it is matched among every choice, and under a `source` among the choices the source's calls have answered so far. A value the operator supplied for a linked input is the default, as it is in the form without search, and under `search: true` a supplied value that selects nothing prints its issue once, after the message and before the first `Search: `. A multiselect that may be left empty, with `min` 0, shows `[none]` when it has no default, and Enter alone answers the empty selection. A question that has no default and must be answered, a select or a multiselect whose `min` is positive, shows no brackets, and Enter alone there is the empty term, so the question lists every choice again, as Enter alone at `Search: ` does. A multiselect whose default holds fewer than `min` choices refuses Enter alone with `Choose at least 2.`, with `min`. When the list holds no numbered choice, the question prints the issue `No choice can be selected. Change the search.` and asks `Search: ` again. A multiselect's answer is the numbers typed after the last list, so no selection carries from one search to the next.
- **A source asked line by line.** The question calls the source once for each term the operator enters, `''` included for Enter alone, with a `signal` that the next call and the question's end abort, and it prints nothing while the call is pending. It makes none of the supplied-value lookups of [Searching](#searching), so a supplied value the source has not answered is not part of the default and prints no issue. A source that throws or rejects ends the question, under [When the source fails](#searching).
- **Editor.** Its interaction and its words are unchanged: it waits for Enter, lends the terminal to the editor, and answers the saved text, under [The editor question](#the-editor-question). Its frames are printed once each and never replace one another: the asking frame, `? Release notes › Press Enter to open your editor`, through `questionFrame`; at Enter the editing frame, after the Enter, ended with a line break before the editor starts; and once the editor exits, the answered line, through `answeredLine`. A rejected answer prints its issue and then the asking frame again. Whatever the line held before Enter is ignored. While the editor runs, the question lets stdin go and drops what it had queued, so the editor reads every key.
- **A rejected answer.** An answer the validator rejects, the question's own `validate` or the linked input's validator at a select or multiselect, prints the validator's sentence on a row of its own, `✘` and the first issue's message, as `Telemetry: Not available on this plan.` reads at a multiselect, and the question asks again by printing its asking row once more. A select or multiselect prints its asking row again, not its list. A supplied value that selects nothing, under [Resolving a question](#resolving-a-question), prints its issue once, after the list and before the first asking row.
- **Fixed labels.** `Enter a number`, `Enter numbers separated by commas`, `Search`, and `Enter a number, or text to search again` are fixed labels of the default `questionLine` view, as the key help is of `questionFrame`. No question setting changes them, and an application that wants other words overrides the view.
- **Keys and the echo.** Every kind reads its keys in raw mode, through the reader of [Reading keys](#reading-keys) that every question of the run shares, as it does when it redraws, so the key table and its sequences read the same in both forms. The hold sets raw mode and writes nothing else: none of the sequences of [Leaving a question](#leaving-a-question), at its start, at a suspend or a resume, at a shutdown, or with its last line. The question writes each typed character after the asking row as it reads it, and nothing at a secret. The line's cursor stays at its end, so of the keys of [Editing a typed line](#editing-a-typed-line) only these edit it: a printable character or a paste joins the line, Backspace removes its last grapheme, Ctrl-U clears the line, and Ctrl-W removes its last whitespace word. For each removal the question writes `\b \b` once for every cell the removed text takes under core's [width rule](../core/styles.md#width-padding-and-multiline-lanes), as a terminal in its line mode erases, so a wide grapheme takes two. Enter ends the line and writes its line break, Ctrl-D on an empty line ends input, and every other key, an arrow, an Alt chord such as Alt-B, and a sequence or string the reader reads whole, such as an OSC reply, writes nothing and adds nothing.
- **Pasting and typing ahead.** Bracketed paste stays off, so a paste is typed text whose first line break is Enter. Keys typed or pasted ahead of a question wait in the run's queue, as they do when it redraws, and the question echoes them only once its turn has come and it reads them, so a paste of several lines answers several questions in turn, and a secret typed ahead never reaches the screen or a recording. After a secret, the rest of the read that held the Enter of its accepted answer is discarded, under [Pasting](#pasting).
- **Leaving.** Ctrl-C, Ctrl-\\, and Ctrl-Z take the path they take when the question redraws, under [Leaving a question](#leaving-a-question): the reader raises their signals, so Ctrl-C and Ctrl-\\ start the shutdown, which prints the cancelled line, runs the shutdown handlers, and ends the process with 130 or 131, and Ctrl-Z suspends it. Ctrl-D on an empty line and stdin ending keep their meanings. A question that ends without an answer, by any path, prints its cancelled line once, through `cancelledLine`, on a row of its own: it writes a line break first when the operator has not ended the asking row with Enter. Raw mode is off on every path out.
- **A suspend.** Ctrl-Z suspends the process: the question leaves raw mode and erases nothing. On the resume it enters raw mode again and prints its asking row once more, a select's or multiselect's asking row and not its list, so the question is in view after `fg`, and the answer starts empty, as a terminal in its line mode discards the partly typed line at Ctrl-Z.
- **Turns.** Two questions asked at once take turns, as they do when they redraw: the second prints nothing until the first is answered or cancelled. Core orders every input region on a terminal, live or not, under [Input regions](../core/output.md#live-region), so a question asked line by line takes turns with an author's own input region too, and a question whose region core closes while it waits for its turn prints nothing.
- **Writes meanwhile.** A message the run writes while a question waits for its answer lands where the cursor is, after the asking row, as every write does on a terminal that does not redraw.

## Frames and views

A question draws in an input region, which it opens with `out.region({ input: true })` on stderr, and never writes to stdout. When the region is not live, the question [asks line by line](#asking-line-by-line) and prints each piece through `out.draw` instead. Each frame and each piece renders through a declared view the library exports from `@loomcli/prompts/views`, so an application restyles one with [`override`](../core/views.md) as it restyles a lane.

| View            | Data                                                                                      | Default rendering                                      |
| --------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `questionFrame` | `kind`, `message`, and `issue`; for text, secret, and confirm the `typed` text, the optional `cursor`, and the `hint`, which is the question hint for text and the legend for confirm; for select and multiselect the [list frame](#list-frames) below; for editor `editing`, whether its editor is open | The active question, below                             |
| `answeredLine`  | `message` and `answer`, a display string, absent for secret; for select the choice's label, for multiselect the labels joined with `, `, or the empty string for an empty selection, and for editor the answer's first line with visible text, or the empty string with none, where a blank line holds only characters with the Unicode `White_Space` property, `\p{White_Space}` in a JavaScript regular expression, or U+FEFF; the optional `kind`, the question's kind, which a question always supplies; and the optional `lines`, the editor answer's line count, which an editor question always supplies | `? Service port · 8080`                               |
| `cancelledLine` | `message`                                                                                 | `? Service port · cancelled`                          |
| `questionLine`  | One piece of a question asked line by line, the [`QuestionLine`](#line-pieces) below      | `Project name [my-app]: `                             |

**Text in the run's language.** The frame data holds Loom's sentences in English: the `issue` of `questionFrame` and of `questionLine`, the `none` a `refine` row's `hint` reads, and the `yes` or `no` of a confirm question's `answer`. A view that replaces one of these prints them through [`localizedText`](../core/localization.md#translated-text-in-a-views-data). One that reads the member directly prints English in every locale, and nothing warns about it. A view may still compare the member, such as an `answer` with `yes`. When an issue holds two sentences, the phrasebook sentence `issueSentences` joins them. Data an application builds, and a spread of a question's data, hold no translation of a string, so the default views print their `yes` as written. A replacement that passes a changed copy to Loom's view gives the copy the translated text.

```ts
import { escapeControlCharacters, localizedText, override } from '@loomcli/core';
import { answeredLine, questionFrame } from '@loomcli/prompts/views';

export const views = [
  // Loom's own frame, one blank row above it, with its issue in upper case.
  override(questionFrame, {
    render: (data, context) => {
      const issue = localizedText(data, 'issue', context)?.toUpperCase();
      return `\n${questionFrame.render({ ...data, issue }, context)}`;
    },
  }),
  override(answeredLine, {
    render: (data, context) => {
      const answer = localizedText(data, 'answer', context) ?? '';
      return `${data.message}: ${context.style.escape(escapeControlCharacters(answer))}\n`;
    },
  }),
];
```

`cursor` is the typed line's cursor, a grapheme index into `typed` from 0 to its grapheme count, the unit the editing keys move by. A view draws graphemes, so a grapheme index names a place it can draw, where a code unit or code point offset could fall inside an emoji or an accented letter. A secret's `typed` field is always the empty string and its `cursor` always 0, because a cursor that moved would show the secret's length. A question always supplies `cursor`, and the frame data declares it optional, so data an application builds by hand for `out.draw(data, questionFrame)` draws without one: an absent `cursor` is the end of `typed`, and the default view draws the cursor block over one space after the last grapheme. The default views use core's style tokens and glyphs:

| Frame                    | Rendering                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Text, asking             | `?` in `info` and bold, the message bold, a dim `›`, then the field: the typed text with the cursor block, or the question hint, dim, with the cursor block over its first grapheme |
| Secret, asking           | `?`, the message, a dim `›`, and the cursor block over one space, which never moves                          |
| Confirm, asking          | `?`, the message, the dim legend `[Y/n]`, and the field: the typed text with the cursor block                |
| Select, asking           | `?` and the message on the first line, the highlighted choice as `❯ PostgreSQL` in `highlight`, the others indented two columns, the marker lines and key help dim |
| Multiselect, asking      | As select, with each choice's mark after the pointer or the indent: `❯ ◉ Backups` and `  ◯ Telemetry`, the `circleFilled` glyph in `highlight` for a selected choice and the `circle` glyph dim for the others, as Inquirer's checkbox draws them |
| Editor, asking           | `?`, the message, a dim `›`, and the dim hint `Press Enter to open your editor`, with no cursor block       |
| Editor, editing          | As asking, with the dim hint `Waiting for your editor to close the file…`, with the `ellipsis` glyph         |
| Searching, asking        | The first line as a text frame's, `? Country › uni` with the cursor block; while `loading`, the key help reads `Searching…`, dim, in its place, with the `ellipsis` glyph; with no row to show and not `loading`, one dim `  No matches` row in place of the list, and with none while `loading`, no row at all |
| A disabled choice        | Dim, indented two columns, the label and its reason in parentheses, `  Neon (needs an account)`, or `(disabled)` with no reason; at a multiselect with its mark |
| A choice `max` keeps out | At a multiselect whose `max` is set and whose `count` has reached it, a row that is neither `disabled` nor `selected`: its mark and label dim, with no parentheses; highlighted, the pointer in `highlight` before the dim mark and label, `❯ ◯ Telemetry`, so the operator sees where the highlight is and that a toggle does nothing |
| A separator              | Dim, indented two columns, its text; an empty separator is an empty row                                         |
| A description            | Below the list and its `↓` marker, indented two columns, dim, on one row, clipped to the columns the indent leaves |
| An issue                 | On the line below the field, or below a list's key help, indented two columns, `✘` and the message in `error` |
| Answered                 | A dim `?`, the message, a dim `·`, and the answer in `highlight`; a multiselect's empty answer as a dim `none`, and any other empty answer as the empty string; a secret ends at the message |
| Answered, editor         | As answered, with the answer's first line, then, when the answer has other lines, a dim count of them, `(+2 lines)`, or `(+1 line)` for one; an answer with no line of visible text as a dim `empty`, with no count; fitted to one row under [Fitting an editor's answered line](#fitting-an-editors-answered-line) |
| Cancelled                | A dim `?`, the message, and a dim `· cancelled`                                                               |

- **The cursor block.** The default view draws the cursor in `inverse` over the grapheme at the cursor, and over one space after the last grapheme when the cursor is at the end, so the block shows where the next character lands. That grapheme or space is the cursor's cell.
- **Widths.** The view measures with the view context's `width`, so a wide grapheme takes its two columns, and it never splits a grapheme. A grapheme drawn in its escaped form, under [Editing a typed line](#editing-a-typed-line), takes the escape's columns. A grapheme that measures 0 columns, such as U+200B, draws as itself followed by one space and counts one column, so every cell the cursor can rest on shows. Each frame reads `columns` when it draws, so the fitting below follows a resize at the next frame.

### List frames

```ts sketch
interface TypedFrame {
  readonly kind: 'text' | 'secret' | 'confirm';
  readonly message: string;
  readonly issue: string | undefined;
  readonly typed: string;
  readonly cursor?: number | undefined; // absent, the end of typed
  readonly hint: string | undefined;
}
interface ChoiceRow {
  readonly kind: 'choice';
  readonly label: string;
  readonly description: string | undefined;
  readonly disabled: boolean; // the choice's own disabled state; false for a choice max keeps out
  readonly reason: string | undefined; // a disabled choice's reason, when it has one
  readonly selected: boolean; // in a multiselect's selection; false at a select
}
interface SeparatorRow {
  readonly kind: 'separator';
  readonly label: string;
}
interface ListFrame {
  readonly message: string;
  readonly issue: string | undefined;
  readonly choices: readonly (ChoiceRow | SeparatorRow)[]; // the visible rows
  readonly highlighted: number | undefined; // an index into choices; undefined when no row is highlighted
  readonly above: number; // rows hidden above the window
  readonly below: number; // rows hidden below the window
  readonly rows: number | undefined; // stderr's rows
  readonly term?: string | undefined; // the search term; absent when the question does not search
  readonly cursor?: number | undefined; // the term's cursor; absent, the end of term
  readonly loading?: boolean | undefined; // a source call has not settled; absent, false
}
interface EditorFrame {
  readonly kind: 'editor';
  readonly message: string;
  readonly issue: string | undefined;
  readonly editing: boolean; // the editor is open
}
type QuestionFrame =
  | TypedFrame
  | EditorFrame
  | (ListFrame & { readonly kind: 'select' })
  | (ListFrame & {
      readonly kind: 'multiselect';
      readonly count: number; // choices in the selection, shown or not
      readonly min: number;
      readonly max: number | undefined;
    });
```

Select and multiselect draw one list frame, so a view override that restyles a choice row restyles it in both. A question always supplies every member, and the frame data declares `term`, `cursor`, and `loading` optional, so data an application builds by hand draws a list that does not search without them. `choices` holds the rows the window shows, and `above` and `below` count the rows it hides, separators included. `selected` is set on every row whose choice is in the selection, so a row the term hid and a later term shows again draws selected. `count` counts the whole selection, so the frame states it while the term hides selected choices. A choice `max` keeps out is not `disabled`, because navigation reaches it and a toggle out of the selection frees it, so a view tells it from a disabled choice by `count` reaching `max` on a row that is not `selected`. `TypedFrame` is the member text, secret, and confirm already draw, which `@loomcli/prompts/views` now exports by name beside the list frame's types. `EditorFrame` is the editor's member: it holds no typed line, because the editor holds the text, and no answer, so the frame never draws the text being edited. `QuestionFrame` gains it as a variant, so a view override that switches on `kind` meets a new case.

### Line pieces

```ts sketch
interface NumberedChoice {
  readonly kind: 'choice';
  readonly number: number | undefined; // from 1 in the list's order; undefined for a disabled choice
  readonly label: string;
  readonly description: string | undefined;
  readonly reason: string | undefined; // a disabled choice's reason, when it has one
}
type QuestionLine =
  | { readonly kind: 'text' | 'secret' | 'confirm'; readonly message: string; readonly hint: string | undefined }
  | { readonly kind: 'title'; readonly message: string }
  | { readonly kind: 'list'; readonly choices: readonly (NumberedChoice | SeparatorRow)[] }
  | { readonly kind: 'number' | 'numbers' | 'search' | 'refine'; readonly hint: string | undefined }
  | { readonly kind: 'issue'; readonly issue: string };
```

`questionLine` is the declared view `@loomcli/prompts/question-line`, and a question [asked line by line](#asking-line-by-line) prints each piece through it once. `hint` is what Enter alone answers, without its brackets: a text question's prefill, a confirm question's legend, `Y/n`, `y/N`, or `y/n`, the numbers a select's or multiselect's asking row takes, such as `1` or `1,3`, a search's default at `refine`, its labels joined with `,`, such as `us-east`, or `none` at a multiselect that may be left empty, and `undefined` when there is none, always for a secret and at `search`. `number` is the row after a select's list, `numbers` the row after a multiselect's, `search` the row before a search, and `refine` the row after a search's list. A question supplies a `list` whose `choices` is empty when a search matched nothing. The default view draws these pieces, none with a cursor movement or an erasure:

| Piece                  | Rendering                                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| Text, secret, confirm  | The message bold, then, when there is a hint, a space and the hint in brackets, dim, `[my-app]`, then `: `, with no line break: `Project name [my-app]: ` |
| Title                  | The message bold and a line break                                                                           |
| List                   | Each entry on a row of its own, indented two columns: a numbered choice as its number, `. `, and its label, `  1. sqlite`, then, when it has a description, a dim ` · ` and the description; a disabled choice dim, with no number, its label and its reason in parentheses, `  Neon (needs an account)`, or `(disabled)` with no reason; a separator dim, its text, or an empty row; and an empty list as one dim `  No matches` row |
| Asking row             | The fixed label, `Enter a number`, `Enter numbers separated by commas`, `Search`, or `Enter a number, or text to search again`, then, when there is a hint, a space and the hint in brackets, dim, then `: `, with no line break: `Enter a number [1]: ` |
| Issue                  | `✘` and the sentence in `error`, and a line break                                                           |

A label, a description, a reason, a separator's text, and a text question's prefill draw as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes them, as they do in a frame. The view receives the run's view context, but no piece is fitted: the terminal wraps a long row, and the next piece starts where it ends.

### Fitting one row

A text, secret, or confirm frame keeps its asking line on one row of the view context's `columns`, or 80 columns when `columns` is `undefined`, so a long answer never wraps the frame. These rules give every positive width, down to [1 column](../core/styles.md#width-padding-and-multiline-lanes), exactly one rendering. The issue line below the frame is not fitted: the terminal wraps it, and core counts the rows it takes.

- **The parts.** The asking line is the mark `?` and one space, the message, the separator, and the field. The separator is ` › ` for text and secret, 3 columns, and the legend with one space on each side for confirm, ` [Y/n] `, 7 columns. The field takes every column the other parts leave.
- **What gives way.** While the field would have fewer than 16 columns, the parts give way in this order, and each step applies only when the one before it still leaves too few:
  1. The message clips, until the field has 16 columns. A clipped message is its leading graphemes, the `ellipsis` glyph, and its trailing graphemes, as the select title clips: the leading graphemes take at most half, rounded down, and the trailing graphemes at most what the leading ones leave, where the budget is the columns the message may take less the ellipsis's width. At its narrowest it is the ellipsis alone.
  2. The message drops, with the space after `?`, so the line is `?`, the separator, and the field. This holds while the field keeps at least 4 columns, the narrowest field in which the window below draws a wide cursor grapheme between two ellipses.
  3. The separator drops, the legend with it, so the line is `? ` and the field.
  4. At 2 columns, the space drops, so the line is `?` and a field of 1 column.
  5. At 1 column, `?` drops, so the line is a field of 1 column.

  With a message of `m` columns, the default separators give these lines:

  | Columns, text or secret | Columns, confirm | Asking line                                      |
  | ----------------------- | ---------------- | ------------------------------------------------ |
  | `m` + 21 and more       | `m` + 25 and more | The whole line; the field has 16 columns or more |
  | 22 to `m` + 20          | 26 to `m` + 24   | The message clipped to the columns less 21, or less 25 for confirm; a field of 16 |
  | 8 to 21                 | 12 to 25         | `? › ` or `? [Y/n] ` and the field              |
  | 3 to 7                  | 3 to 11          | `? ` and the field                               |
  | 2                       | 2                | `?` and a field of 1                             |
  | 1                       | 1                | A field of 1                                     |
- **A line that fits.** When the field holds the line's cells, its graphemes and, with the cursor at the end, the cursor's cell, the view draws them whole from the field's first column and nothing after them.
- **A line longer than the field.** Otherwise the field draws a window of the line around the cursor, decided from these numbers alone, so the same line, cursor, and width always draw the same bytes. `F` is the field's columns, `E` the `ellipsis` glyph's width, 1 in both its forms, `L` the columns of the line's cells, `x` the line column at which the cursor's cell starts, and `w` its width. A window that centred the cursor's cell would start at line column `s = x − ⌊(F − w) ÷ 2⌋`. A range `a` up to `b` holds the columns from `a` through `b − 1`.
  - **The head.** When `s` ≤ 0, the field draws line columns 0 up to `F − E`, then the ellipsis.
  - **The tail.** Otherwise, when `s + F` ≥ `L`, the field draws the ellipsis, then line columns `L − (F − E)` up to `L`.
  - **The middle.** Otherwise the field draws the ellipsis, line columns `s + E` up to `s + F − E`, and the ellipsis, so the cursor's cell starts at field column `⌊(F − w) ÷ 2⌋`.

  A grapheme draws when all its columns fall inside the window, and each window column no whole grapheme covers draws as one space, so a wide grapheme an edge cuts leaves a space in its place. The ellipses are dim. So typing at the end draws the tail with the cursor at the field's right edge, Home draws the head, and a cursor inside a long line stays centred with text on both sides. The rule needs `F` ≥ `w + 2E`.
- **An example.** In a field of 12 columns, the line `postgres://db.local:5432/app` has 28 graphemes of one column:

  | Cursor             | `s` | Window                       | Field                                  |
  | ------------------ | --- | ---------------------------- | -------------------------------------- |
  | 0, Home            | −5  | The head, 0 up to 11         | `postgres://…`, the block over `p`     |
  | 14, on the `l` of `local` | 9 | The middle, 10 up to 20      | `…/db.local:…`, the block over `l` at field column 5 |
  | 28, End            | 23  | The tail, 18 up to 29        | `…l:5432/app` and the block over a space |

  In a field of 9 columns, `日本語のテキスト` has 8 graphemes of two columns. With the cursor at 3, on `の`, `x` is 6 and `w` is 2, so `s` is 3, and `s + F`, 12, is less than `L`, 16: the middle draws line columns 4 up to 11. `語`, `の`, and `テ` fit, `キ` at columns 10 and 11 does not, and column 10 draws a space, so the field is `…語のテ …`, 9 columns, with the block over `の` at field column 3.
- **A field narrower than the window.** When the line does not fit and `F` < `w + 2E`, the field draws the cursor's cell alone, with no ellipsis. When the cursor's grapheme is wider than `F`, the block draws the `ellipsis` glyph in its place, so the block always shows.
- **A long question hint.** A question hint wider than the field draws the longest run of its leading graphemes that fits in `F − E` columns, the first under the cursor block, then one space for each column that run leaves, then the ellipsis, dim. When its first grapheme does not fit in `F − E` columns, the hint drops, and the field draws the cursor block over one space.
- **Secret.** A secret's field is the cursor block over one space at every width, so it always fits.
- **Editor.** An editor frame's asking line fits as a text frame's does with an empty line whose question hint is the frame's hint, `Press Enter to open your editor` or `Waiting for your editor to close the file…`, and ` › ` as its separator, except that it draws no cursor block: the long-hint rule's first grapheme draws as itself, and where the rule would draw the block over one space, the field is empty. So the message clips first, and then the hint clips to its leading graphemes and the ellipsis, `Press Enter to op…`.

### Fitting an editor's answered line

An editor's answered line keeps to one row of `columns`, or 80 columns when `columns` is `undefined`, because the answer runs to several lines and its first line may be long. Its parts are the mark `?` and one space, the message, the separator ` · `, the answer's first line with visible text, a line that holds a character other than `White_Space` characters and U+FEFF, drawn as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it, and the count, one space and `(+2 lines)`. An answer with no line of visible text, such as one of only a byte-order mark and blank lines, has `empty` in place of the first line and no count.

- **The lines.** The answer's lines are its text split at each `\n`, with a `\r` directly before it part of the line break. A final line break ends the last line and starts none, so `Fix the parser.\n` is one line and draws no count, and the empty string has no line. The count is `lines` less 1, so it counts the lines the row does not show, blank lines included.
- **What gives way.** While the row is wider than `columns`, the parts give way in this order, and each step applies only when the one before it still leaves the row too wide:
  1. The first line clips to its leading graphemes and the `ellipsis` glyph, down to the ellipsis alone.
  2. The message clips as a clipped message does under [Fitting one row](#fitting-one-row), down to the ellipsis alone.
  3. The count drops, with its space.
  4. The row clips to its leading graphemes that fit in `columns`.
- **Widths.** Each part measures with the view context's `width`, in the form it draws, and no step splits a grapheme.

`?`, `›`, and `·` are plain text, and `✘`, `❯`, `◉`, `◯`, and `…` are the [glyphs](../core/styles.md#glyphs) `cross`, `pointer`, `circleFilled`, `circle`, and `ellipsis`, so a terminal that takes compat forms reads `×`, `>`, `(*)`, and `( )` for the first four, and `…` in both forms, so `Searching…` and the clipped text's ellipsis read the same on every terminal. Fitting measures each glyph in the form it draws. A question hides the terminal cursor while it asks and draws its own, so the view decides where the cursor sits. The library writes the sequences that hide and show the cursor, and those that turn bracketed paste on and off, through `out.draw` with a bare view of its own, which nothing overrides. The exceptions are the run-scoped shutdown and suspend handlers under [Leaving a question](#leaving-a-question), which write straight to stderr: each runs inside its signal's handler, before the process ends or stops, where a queued draw would land too late. Core erases and redraws the region, so an overridden view that takes more or fewer rows redraws in place, and a lane message written while the question asks lands above the frame without breaking it. An active frame has no trailing newline, so its hidden terminal cursor stays on the last drawn row. The answered or cancelled line is the region's last frame: it replaces the frame, the cursor shows again, and the line stays in the scrollback when the region closes.

### Fitting a list

A select or multiselect frame fits `rows` first and `columns` second, so its redraw never scrolls the terminal.

- **The ordinary frame.** The title line, the `↑` marker, the rows in the window, the `↓` marker, the highlighted choice's description, the key help, and the issue line when the frame has an issue, each on its own line. A row's label and the issue are not clipped: the terminal wraps them, and the height estimate counts each line's wrapped rows, the issue line's included, at `columns` less 1, because a wide grapheme can leave a cell unused at a wrap, and counts one row a line when `columns` is `undefined`. While the estimate exceeds `rows` and the window holds more than one row, the window gives up one row from the side farther from the highlight, from the bottom when both sides are equally far, and from the bottom when nothing is highlighted.
- **The first line.** A list that does not search draws `?` and the message, unclipped in the ordinary frame. A list that searches draws the asking line of [Fitting one row](#fitting-one-row), with the term as its line and ` › ` as its separator, so it is one row at every width.
- **The description.** One row, indented two columns: a description wider than the columns the indent leaves, `columns` less 2, clips as a clipped message does to those columns, its leading graphemes, the `ellipsis` glyph, and its trailing graphemes. When `columns` is 2 or fewer, no column is left after the indent, and the description does not draw.
- **The compact frame.** When even one row with the ordinary frame cannot fit, the frame draws the title line, the highlighted row, the markers, the key help, and the issue line when there is an issue, and drops the description. The title line is the message clipped at grapheme boundaries in a list that does not search, and the asking line of [Fitting one row](#fitting-one-row), the term included, in a list that searches. The highlighted row is clipped with its pointer and, at a multiselect, its mark. With nothing highlighted, it is `No matches` when the list has no rows, nothing when the list has no rows while `loading`, and `No choice can be selected` when the list has rows of which none can be highlighted. The issue line clips to one row. When `rows` holds the title line, the highlighted row, and the issue line but not the key help as well, the key help drops, so the issue stays in view. The markers join the key help, `↑↓ move · Enter select · ↓ 5 more`, while the frame would exceed `rows`, the `↓` marker first, and joined they keep their order, `↑ 2 more · ↓ 5 more`; they join `Searching…` in the same way while `loading`. When `columns` is narrower than the whole key help, the markers that joined it included, it abbreviates to `↑↓ Enter` at a select, `↑↓ Space Enter` at a multiselect, and `↑↓ Tab Enter` at a multiselect that searches, and a multiselect keeps its count and the joined markers after it, `↑↓ Space Enter · 2/3 selected · ↓ 5 more`, before the line clips.
- **Two rows and one.** With 2 `rows`, the highlighted row and the title share the first row, and the key help is the second. With 1, the three share one row. Parts that share a row are joined by ` · ` and drawn whole when they fit. Otherwise the key help abbreviates, under the compact frame, and the columns the separators leave split among the parts: a part narrower than an even share keeps its width and leaves the rest to the others, the wider parts split what is left evenly, the earlier parts taking the remainder, and each part wider than its share clips to it as a clipped message does. While the separators leave fewer columns than the row has parts, the title drops first and the highlighted row next, so the key help or the issue always draws. A list that searches keeps its asking line whole on the first row instead: with 2 `rows` the highlighted row and the key help share the second, and with 1 the asking line draws alone, so the term the operator types shows. In each of these frames an issue, `✘` and its message without the indent when it shares a row, takes the key help's place while it shows, and in a list that searches with 1 `rows` it takes the asking line's place, so the issue is never lost. A key that changes the term clears the issue, under [A list's issue](#the-kinds), so the term shows again as the operator types.

## Leaving a question

A question asks only when interaction is on, and it enters raw mode through `host.stdin.setRawMode`, which a terminal stream has, whether it redraws or asks [line by line](#asking-line-by-line), though no question asked line by line writes the sequences below. An embedding host that reports a terminal on stdin supplies a stream with that method, and a question that finds none throws a `TypeError`, which a run reports as a defect with exit 1. Before it enters raw mode, it adds a synchronous listener to `context.signal` that leaves raw mode, so the terminal is cooked again at the moment of the abort. While it is open, it also registers a run-scoped [`onShutdown`](../core/signals.md#onshutdown) handler that leaves raw mode, turns bracketed paste off, and shows the cursor, so a signal that ends the process leaves the terminal cooked even when the shutdown's budget runs out, and it registers run-scoped [suspend and resume](../core/signals.md#suspend-and-resume) handlers: a suspend leaves raw mode and turns bracketed paste off before the process stops, while core erases the question's frame and shows the cursor, and the resume enters raw mode again, turns bracketed paste on again, and hides the cursor again, while core redraws the frame, under [Raw-mode readers](../core/signals.md#raw-mode-readers). A question enters raw mode before its first frame, so a key typed while that frame is written, Ctrl-C included, reaches it as a key, and raw mode holds while any question of the run is open, so a question waiting its turn never leaves a key to a cooked terminal. The one exception is an editor question's editor, which reads the terminal itself while the question leaves raw mode, under [Lending the terminal to the editor](#lending-the-terminal-to-the-editor). Every path out of the run's last open question leaves raw mode, turns bracketed paste off, pauses `host.stdin` and removes the listeners the questions added, so stdin never holds the process open after the run. Every path out of a question draws the last line, answered or cancelled, with the sequence that shows the cursor, after every frame the question queued, and the run's last open question writes CSI `?2004l` with it.

- **Ctrl-C** raises `SIGINT` on the run's signal source through `host.raise`, which starts the [shutdown](../core/signals.md#the-shutdown): core aborts the run signal, the question draws its cancelled line and throws `context.signal.reason`, and core reads the throw as a silent cancellation. The run resolves 130 and the process then ends by the signal. Every key still unread when Ctrl-C or Ctrl-\\ raises its signal, such as an Enter typed in the same read, is dropped, as a cooked terminal flushes its input on an interrupt, so no key answers the question before the signal arrives.
- **Ctrl-\\** raises `SIGQUIT`, which skips the shutdown's budget.
- **Ctrl-Z** raises `SIGTSTP`, which [suspends](../core/signals.md#suspend-and-resume) the process: the question's frame is erased and the terminal restored, and on `fg` the frame is drawn again and the question goes on reading keys. Several Ctrl-Z keys in one read suspend once, and every key still unread when Ctrl-Z raises its signal is dropped, as it is for Ctrl-C. The suspend cancels nothing.
- **A stdin that is not its signal source's own terminal**, such as one an embedding host gives `processHandle`, raises none of these signals, because `host.raise` answers `false`, under [Raw-mode readers](../core/signals.md#raw-mode-readers): Ctrl-C and Ctrl-\\ call `context.cancel()`, so the question draws its cancelled line and the run resolves 130 while the process goes on, and Ctrl-Z does nothing.
- **End of input** while a question is active, stdin closing, or Ctrl-D on an empty typed line, an empty search term included, or at a select or multiselect that does not search or an editor question that waits for Enter, calls `context.cancel()`, and the question then draws its cancelled line and throws `context.signal.reason`, and the run resolves 130. It neither accepts a default nor submits an empty answer.
- **A run signal that aborts** while a question waits, from a caller or a process signal, ends the question the same way, with the code the first cause fixed. Core closes the question's region for the cancellation, and the question draws its cancelled line in the region's abort.
- **Core closing the question's region** for a failure, such as work the action runs beside the question with `Promise.all` that rejects, or for the return of what asked it, ends the question too. The question draws its cancelled line in the region's abort, stops reading keys, and rejects with the region signal's reason. An editor question whose editor is open ends the editor first, and core's failure report waits until the lend has ended, under [Lending the terminal](../core/output.md#lending-the-terminal), so the report stays below what the editor left.
- **A signal already aborted** at the call ends the question before it draws anything.

A question waits as long as the operator takes, and the library adds no timeout. Two questions asked at once take turns, because core opens one input region at a time on a terminal, live or not: the second draws and reads keys once the first is answered or cancelled. While a question asks, every progress line's frame holds still, and each catches up once when the question closes.

## Progress

```ts sketch
import type { ActionContext, Out, OutputTerminal, Plugin } from '@loomcli/core';

interface Spinner {
  readonly frames: readonly string[]; // drawn in turn, one each interval
  readonly interval: number; // milliseconds between frames
}
interface ProgressSettings {
  readonly label: string;
  readonly total?: number; // a bar with counts; without it, a spinner
  readonly spinner?: Spinner; // this line's own spinner, over the application's style
  readonly estimate?: boolean; // the running line shows its rate and time left; absent, false
  readonly unit?: string; // what the line counts, as the rate names it: 3.3 files/s
  readonly logRows?: number; // the most log rows a running line shows under it; absent, 5
  readonly logLimit?: number; // the log lines kept to write when the line fails, warns, or is cancelled; absent, 1000
  readonly keepTasks?: boolean; // the line's tasks stay when it ends as a success or a skip; absent, false
}
interface ProgressUpdate {
  readonly completed?: number;
  readonly total?: number;
  readonly label?: string;
}
interface TrackMessages<Value> {
  readonly done?: string | ((value: Value) => string);
  readonly failed?: string | ((error: unknown) => string);
}
interface Progress {
  update(update: ProgressUpdate): void;
  log(text: string | AsyncIterable<string>): Promise<void>;
  task(settings: ProgressSettings): Progress; // a task under this line, with a handle of its own
  end(message?: string): Promise<void>;
  fail(message?: string): Promise<void>;
  skip(message?: string): Promise<void>;
  warn(message?: string): Promise<void>;
  clear(): Promise<void>;
  track<Value>(work: PromiseLike<Value>, messages?: TrackMessages<Value>): Promise<Value>;
}
type ProgressContext = Pick<ActionContext<unknown>, 'graph'> & {
  readonly out: Pick<Out, 'region' | 'draw' | 'info' | 'success' | 'warn' | 'error'>;
  readonly host?: { readonly terminal: { readonly stderr: Pick<OutputTerminal, 'rows'> } }; // the height the log rows share
};
interface ProgressStyleSettings {
  readonly spinner?: Spinner;
  readonly bar?: { readonly complete: string; readonly incomplete: string };
}

declare function progress(context: ProgressContext, settings: ProgressSettings): Progress;
declare function progressStyle(settings?: ProgressStyleSettings): Plugin;
```

```ts
// src/main.ts
import { Application } from '@loomcli/core';
import { progress } from '@loomcli/prompts';

import { buildIndex, fetchRecord } from './records.js';

export const fetchit = new Application('fetchit')
  .argument('urls', { required: true, variadic: true })
  .action(async (context) => {
    const { urls } = context.args;
    const fetching = progress(context, { label: 'Fetching records', total: urls.length });
    for (const [index, url] of urls.entries()) {
      await fetchRecord(url);
      fetching.update({ completed: index + 1 });
    }
    await fetching.end(`Fetched ${String(urls.length)} records`);
    await progress(context, { label: 'Building the index' }).track(buildIndex(), {
      done: (count) => `Indexed ${String(count)} records`,
    });
  });

// src/records.ts
export async function fetchRecord(url: string): Promise<void> {
  await fetch(url);
}

export async function buildIndex(): Promise<number> {
  return 812;
}
```

At a terminal, the first line reads, partway through:

```text
◓ Fetching records ▰▰▰▰▰▰▱▱▱▱ 6/10 · 2.4s
```

and the run leaves:

```text
✔ Fetched 10 records · 4.1s
✔ Indexed 812 records · 1.9s
```

With stderr piped, on a terminal whose `TERM` is `dumb`, or with the run's [plain switch](../core/output.md#the-plain-switch) on, the same run writes:

```text
ℹ Fetching records
✔ Fetched 10 records
ℹ Building the index
✔ Indexed 812 records
```

Work that did nothing, finished short, or leaves nothing worth keeping ends with `skip`, `warn`, or `clear`:

```ts
// src/sync.ts
import { Command } from '@loomcli/core';
import { progress } from '@loomcli/prompts';

import { cacheIsFresh, fetchRecords, readCache } from './records.js';

export const sync = new Command('sync').action(async (context) => {
  const reading = progress(context, { label: 'Reading the cache' });
  const cache = await readCache();
  await reading.clear();
  const fetching = progress(context, { label: 'Fetching records' });
  if (cacheIsFresh(cache)) {
    await fetching.skip('Fetched nothing: the cache is fresh');
    return;
  }
  const { fetched, total } = await fetchRecords(cache);
  if (fetched < total) {
    await fetching.warn(`Fetched ${String(fetched)} of ${String(total)} records`);
  } else {
    await fetching.end(`Fetched ${String(fetched)} records`);
  }
});

// src/records.ts
interface Cache {
  readonly expectedCount: number;
  readonly fresh: boolean;
}

export async function readCache(): Promise<Cache> {
  return { expectedCount: 120, fresh: false };
}

export function cacheIsFresh(cache: Cache) {
  return cache.fresh;
}

export async function fetchRecords(cache: Cache) {
  // Sample counts exercise the warning for a short fetch.
  return { fetched: 118, total: cache.expectedCount };
}
```

At a terminal, the cleared line leaves nothing, and the run leaves the skipped line, dim:

```text
ℹ Fetched nothing: the cache is fresh · 0.3s
```

or the warned line:

```text
⚠ Fetched 118 of 120 records · 3.2s
```

Where the line is not live, the cleared line's start line stays and nothing follows it:

```text
ℹ Reading the cache
ℹ Fetching records
ℹ Fetched nothing: the cache is fresh
```

A progress line shows an operator that work is under way: a spinner while the work has no known size, and a bar with counts once it has a total. `progress(context, settings)` draws one in a [live region](../core/output.md#live-region), animates it on its own timer, and reports it as [progress events](../core/output.md#progress-events), so an invocation by name and an MCP client read the same progress a terminal shows.

- **A line in a region.** `progress()` opens one region through `context.out.region()`, reports `{ label, total, completed: 0 }` with a total and `{ label }` without one, draws its first frame, and returns the line's handle at once. Several lines stack in the order they started, and a question asked meanwhile draws below them. An action, a middleware, and a configuration source each call it with their own context. `ProgressContext` reads the context's `graph` and `out`, whose `draw` writes the end lines of a [task group](#task-groups) whose tasks stay, and its optional `host`, from which a line reads stderr's `rows` to share the terminal's height under [A line's log](#a-lines-log). Each of those contexts carries the run's `host`, and a context built by hand may leave it out, so its lines draw up to their `logRows`.
- **Updates.** `update({ completed?, total?, label? })` changes what the line shows, reports the change, and draws the next frame, which a large task group can leave to its frame timer, under [Task groups](#task-groups), and an omitted field keeps its value. A `total` turns a spinner into a bar. It returns nothing, because the frame queues in call order. After the line has closed it checks its settings, as every call does, and then does nothing.
- **The frame timer.** While the line is live, the library redraws it every spinner `interval` from its own `setInterval`, advancing the spinner frame and the elapsed time, and counting down the time left of a line that shows one. The timer is unref'd, so it never keeps a process alive, and the library clears it when the region's signal aborts, whatever closed the region. It cancels and limits nothing. A line that is not live runs no timer.
- **Ending.** `end(message?)` draws the line's success line, with the message or else the label, and closes its region with `end('ended', message)`. `fail(message?)` draws its failure line and closes the region with `end('failed', message)`, so its last progress event reads `failed`. `skip(message?)` draws its skipped line, dim, and closes the region with `end('skipped', message)`, for work that had nothing to do. `warn(message?)` draws its warned line and closes the region with `end('warned', message)`, for work that finished with a problem the operator should see. Each way the end event's label is the message, so an `onProgress` observer and an MCP client read the same end text the terminal shows, and a line ended with no message keeps its last label. Each resolves once its line is written, except that a task's end in a large group can leave its line to the frame timer, under [Task groups](#task-groups), and resolves without waiting for it.
- **Clearing.** `clear()` removes the line and leaves nothing, with one exception: under [Lending the terminal](../core/output.md#lending-the-terminal), a frame drawn before the terminal was lent stays where it was drawn, so a line cleared during or after a lend leaves that frame, and so does a task cleared just before one while its removal waits for the frame timer, under [Task groups](#task-groups). It draws an empty last frame, which does not pass through the [progress view](#progress-view), and closes its region with `end('ended')`, so the rows above the line stay as they were, the lines below close the gap, and no blank row is left. Its end event reads `ended` with the last label. Only the author's code removes a line, through its own `clear()` or the success of a group above it, under [Task groups](#task-groups): a line that fails, warns, or is cancelled keeps its text and its log unless a group above it then succeeds, `end` and `skip` remove the log rows and keep the end line, and nothing clears a line on its own. `clear()` on a line with tasks removes them with it.
- **After an end.** Once the line has ended, failed, been cancelled, been skipped, been warned, or been cleared, `end`, `fail`, `skip`, `warn`, and `clear` do nothing and resolve. `log()` does nothing for a string and resolves, and reads an iterable to its end and discards its text, under [A line's log](#a-lines-log). `task()` returns a task that has ended too, under [Task groups](#task-groups).
- **Tracking work.** `track(work, { done?, failed? })` awaits `work`, and ends the line only as a success or a failure. When it resolves, the line ends with `done`, and `track` returns the value. When it rejects, the line fails with `failed`, and `track` rejects with the same rejection, unchanged. `done` is a string or a function of the resolved value, and `failed` a string or a function of the rejection, so either message can say what happened, and each defaults to the label. When the line has already closed, `track` only returns the value or rethrows.
- **Cancellation.** The handle has no cancel method. When the run is cancelled, core closes the line's region for the cancellation, and the line draws its cancelled line in the region's abort, with its kept log lines above it. A line started after the run is cancelled finds its region already closed, so it draws and writes nothing and starts no timer.
- **A failing run.** When the run fails with a line still open, core closes the line's region for the failure before it renders the failure report, and the line draws its failure line with its label in the abort, with its kept log lines above it, so the report follows every line. A line the action leaves open draws its success line with its label when the action returns. A line a middleware or a configuration source leaves open stays open through the action, so a middleware can show a line around the whole run, and draws its success line with its label once the middleware chain has unwound.
- **Off a terminal.** When the region is not live, because stderr is not a terminal, the terminal does not [redraw](../core/output.md#live-region) in place (the run's [plain switch](../core/output.md#the-plain-switch) on, `TERM=dumb`, or `CI` set and not `false`), the run is an [invocation by name](../core/invocation.md#invocation-by-name), or the run's [verbosity](../core/verbosity.md) is -1, the line draws nothing. `progress()` writes its label once through `context.out.info`. `end` and a resolved `track` write the end message through `context.out.success`, `skip` writes it through `context.out.info`, `warn` through `context.out.warn`, and `fail`, a rejected `track`, and a failing run write it through `context.out.error`. An update and `clear` write nothing, and a cancellation writes no end line, so a cleared line leaves its start line alone, and no line carries the elapsed time, the rate, or the time left. `log()` shows nothing while the line runs. A line that fails or warns writes its kept log lines above its end line, and a cancelled line writes them alone, under [A line's log](#a-lines-log). A task's lines go through the same lanes, its text stepping in two columns for each level after the glyph, under [Task groups](#task-groups). So under `-q` the start, success, and skipped lines hide with their lanes and a warned or failure line prints, and under an invocation by name the lines land in `messages`. The library reads the region's `live` and never the verbosity.
- **Reports.** The line reports at its start, at each update, and when it closes, so an [`onProgress`](../core/invocation.md#invocation-by-name) observer and an [MCP](../plugins/mcp.md) client read `started`, `updated`, and `ended`, `failed`, `skipped`, `warned`, or `cancelled`, whether or not the line draws. A cleared line reads `ended`.
- **The values.** `label`, an update's `label`, and the end messages are marked strings, as a lane message is, so an author escapes raw data with `style.escape` first. `total` and `completed` are counts of 0 or more, which the library draws as given, and `completed` may pass `total`.
- **Rate and time left.** With `estimate: true`, a running line also shows how fast its work goes and how long it has left, under [Rate and time left](#rate-and-time-left).
- **A log.** `log(text)` shows a child program's output, or any other text, under the running line, removes it on success, and keeps it on failure, under [A line's log](#a-lines-log).
- **Tasks.** `task(settings)` opens a line under this one, drawn indented under it as one tree, which collapses when the group succeeds and stays when it fails, under [Task groups](#task-groups).
- **No limit.** A line shows until its work ends. The library adds no timeout and no stall check.

### Rate and time left

```ts
// src/copy.ts
import { Command } from '@loomcli/core';
import { progress } from '@loomcli/prompts';

import { copyFile, listFiles } from './files.js';

export const copy = new Command('copy').action(async (context) => {
  const files = await listFiles();
  const copying = progress(context, {
    estimate: true,
    label: 'Copying files',
    total: files.length,
    unit: 'files',
  });
  for (const [index, file] of files.entries()) {
    await copyFile(file);
    copying.update({ completed: index + 1 });
  }
  await copying.end(`Copied ${String(files.length)} files`);
});

// src/files.ts
export async function listFiles(): Promise<readonly string[]> {
  return ['a.txt', 'b.txt'];
}

export async function copyFile(file: string): Promise<void> {
  await Promise.resolve(file);
}
```

At a terminal, the line reads, partway through:

```text
◓ Copying files ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · 3.3 files/s · about 24s left
```

and the run leaves the end line without either part:

```text
✔ Copied 120 files · 31.6s
```

A line whose settings set `estimate` shows its rate and its time left while it runs. It computes both from the counts its author reports through `update` and from `Date.now()`, the clock it already reads for the elapsed time, and draws them on the frames it already draws, so it adds no timer and puts none on the author's work.

- **The settings.** `estimate: true` turns both parts on, and without it, or with `false`, the line draws as before. `unit` names what the line counts, as the author writes it, plural included, and the rate names it: `3.3 files/s`. Neither changes after `progress()` opens the line.
- **Samples.** The line keeps a sample, a time and a count, for each `update` that states `completed`: that count at the time of the update. The opening is no sample, so the first report is the window's first sample, and a count done before it, such as the share a resumed download already had, never enters the rate. An update that states the same count again is a sample, so reports through a stall slow the rate, and an update that states only `total` or `label` is none.
- **The rate.** The rate is measured from the window's anchor to its newest sample, the latest report. The anchor is the latest sample at least 10 000 milliseconds before the newest one, or, when no sample is that old, the window's first sample, the first report or a restart. With `c` the count and `t` the time in milliseconds, the rate in units per second is `(c_newest − c_anchor) × 1000 ÷ (t_newest − t_anchor)`. So reports many times a second measure over the last 10 seconds, reports a minute apart measure between the last two, and the rate follows work whose speed changes. Between reports the rate holds.
- **Enough progress.** The rate is known once the anchor and the newest sample are at least 1000 milliseconds apart, so at the second report at the earliest. Until then the line shows neither part.
- **The time left.** With a known rate above 0, a `total`, and `completed` below it, the time left at a frame, in milliseconds, is `(total − c_newest) × (t_newest − t_anchor) ÷ (c_newest − c_anchor) − (now − t_newest)`, held at 0, where `now` is the time the frame is built and `total` is the line's current total. So the estimate made at a report counts down on each frame the timer draws until the next report sets it afresh, and one that reaches 0 first holds at 0.
- **The edges.** A rate of 0, when the anchor and the newest sample hold the same count, reads `0/s` with no time left. A report whose `completed` is below the newest sample's restarts the window at that report, so neither part shows until a report at least a second after it. Once `completed` reaches or passes `total`, the rate shows and the time left does not. A `total` an update changes takes effect in the time left at the next frame and leaves the rate alone. A line without a `total` shows the rate alone, `◑ Reading rows 1204 · 3.0s · 400/s` after reports of 204 at 500 milliseconds and 1204 at 3000, and a line that reports no `completed` shows neither.
- **A worked sequence.** A line opens at time 0 with `total: 120` and `estimate: true`, and its author reports these counts and no others. Each row is the frame drawn at the report, and the first report's frame shows neither part.

  | Time (ms) | `completed` | Anchor     | Rate                        | Time left                                     |
  | --------- | ----------- | ---------- | --------------------------- | --------------------------------------------- |
  | 500       | 1           | None       | Not known, neither part     | Not known                                     |
  | 3000      | 10          | 1 at 500   | 9 × 1000 ÷ 2500, `3.6/s`    | 110 × 2500 ÷ 9 = 30 555.6, `about 31s left`   |
  | 12 000    | 40          | 1 at 500   | 39 × 1000 ÷ 11 500, `3.3/s` | 80 × 11 500 ÷ 39 = 23 589.7, `about 24s left` |
  | 13 000    | 70          | 10 at 3000 | 60 × 1000 ÷ 10 000, `6.0/s` | 50 × 10 000 ÷ 60 = 8333.3, `about 9s left`    |
  | 14 000    | 100         | 10 at 3000 | 90 × 1000 ÷ 11 000, `8.1/s` | 20 × 11 000 ÷ 90 = 2444.4, `about 3s left`    |

  A frame the timer draws at 12 500 reads `about 24s left`, from 23 089.7. Frames at 16 000 and 17 000, with no report after 14 000, hold 444.4 and 0, and each reads `about 1s left`.
- **The rate's format.** A rate of 0 reads `0/s`, and `0 files/s` with a `unit`. Otherwise it reads per second when it is at least 1 a second, per minute when it is at least 1 a minute, and per hour below that, with the suffix `/s`, `/min`, or `/h`. In that unit of time, a rate of 10 or more reads as a whole number and one under 10 with one decimal, each rounded down: `1204/s`, `3.3/s`, `15/min` for 0.25 a second, and `0.5/h`. A `unit` stands between the number and the suffix after a space: `3.3 files/s`.
- **The time left's format.** `about`, the span, and `left`. The span counts whole seconds, rounded up, and at least 1. Under 60 of them it reads seconds, `about 24s left`; otherwise minutes, the seconds ÷ 60 rounded half up, while that is under 60, `about 3m left`; and otherwise hours, the seconds ÷ 3600 rounded half up, `about 2h left`. So 89 seconds reads `about 1m left`, 90 reads `about 2m left`, and 3570 reads `about 1h left`.
- **Where they show.** On a running line alone, after the elapsed time, the rate first, each after a dim `·` and drawn dim, as the elapsed time is. An end line shows neither, and where the line does not draw, its start and end lines carry neither. On a row too narrow for them they give way, the rate first, under the [progress view](#progress-view).
- **The words.** `about`, `left`, `/s`, `/min`, and `/h` are fixed labels of the progress view, as `(cancelled)` is, so they stay with the view that prints them. The `unit` is a marked string, as the label is, so an author escapes raw data with `style.escape` first.
- **Progress events.** No event carries the rate or the time left. An `onProgress` observer or an MCP client reads the counts and measures a rate against its own clock if it needs one.

### A line's log

```ts
import { PassThrough } from 'node:stream';

import { Command, FatalError } from '@loomcli/core';
import { progress } from '@loomcli/prompts';

export const install = new Command('install').action(async (context) => {
  const { host, signal, style } = context;
  const stdout = new PassThrough({ encoding: 'utf8' });
  const stderr = new PassThrough({ encoding: 'utf8' });
  async function* text(stream: PassThrough): AsyncGenerator<string> {
    for await (const chunk of stream) {
      yield style.escape(String(chunk)); // the child's raw text, escaped chunk by chunk
    }
  }
  const installing = progress(context, { label: 'Installing dependencies' });
  // One log() call for each stream, so a partial line of one never joins a partial line of the other.
  const logged = Promise.all([installing.log(text(stdout)), installing.log(text(stderr))]);
  const exit = await host.spawn('npm', ['install'], { signal, stderr, stdout }).exited;
  stdout.end();
  stderr.end();
  await logged;
  if (exit.kind !== 'exited' || exit.code !== 0) {
    await installing.fail();
    throw new FatalError('npm could not install the dependencies. Fix what its lines above name, then run the command again.');
  }
  await installing.end('Installed dependencies');
});
```

At a terminal, the line reads, partway through, with the newest five lines of npm's output under it, dim:

```text
◓ Installing dependencies · 4.2s
  npm http fetch GET 200 https://registry.npmjs.org/react 81ms
  npm http fetch GET 200 https://registry.npmjs.org/react-dom 77ms
  npm http fetch GET 200 https://registry.npmjs.org/scheduler 64ms
  npm http fetch GET 200 https://registry.npmjs.org/loose-envify 59ms
  npm http fetch GET 200 https://registry.npmjs.org/js-tokens 61ms
```

When the install succeeds, the rows go, and the run leaves the success line alone:

```text
✔ Installed dependencies · 9.8s
```

When it fails, the line writes the lines it kept above its failure line, dim, where they stay in scrollback, and the failure report follows:

```text
  npm error code E404
  npm error 404 Not Found - GET https://registry.npmjs.org/left-padd - Not found
  npm error 404
  npm error 404  'left-padd@*' is not in this registry.
✘ Installing dependencies · 3.2s
```

Where the line does not draw, it shows nothing while it runs, and the same failure writes:

```text
ℹ Installing dependencies
  npm error code E404
  npm error 404 Not Found - GET https://registry.npmjs.org/left-padd - Not found
  npm error 404
  npm error 404  'left-padd@*' is not in this registry.
✘ Installing dependencies
```

`log(text)` adds lines to the line's log: one line, text that holds several, or an async iterable of text, such as a child program's output as it arrives. While the line runs, its newest lines show under it, and older ones scroll out. A line that ends well takes them away, and one that fails, warns, or is cancelled keeps them where the operator can read why.

- **The text.** `log()` takes a string or an `AsyncIterable<string>`, as a [streamed message](../core/output.md#a-streamed-message) does, and the types refuse a plain iterable and an array. The text is a marked string, so escape a child program's raw text with `style.escape`, chunk by chunk, and keep each style call inside one line. A chunk that is not a string gets no rule: a Node `Readable` yields `Buffer` chunks unless its encoding is set, so pass one after `setEncoding('utf8')`, or a `PassThrough` built with `encoding: 'utf8'`, as above. [`host.spawn`](../core/host.md#child-programs) never ends a stream it writes into, so end it once the child has exited.
- **Lines.** A line ends at `\n`, and a `\r` directly before it is part of the line break, also when two chunks split the CRLF. A chunk that ends inside a line leaves it unfinished, and the end of the string or the iterable finishes it. A final line break starts no line, so `'Done\n'` is one line, `'a\nb'` is two, and the empty string is none. A blank line is a line. A lone `\r`, one no `\n` follows, starts the line over once text follows it, as a child program redraws its own progress, so `'Fetching 10%\rFetching 20%\n'` is the line `Fetching 20%`, and `'Fetched\r'` keeps `Fetched`.
- **What a row shows.** A row is two spaces and the line's plain text, all of it dim. The author's styles and the color, hyperlink, and terminal control sequences a child program writes draw nothing, and neither does any other control character but the tab, such as a backspace or a bell. Each tab expands to the next multiple of eight columns from the start of the line, and a line or paragraph separator or a bidirectional control that is left draws as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it, such as `\u202e`, so no row moves the cursor or breaks the frame. A row never wraps: while it is wider than the view context's `columns`, or 80 columns when `columns` is `undefined`, measured in the form it draws, its text clips to its leading graphemes and the `ellipsis` glyph, down to the ellipsis alone, and at 2 columns or fewer the row is its leading columns that fit.
- **While the line runs.** Where the line draws, its newest `logRows` lines show under it, the oldest on top. An open iterable's unfinished line shows as the newest row while it grows, so a child program's own `\r` progress shows its latest state. `log()` draws no frame of its own: the rows show at the line's next frame, from its timer or an `update`, so a child program that writes thousands of lines a second costs no more frames than the spinner draws. A line with no log draws as it did before. Each frame clips to the `columns` it reads, so the rows follow a narrowed terminal at the next frame. The frame is the line and at most `logRows` rows, 6 rows by default, and fewer on a short terminal, under The terminal's height below.
- **The terminal's height.** A stack taller than the terminal cannot be erased above its top row, under [Live region](../core/output.md#live-region), so the run's open progress lines share stderr's `rows`: each line keeps its own row, and the rows left are divided among the lines that have a log, so each shows fewer than its `logRows`, down to none.
  - The lines that share are the open lines whose region is live and that draw on one terminal in one process: those whose contexts carry the same `host.terminal.stderr`, which an action's, a middleware's, and a configuration source's context of one run share and two runs do not. A line joins when it opens live and leaves at any end, a clear, or its region's close. A task whose end or clear waits for the frame timer, under [Task groups](#task-groups), leaves its rows on the screen until its tree draws, so the rows that tree's latest frame drew stay counted for every other line and tree until then. A task of the same tree that no frame has drawn yet takes the row of one that ended, whichever came first, and it leaves nothing to count when it ends undrawn. A line that is not live never joins and is never fitted.
  - A line reads `rows` from its context's `host` each time it builds a frame, as the select question does, so a resize takes effect at the line's next frame. With no `host`, or with `rows` `undefined` or not above 0, the line draws up to its `logRows`, and a line whose context has no `host` does not join.
  - The budget for log rows is `rows` less one row for each line that shares, a line's own row counting as one. When it is 0 or less, no line draws a log row.
  - A line needs the smaller of its `logRows` and the rows its log has to show, an open iterable's unfinished row included, so a line with `logRows: 0` or an empty log needs none and takes none. The budget is divided among the lines with a need in equal shares: a line never gets more than its need, the rows it does not need go to the others, and a remainder that cannot be divided equally goes one row each to the lines that opened first.

    | `rows` | Open lines and the rows each log has to show | Budget | Shares, in opening order |
    | ------ | -------------------------------------------- | ------ | ------------------------ |
    | 10     | Two, each with 6 lines, so each needs 5      | 8      | 4, 4                     |
    | 24     | Five, each with 6 lines                      | 19     | 4, 4, 4, 4, 3            |
    | 6      | Two, one with 1 line and one with 6          | 4      | 1, 3                     |
    | 10     | Three: 6 lines, an empty log, and 6 lines    | 7      | 4, 0, 3                  |
    | 3      | Three, each with 6 lines                     | 0      | 0, 0, 0                  |

  - Each line draws on its own timer, so it learns of a change, a line opened or ended, a log that grew, or a resize, at its own next frame. At each frame it draws the smaller of its share and what is left of `rows` after every sharing line's own row and the log rows the other lines drew in their latest frames, the newest rows of its log as before. So a line shrinks to its share, or below it, at its next frame, and it grows only into rows the others have already given up. Once every line has drawn a frame since a change, the stack is within the terminal, and each line's next frame draws its whole share. No frame makes the stack taller than the terminal. A line that opens when the stack has no row left for its own row first has each other tree that still holds the log rows of a task that has ended, or a row of its own that no newer task has taken, draw again, in the order they opened, and then its own tree, when it holds such rows and the stack fits without them. When that leaves no row, each other tree that draws log rows or finished rows draws again under the same rule, in the order they opened. The line then draws its first frame. A terminal that grows narrower or shorter between frames stays under core's [resize](../core/output.md#live-region) rule, as for every view.
  - The kept lines a failed, warned, or cancelled line writes are every kept line, whatever it drew, and plain output, progress events, `track()`, and the settings are unchanged.
  - A line's own row counts as one row. The default view keeps it to one row while the line runs, under [A narrow row](#progress-view), so the count is exact for it, while an application's own view that draws a row wider than the terminal is still counted as one row for each line. Rows other writers hold are not counted: an open question's region, a region an author opens by hand, and a streamed message's unfinished row. Lines alone, with no log rows, can still take more than the terminal's rows.
  - Each open task of a [task group](#task-groups) shares as a line, and the end lines a tree shows for its finished tasks take the rows the log rows leave, the first to finish giving way first, under [Task groups](#task-groups).
- **The settings.** `logRows` is the most rows a running line shows, 5 when absent, and `logLimit` the count of lines the line keeps to write when it fails, warns, or is cancelled, 1000 when absent. Each is a whole number of 0 or more, and neither changes after `progress()` opens the line. `logRows: 0` shows no row, and the line still keeps its lines. `logLimit: 0` keeps none, so a failure writes no log line and no sentence. The rows are the newest `logRows` lines whatever `logLimit` says.
- **Success removes the rows.** `end`, `skip`, `clear`, a resolved `track`, and a line its opener leaves open for completion draw their last frame with no rows, and core erases the whole running frame before it draws it, so the rows leave no blank row. Where the line does not draw, these ends write nothing for the log.
- **Failure keeps the lines.** `fail`, a rejected `track`, a failing run, `warn`, and a cancellation write the kept lines as one message above the end line, whether or not the line draws. The message goes through the lane of the end line's level, so the lines stay on stderr with it: `out.error` for a failed line, and `out.warn` for a warned or a cancelled line. Both write at every verbosity, so a failure under `-q` still shows them, and under an invocation by name they land in `messages`. The message draws through the library's own view, so it carries no glyph: each kept line draws as a row does, two spaces and its text, dim, but whole, and the terminal wraps a long one. The line writes the message and its end line at the same moment, so the kept lines stand directly above the end line, and a failing run writes them before core's failure report, which stays last. While a question or a lend holds the frames, the end line moves into scrollback when the hold ends, as every last frame does. A line with no log writes no message. A cancelled line where the line does not draw writes no end line, so its kept lines stand alone. A task that fails or warns while its root draws holds its kept lines until its tree is written, directly above its end line, under [Task groups](#task-groups).
- **The dropped lines.** When the line finished more lines than the message writes, the message opens with a row that says how many earlier lines it leaves out, drawn as a kept line is: `1 earlier line was dropped.`, or `1203 earlier lines were dropped.` for 1203. The count is every finished line less the `logLimit` lines the message writes, so 20 lines with `logRows: 5` and `logLimit: 3` read `17 earlier lines were dropped.`
- **The bound.** The line holds the newest `logLimit` lines, or the newest `logRows` when that is more, and counts every line it finished. A line longer than 4096 code points keeps its first 4096 and the `ellipsis` glyph after them, and the rest of that line is read and discarded, so a child program's one long line costs no more. An open iterable's unfinished line is bounded the same way.
- **When it resolves.** For a string, `log()` resolves at once, once its lines are in the log. For an iterable, it resolves once the iterable has ended and its last line is in the log. Await it before ending the line, so the end keeps every line.
- **A throw.** When an iterable throws, the lines it gave stay, its unfinished line is finished, and `log()` rejects with the thrown value, unchanged. The line keeps running: ending it is the action's, and a rejection that fails the run fails the line, which keeps its lines.
- **Several at once.** Each call keeps its own unfinished line, and no call waits for another. Finished lines join the log in the order they finish, so two iterables open at once interleave line by line and never tear a line. Each open iterable's unfinished line shows after the finished rows, in the order the calls were made, and counts toward `logRows`.
- **At an end.** When the line ends, each open iterable's unfinished line joins the log first, so the kept lines hold what the operator last saw. An iterable still open then, or one passed to `log()` after the end, is read to its end and its text discarded, and its call resolves at that end or rejects when it throws. The line never stops an iterable, so a child program writing into a stream the action passed never blocks on a full pipe. `log()` with a string after the end does nothing and resolves.
- **Tracking work.** `track()` is unchanged: a resolved `track` removes the rows as `end` does, and a rejected one keeps the lines as `fail` does.
- **Progress events.** No event carries a log line. An `onProgress` observer reads the counts and the label as before, and an MCP client reads the kept lines in a failing call's `messages`.
- **No limit.** The line puts no timer on the work and never limits how long an iterable stays open. An application that needs a timeout sets one in its own work, such as `AbortSignal.timeout(ms)` passed to `host.spawn`.

### Task groups

```ts
// src/deploy.ts
import { Command } from '@loomcli/core';
import { progress } from '@loomcli/prompts';

import { buildImage, layersOf, pushLayer, runMigrations } from './release.js';

export const deploy = new Command('deploy').action(async (context) => {
  const { style } = context;
  const deploying = progress(context, { label: 'Deploying' });
  await deploying.task({ label: 'Building the image' }).track(buildImage(), { done: 'Built the image' });
  const layers = await layersOf();
  const pushing = deploying.task({ label: 'Pushing the image', total: layers.length });
  for (const [index, layer] of layers.entries()) {
    await pushLayer(layer);
    await pushing.log(`Pushed layer ${style.escape(layer)}`);
    pushing.update({ completed: index + 1 });
  }
  await pushing.end('Pushed the image');
  await deploying.task({ label: 'Running migrations' }).track(runMigrations(), { done: 'Ran migrations' });
  await deploying.end('Deployed');
});

// src/release.ts
export async function buildImage(): Promise<void> {}

export async function layersOf(): Promise<readonly string[]> {
  return ['sha256:4f1c'];
}

export async function pushLayer(layer: string): Promise<void> {
  await Promise.resolve(layer);
}

export async function runMigrations(): Promise<void> {}
```

At a terminal, the group reads, partway through:

```text
◓ Deploying · 4.2s
  ✔ Built the image · 3.0s
  ◓ Pushing the image ▰▰▰▱▱▱▱▱▱▱ 1/3 · 1.2s
    Pushed layer sha256:4f1c
```

When the group succeeds, its tasks go, and the run leaves its end line alone:

```text
✔ Deployed · 9.1s
```

When the second push throws, the run fails with the group open, and the tasks stay under it, the failed task's kept log lines, dim, directly above its end line. The failure report follows:

```text
✘ Deploying · 6.3s
  ✔ Built the image · 3.0s
    Pushed layer sha256:4f1c
  ✘ Pushing the image · 3.3s
```

Where the line does not draw, each line writes its plain lines as they happen, a task's text stepping in under its parent's after the glyph:

```text
ℹ Deploying
ℹ   Building the image
✔   Built the image
ℹ   Pushing the image
✔   Pushed the image
ℹ   Running migrations
✔   Ran migrations
✔ Deployed
```

`task(settings)` opens a task under the line it is called on: a full progress line, with a handle of its own, drawn indented under its parent. A line with tasks and its tasks, to any depth, are a task group, and the line `progress()` opened is the tree's root.

- **A task is a line.** Its handle is a `Progress`, so it updates, logs, tracks, ends in every way a line does, and opens tasks of its own. Its settings are its own, and none is inherited from its parent. A root's depth is 0, and a task's is one more than its parent's.
- **The author schedules.** The library runs and orders nothing. The action decides what runs when, one task after another or several at once, and when each ends.
- **One frame.** The root's region draws the whole tree as one frame, through the [progress view](#progress-view). Each task opens a region of its own through its root's context, for its reports and its end, and never draws in it, so it takes no rows. A task opened after an unrelated line still draws directly under its parent, and core closes a tree's regions together.
- **The rows.** The frame is the root's row and its log rows, then each of its tasks in the order they opened, each drawn the same way with its own tasks. A line's row is indented two columns for each level of its depth, and its log rows two columns more. A finished task shows its end line, with its glyph and its elapsed time, in its place until its parent ends, and after that while its parent keeps its tasks, until a group above it collapses, it is cleared, or its root ends. An end line's figures stop at its end: its elapsed time runs from its opening to its end, and its counts are those it ended with, so `✔ Built the image · 3.0s` reads the same at every later frame and in the written tree. While the root runs, every row of the frame keeps to one row, a running line's and a finished task's end line alike, its label clipped with the ellipsis under [A narrow row](#progress-view), and the end lines written when the tree's tasks stay keep their whole text. The root's frame timer animates the tree at the root's spinner interval, and each running line advances its own spinner by one frame at each tick. A task's `log()` rows show at the next frame.
- **When a frame is drawn.** A tree of up to 24 running lines, its root included, draws a frame at each open, each update, and each task's end, whether by `end`, `fail`, `skip`, `warn`, `clear`, or a settled `track`. A larger tree does so only when its last frame is at least one root spinner interval old, and otherwise the frame timer's next tick shows every line that opened, changed, or ended since, so opening or ending hundreds of tasks at once does not draw the whole tree for each one. A task's end counts the lines that still run after it, and it resolves without waiting for that tick. The root's own end always draws at once. Core holds the frame still while an input region is open, so a library question draws the lines that still wait as it is asked and again as it closes. Nothing draws them first before `out.lendTerminal`, before an input region the author opens with `out.region({ input: true })`, or before a question when the tree's context has no `host`, and work that holds the event loop holds the timer too. In those cases, the lines of a larger tree that opened, changed, or ended within the last interval can show their new state only once that work settles or that region closes. Progress events are never delayed.
- **A task's end while its parent runs.** `end`, `skip`, and a resolved `track` draw its success or skipped line in its place, and `fail`, `warn`, and a rejected `track` its failure or warned line, each without its log rows. `clear()` removes the task and its own tasks from the tree, and the rows below close the gap. The parent keeps running.
- **A parent's end with tasks open.** A task still open when its parent ends takes the parent's end, with its own label, and so does every open task under it: `end` and a resolved `track` end it as a success, `fail` and a rejected `track` as a failure, `skip` as skipped, `warn` as warned, and `clear` clears it. The tasks end deepest first: each open task's own open tasks end before it, and siblings in the order they opened, so each task's end event comes before its parent's.
- **Core's closes.** When core closes the tree's regions, for its opener's completion, for a failing run, or for cancellation, the tree ends there, as its root ends that way, and every open line takes that end. A failing run's tree is written in the region's abort, before the failure report. Each region's end event is the one core builds as it closes the region, and core closes regions in the order they opened, so the root's end event comes first and each open task's follows in the order the tasks opened, the reverse of a parent's own end. The plain lines of the same close are written deepest first, so under an invocation by name its events and its `messages` read in different orders.
- **Collapse.** A group that ends as a success, through `end` or a resolved `track`, as skipped, or by core's close for completion leaves its own end line alone, and its tasks go, whatever each ended as: a task that failed or warned in a group that then succeeds goes too, its kept lines included, because the group's end has the say. A skip falls on the side of success, as it does when it removes a line's log rows. At the root, core erases the whole running frame before it draws the end line, so no blank row is left. A group under a running parent collapses in place.
- **The tasks stay.** A group that fails, through `fail`, a rejected `track`, or a failing run, warns, or is cancelled keeps its tasks under it as they stood. Under a running parent they stay in place, its end line drawing them under it at every later frame, and at the root they are written into scrollback.
- **Keeping the tasks.** `keepTasks: true` keeps a group's tasks when it ends as a success or a skip too. It is the group's own setting: a task's own tasks collapse by the task's setting, and `clear()` removes a group's tasks whatever it says.
- **Writing the tree.** When a root ends with tasks under it, ones it holds and has not cleared, and they stay, its region draws an empty frame, and the library writes the tree above the stack, one line at a time from the root down, each line followed by its tasks in opening order. It writes the whole tree, also the finished rows that gave way to the terminal's height in the latest frame. A line's kept log lines come first, when it has any, through `out.error` for a failed line and `out.warn` for a warned or cancelled one, each kept line two columns further in for each level. Its end line follows, through `out.draw` and the progress view, so the application's override draws it, with one line break after it. So each line's kept lines stand directly above its own end line, and no other region's last frame lands inside the tree. While a question holds the frames, the tree is written at once and the stack shows the running tree until the question closes. While the terminal is lent, the writes land where the child program's cursor is. A root with no task under it ends as a line does under [A line's log](#a-lines-log).
- **A task's log.** A task's log rows draw under its row, indented with it, and clipped so the whole row fits. When a task fails or warns while its root runs, its kept lines wait, unwritten, and are written with the tree, directly above the task's end line. When the task's group, or any group above it, collapses, they go with it.
- **The terminal's height.** A tree shares stderr's rows by the rule of [A line's log](#a-lines-log). Each open task is a line that shares, with its own row and its log's need. A finished task's end line that the tree shows is a finished row, and finished rows give way first: they take the rows left after each line's own row and each line's log share, divided among the trees as log rows are among lines, and a tree shows its newest ones, so the task that finished first gives way first. A row that gives way shows again at a later frame with room for it. A tree draws its log rows and finished rows within what the other lines' and trees' latest frames left, and a task's end turns its own row into a finished row, so its end adds no row. The default view draws each line's row and each finished row on one row, so the counts are exact for it, and an application's own view that draws a row wider than the terminal is still counted as one row for each line. Roots and running tasks alone can still take more rows than the terminal has.
- **Where the tree does not draw.** Each line writes its plain lines when they happen, as a line does, through the lane like any message, and a task's text steps in two spaces for each level, inside the message and after the glyph, so the glyphs stay in one column: `task()` writes its label through `out.info`, `ℹ   Building the image`, and its ends write through the same lanes as a line's, `✔   Built the image`, `✘   Pushing the image`, `ℹ   Pushed nothing: the image is current`, and `⚠   Pushed 2 of 3 layers`, while `clear()` and a cancellation write no end line. When the text holds several lines, every line takes the same indent. A row the lane wraps at a terminal's width continues under the lane's glyph column, as any message's does, without the task's step. A task that fails, warns, or is cancelled writes its kept lines above its end line at its own end, each at the column where that task's text starts, 4 columns at depth 1 and 6 at depth 2, `    npm error code E404`. Because the indent is inside the message, an application's lane override draws every line, a task's and a root's.
  - The lines land in the order they happen, so the tasks of different parents interleave, and the indent shows a line's depth, not its parent. Open tasks that take their parent's end write their end lines first, deepest first, then the parent's kept lines and end line, so a task's end line lands between its parent's start and end lines.
  - Nothing collapses, and under an invocation by name the same lines land in `messages`, their indent included.
- **Each line's own figures.** A line's counts, bar, rate, time left, and elapsed time are its own. A parent shows the counts its own `update` reports and nothing of its tasks', and its elapsed time runs from its own opening. A finished line's figures stop at its end.
- **Progress events.** Each task reports as a line does, under its own label, so an `onProgress` observer and an MCP client receive one `started` event and one end event for each task. No event names its parent. A parent's own end reports its open tasks' ends before its own, and core's closes report the root's first, under Core's closes above.
- **After an end.** `task()` on a line that has ended, failed, been cancelled, been skipped, been warned, or been cleared returns a task that has ended too: it opens no region, reports nothing, draws and writes nothing, and every method does what it does after an end. `task()` on a line that does not draw opens a task that does not draw.
- **No limit.** The library sets no limit on a group's tasks or its depth. A finished task holds its end line and, when it failed, warned, or was cancelled, at most its `logLimit` kept lines, until its group collapses or its root ends, and a collapse and a clear release the tasks they remove.

### Progress style

```ts
import { Application } from '@loomcli/core';
import { progressStyle } from '@loomcli/prompts';

const spinner = { frames: ['|', '/', '-', '\\'], interval: 80 };

export const app = new Application('fetchit', {
  plugins: [progressStyle({ spinner, bar: { complete: '█', incomplete: '░' } })],
});
```

`progressStyle(settings?)` sets how every progress line of the application looks. It is an ordinary [plugin](../core/plugin-contract.md) whose identity is `@loomcli/prompts`, and an application that leaves it out draws the defaults.

- **One value.** The plugin declares no option, middleware, Command, view, or slot. It lists one Command-target [extension](../core/extensions.md), `@loomcli/prompts/progress-style`, whose value its `onCommandAttach` hook adds to the root Command alone, and `progress()` reads it from `context.graph.root` with `readExtension`. The package does not export the descriptor.
- **The spinner shape.** A spinner is `{ frames, interval }`, the shape every entry of [cli-spinners](https://github.com/sindresorhus/cli-spinners) has, so any entry drops in. One call's `spinner` setting wins over the style for its line.
- **Defaults.** Without the plugin, and for each setting it omits, a line draws cli-spinners' `circleHalves` frames, `◐ ◓ ◑ ◒`, every 80 milliseconds, and a bar of `▰` complete cells and `▱` incomplete cells.
- **No checks.** `progressStyle()` and `progress()` judge no setting: the types bound each one, and the counts, labels, frames, cells, and interval are the author's values, drawn as given.

### Progress view

```ts sketch
interface ProgressLine {
  readonly state: 'running' | 'ended' | 'failed' | 'cancelled' | 'skipped' | 'warned';
  readonly label: string; // the end message once the line has ended, failed, been skipped, or warned
  readonly completed: number | undefined;
  readonly total: number | undefined;
  readonly frame: string; // the spinner's current frame
  readonly bar: { readonly complete: string; readonly incomplete: string };
  readonly elapsed: number; // milliseconds since progress() or task() opened the line, to its end on an end line
  readonly estimate?: boolean | undefined; // the line's estimate setting; absent, false
  readonly rate?: number | undefined; // units per second over recent reports; undefined until known
  readonly remaining?: number | undefined; // milliseconds left at rate, counting down; undefined when none
  readonly unit?: string | undefined; // what the line counts, as the author wrote it
  readonly log?: readonly string[] | undefined; // the log rows the line draws at this frame, fitted to the height, oldest first; empty on an end frame
  readonly depth?: number | undefined; // 0 for a root, one more than its parent's for a task; absent, 0
  readonly tasks?: readonly ProgressLine[] | undefined; // the tasks shown under the line at this frame, in opening order; empty on a root's last frame
}
```

`progressLine` is the declared view `@loomcli/prompts/progress`, exported from `@loomcli/prompts/views`, so an application restyles every progress line with [`override`](../core/views.md), as it restyles a question frame. The default view renders one line with no trailing newline, through core's style tokens and glyphs:

| Line                                   | Rendering                                                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Running, no total                      | The frame in `highlight`, the label, then a dim `·` and the elapsed time, dim: `◐ Building the index · 0.8s`                    |
| Running, with a total                  | The frame, the label, a bar of 10 cells, complete cells in `highlight` and incomplete cells dim, the counts, the dim `·`, and the elapsed time: `◓ Fetching records ▰▰▰▰▰▰▱▱▱▱ 6/10 · 2.4s` |
| Running, `completed` without a total   | The frame, the label, the count, the dim `·`, and the elapsed time: `◑ Reading rows 1204 · 3.0s`                                |
| Running, with a log                    | As running, then, on a row of its own under the line for each entry of `log`, two spaces and the entry's plain text, all dim: `  npm http fetch GET 200 https://registry.npmjs.org/react 81ms` |
| With `tasks`                           | As its state, then each entry of `tasks` by these rules, on rows of its own, in order: `  ✔ Built the image · 3.0s` under `◓ Deploying · 4.2s` |
| With a `depth`                         | Its row after two spaces for each level, and its log rows two spaces further in: `  ◓ Pushing the image ▰▰▰▱▱▱▱▱▱▱ 1/3 · 1.2s` at depth 1 |
| Running, with `estimate`               | As running, then, once each is known, a dim `·` and the rate, dim, and a dim `·` and the time left, dim: `◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · 3.3/s · about 24s left` |
| Ended                                  | The glyph `success` in `success`, the message, the dim `·`, and the elapsed time: `✔ Fetched 10 records · 4.1s`               |
| Failed                                 | Core's glyph `error` in `error`, the message, the dim `·`, and the elapsed time: `✘ Fetching records · 2.6s`, and `× Fetching records · 2.6s` where the terminal takes compat forms |
| Cancelled                              | The glyph `squareCenter`, the label, and `(cancelled)`, all dim: `■ Fetching records (cancelled)`                              |
| Skipped                                | The glyph `info`, the message, the `·`, and the elapsed time, all dim: `ℹ Fetched nothing: the cache is fresh · 0.3s`, and `i Fetched nothing: the cache is fresh · 0.3s` where the terminal takes compat forms |
| Warned                                 | The glyph `warning` in `warning`, the message, the dim `·`, and the elapsed time: `⚠ Fetched 118 of 120 records · 3.2s`, and `‼ Fetched 118 of 120 records · 3.2s` where the terminal takes compat forms |

- **The bar.** The complete cells number 10 × `completed` ÷ `total`, rounded down and held between 0 and 10, and a total of 0 fills the bar. The counts read `completed/total` when both are whole numbers, and otherwise the percent, 100 × `completed` ÷ `total` rounded down and followed by `%`, which a total of 0 reads as `100%`. An absent `completed` reads 0.
- **Elapsed time.** Under a minute it reads seconds with one decimal, `2.4s`; under an hour, minutes and two-digit seconds, `1m 05s`; and from an hour, hours and two-digit minutes, `1h 02m`. Each rounds down.
- **Rate and time left.** A line supplies `estimate`, `rate`, `remaining`, and `unit` on every frame, whether or not its settings set `estimate`, so an application's own view can draw a rate or a time left the default view does not. `rate` is `undefined` until there is enough progress, and `remaining` is `undefined` while `rate` is `undefined` or 0, without a total, and once `completed` reaches `total`. The four are optional, so data an application builds by hand draws without them: an absent `estimate` reads `false`. The default view draws the rate when `estimate` is `true`, the state is `running`, and `rate` is defined, and the time left when `remaining` is defined as well, in the formats of [Rate and time left](#rate-and-time-left). An end line's data carries the values of its frame, which the default view does not draw.
- **Log rows.** A line supplies `log` on every frame: on a running frame, the rows it draws at that frame, already fitted, the newest lines of its [log](#a-lines-log), at most its `logRows` and at most its share of the terminal's height, oldest first, each the author's marked text with no line break, after the `\r` rule and the bound, and an open iterable's unfinished line last; on an end frame, none, because every end removes the rows, so an override that draws `log` in every state draws no rows on an end line. `log` is optional, so data an application builds by hand draws without it, and an absent `log` reads as no rows. The default view draws each entry on a row of its own under the line, in every state, as [A line's log](#a-lines-log) states: two spaces and the entry's plain text, tabs expanded, other control characters dropped, and bidirectional controls escaped, dim, and clipped to one row. An application's own view draws the rows it chooses from `log`, and so draws within the height without a rule of its own, and one written before `log` draws its line without rows. The kept lines a failed, warned, or cancelled line writes do not pass through this view, so an override changes the running rows and not the kept lines.
- **Tasks.** A line supplies `depth` and `tasks` on every frame. `tasks` holds the [tasks](#task-groups) the line shows under it at that frame, in the order they opened, each with its own data, its `depth` and its `tasks` included: a running line's running and finished tasks, and an ended line's kept tasks while its tree runs, none after a collapse, less the finished ones whose rows give way to the terminal's height. An end line inside a running tree's frame is no end frame, so a failed group's data carries the tasks it kept. A root's last frame holds none, and so does each end line a root writes for a tree whose tasks stay, because the root writes each line's end line on its own. An end line's `elapsed`, `completed`, `rate`, and `remaining` are those it ended with, at every later frame. The default view draws a line's row after two spaces for each level of `depth`, its log rows two spaces further in, clipped so the whole row fits, and each entry of `tasks` after them, by the same rules, each row of a running frame fitted under A narrow row. Both are optional, so data an application builds by hand draws without them: an absent `depth` reads 0 and an absent `tasks` reads none. An application's own view draws the tree it chooses from them. One written before them draws the root alone in each running frame, but a tree whose tasks stay is written one line at a time through `out.draw`, under [Task groups](#task-groups), so such a view draws every line of that tree, flat, with the library's indented kept log lines between them.
- **A narrow row.** A running frame keeps each of its rows to one row of the view context's `columns`, or 80 columns when `columns` is `undefined`, measured with the view context's `width` and with the row's indent, so the terminal never wraps it and [The terminal's height](#a-lines-log) counts it exactly. The default view fits the row of every line whose `state` is `running` and of every line drawn under one, at any depth: a running root, a running task, and a finished task's end line under a running tree. An end line drawn with no running line above it, a root's end line, its last frame, and each end line a [kept tree](#task-groups) writes, keeps its whole text, and the terminal wraps a long one. A label that holds a line break, such as an error's text passed to `fail`, draws on a fitted row as its first line and the `ellipsis` glyph, as plain text, and an end line written to stay keeps every line of it. While a fitted row is wider than the columns, its parts give way in this order, each step only while the steps before it still leave the row too wide:
  1. The rate drops, with its `·`.
  2. The time left drops, with its `·`. So the time left, which the operator waits on, stays longest of the two.
  3. The label clips to its leading graphemes and the `ellipsis` glyph, down to the ellipsis alone, as a log row clips. A clipped label draws as its plain text, escaped as [`escapeControlCharacters`](../core/styles.md#strings-and-composition) writes it, without the author's styles.
  4. The bar drops, with the space before it.
  5. The elapsed time drops, with its `·`, and on a cancelled line `(cancelled)`, with the space before it.
  6. The counts drop, with the space before them.
  7. The row is its leading columns that fit, at grapheme boundaries: of the indent, the spinner frame or the end glyph, the space after it, and the ellipsis.

  Once the label is the ellipsis alone it stays so while the later parts drop, and a step whose part the row does not have changes nothing. So every positive width, down to 1 column, has exactly one rendering, and none wraps. With `Fetching records`, 40 of 120, 12.0 seconds, and a rate of 3.3 a second with about 24 seconds left:

  | Columns         | Running line                                                             |
  | --------------- | ------------------------------------------------------------------------ |
  | 69 and more     | `◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · 3.3/s · about 24s left` |
  | 61 to 68        | `◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s · about 24s left`         |
  | 44 to 60        | `◓ Fetching records ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s`                          |
  | 29 to 43        | The label clipped to the columns less 28, such as `◓ Fetchin… ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s` at 36, down to `◓ … ▰▰▰▱▱▱▱▱▱▱ 40/120 · 12.0s` at 29 |
  | 18 to 28        | `◓ … 40/120 · 12.0s`                                                    |
  | 10 to 17        | `◓ … 40/120`                                                            |
  | 3 to 9          | `◓ …`                                                                   |
  | 2               | `◓` and a space                                                         |
  | 1               | `◓`                                                                     |

  A task's row measures its indent with it, so at depth 2 each range starts 4 columns further on.
- **The end glyphs.** Each end line's glyph is the one its plain line's lane draws: `success` for the success lane, core's `error` for the error lane, `info` for the info lane, and `warning` for the warn lane, so a line shows the same glyph live and not live. The success, failure, and warned lines also style the glyph as their lanes do, while the skipped line draws its glyph dim with the rest of the line, where the info lane draws it in `info`. The skipped and warned lines draw no spinner frame, bar, or counts, as the success line draws none.
- **A cleared line.** A cleared line never reaches the view, so an override cannot leave text for it. An override written before the skipped and warned states receives them only from a line whose author calls `skip` or `warn`. One whose switch over `state` has no default branch needs the two new values handled.
- **Plain text.** The spinner frames and the bar cells are plain text, not glyphs, so a terminal that takes compat forms draws them as the style gives them. A running frame never wraps: its rows give way to a narrow row under A narrow row. An end line written to stay is neither wrapped nor clipped by the view: the terminal wraps a long one, and core counts the rows it takes.

## When author code fails

A question's `validate`, the linked input's validator a select or multiselect runs, a select's or multiselect's `source`, its lookups included, the `done` and `failed` message functions of `track`, the work `track` awaits, an iterable passed to `log()`, and an overridden prompts view are author code. Author code that throws or rejects takes the [ordinary failure path](../core/failures.md#the-ordinary-failure-path), and an author's catch is final. The operator's editor is not author code, and its failures are `EditorError`, under [When the editor fails](#when-the-editor-fails). Four outcomes are the library's own. A source whose latest call throws or rejects ends its question with its cancelled line and rejects the question with the same error, unchanged, and a stale call's rejection is discarded, under [Searching](#searching). Work that rejects under `track` fails its line and rejects `track` with the same rejection, unchanged. An iterable passed to `log()` that throws rejects `log()` with the same value, unchanged, and leaves its line running. A question or progress line still open when the run fails draws its cancelled or failure line, a progress line's kept log lines above it, before core renders the failure report, as [Leaving a question](#leaving-a-question) and the failing-run rule of [Progress](#progress) state.

## Package

- The root export holds `text`, `secret`, `confirm`, `select`, `multiselect`, `editor`, `InteractionUnavailableError`, `EditorError`, `progress`, `progressStyle`, and the settings and choice types, `MultiselectSettings`, `EditorSettings`, `Choice`, `ChoiceEntry`, `ChoiceObject`, `Separator`, `ChoiceSource`, `ChoiceValue`, `ChoiceAnswer`, `ProgressSettings`, `ProgressUpdate`, `TrackMessages`, `Progress`, `ProgressContext`, `PromptContext`, `Spinner`, and `ProgressStyleSettings` included. `@loomcli/prompts/views` exports `questionFrame`, `answeredLine`, `cancelledLine`, `questionLine`, and `progressLine` and their data types, `TypedFrame`, `EditorFrame`, `ListFrame`, `ChoiceRow`, `SeparatorRow`, `QuestionLine`, and `NumberedChoice` included. Its one plugin is `progressStyle()`, whose identity is `@loomcli/prompts`.
- `@loomcli/core` is a peer dependency. The package reads the action context, `DeclarationError`, `FatalError`, `missingInputError`, `questionValidationOptions`, `validateLinkedValue`, `escapeControlCharacters`, `extension`, `plugin`, `readExtension`, the Standard Schema types, `glyph`, and `view` from core, and adds no runtime dependency of its own. The editor question reads and writes its file through `node:fs`, which is outside the process handle, and reads the temporary folder from `host.tmpdir`. Its style schema is a hand-written Standard Schema value.

## Not shipped

- An autocomplete kind. A select or multiselect with `search` or a `source` is the question that narrows its choices as the operator types, and its answer is always a choice.
- A free-text answer from a search, a term that becomes an answer when no choice matches it. A text question takes free text.
- Fuzzy matching, ranking, and matching on a description for `search: true`. A `source` matches as its author chooses.
- A debounce, a timeout, or a retry for a `source`.
- Wrapping navigation, paging keys, and keys that select every choice or invert the selection, under [Moving through choices](#moving-through-choices).
- A validator for a whole multiselect answer, and a `validate` on select.
- An editor question for a secret. The answer would sit in a file, and in the editor's swap, backup, and undo files, which a question cannot promise to remove.
- An editor that opens when the question opens, or a setting that opens it before Enter. The operator sees the question before an editor takes the screen.
- Trimming an editor's answer, or stripping comment lines from it as git strips `#` lines. The answer is the saved text, and a `validate` that transforms returns what the action wants.
- An application setting that names the editor beside `VISUAL` and `EDITOR`, and an editor on a platform without `/bin/sh`.
- A number question and a date question. A text question composes them: `integer()`, `number()`, `date()`, or `dateTime()` from [`@loomcli/validators`](validators.md) as its `validate` checks the typed answer and returns the value.
- A path question. Completing a path is a `source` that lists the entries the term names, which an author writes, not a kind of its own.
- Multiline text. It overlaps an editor question, which edits several lines in the operator's own editor.
- A form that asks several questions on one screen. An action asks its questions in order, and a follow-up that depends on an earlier answer stays the application's.
- A sort question that reorders a list. It needs a mode in which the arrow keys carry a held choice, which no other kind has.
- A typed line's history, kill ring, and vi mode.
- A default, a prefill, or "Enter keeps the current value" for secret.
- Redrawing when the terminal is resized while a question asks. The next frame after a resize erases the whole region, because core recounts its last frame at the current width.
- A progress line on stdout.
- Running a task group's tasks for the author, in order or at once, a limit on a group's tasks or its depth, a roll-up of a group's counts, rate, or time from its tasks, a parent on a progress event, connector glyphs between a task and its parent, a row that counts a tree's finished rows that gave way, and a `keepTasks` a group's tasks inherit.
- A rate or a time left on a progress event, on a plain line, or on an end line, and a setting that changes the rate window or the second of progress the rate waits for.
- A setting that keeps a line's log rows on success, a log line or a count of dropped lines on a progress event, and a log row drawn in the color a child program wrote it in.
- Counting the rows other writers hold in a progress line's share of the terminal's height: an open question's region, a region an author opens by hand, and a streamed message's unfinished row. A row an application's own progress view draws wider than the terminal counts as one row, and lines alone, with no log rows, can still take more than the terminal's rows.
- Wrapping a running progress line's long label onto more rows. While the line runs, the label clips with the ellipsis, and its end line keeps the whole text.
- A setting for how long a log line may be. A line keeps its first 4096 code points.
- A setting that clears a progress line when it ends, as Rich's `transient` does, and an end that leaves the running frame as it stands, as ora's `stop` does. An author calls `clear()` for a line that should leave nothing.
