import { Application, Command, extension, optionSet, plugin, provider } from '@loomcli/core';
import type {
  ActionHandler,
  AttachedCommand,
  CommandAttachHook,
  Middleware,
  MiddlewareContext,
  OptionEdit,
  OptionNode,
  OptionSet,
  OptionsOf,
  OwnOptionValues,
  Plugin,
  PluginOptions,
  Provider,
} from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
import { help } from '@loomcli/plugins/help';
import { oneOf } from '@loomcli/validators';

const stampOptions = optionSet({
  'log-group': {
    description: 'Group related runs.',
    type: 'string',
    validate: oneOf(['build', 'deploy']),
  },
  stamp: { description: 'Label this run.', type: 'string' },
}).requires('log-group', 'stamp');

// The action reads the option under its public name, with the type its declaration gave it.
const labels = stampOptions
  .withOptions({ stamp: { name: 'tag' } })
  .withOptions({ stamp: { name: 'label' } });
const listing = new Command('list').options(labels).action(({ options, out }) => {
  const label: string | undefined = options.label;
  const group: 'build' | 'deploy' | undefined = options['log-group'];
  return out.print(`${String(label)} ${String(group)}`);
});
new Command('list')
  .options(labels)
  // @ts-expect-error TS2339: The declared name is not a key of the renamed set's values.
  .action(({ options, out }) => out.print(options.stamp ?? ''));

// A group call names the set's options by their names at that call.
labels.exclusive('label', 'log-group');
// @ts-expect-error TS2345: The renamed set holds no option named stamp.
labels.exclusive('stamp', 'log-group');

// An edit names a declared option, whatever the option is called now.
// @ts-expect-error TS2561: The set declares no stmap.
stampOptions.withOptions({ stmap: { name: 'label' } });
// @ts-expect-error TS2353: The edit key is the declared name, never an intermediate one.
labels.withOptions({ label: { name: 'mark' } });

// A new name is one literal string, as an option's own name is.
declare const either: 'label' | 'tag';
declare const wide: string;
// @ts-expect-error TS2322: A union names one option, not both possible keys.
stampOptions.withOptions({ stamp: { name: either } });
// @ts-expect-error TS2322: A widened name cannot define a known option key.
stampOptions.withOptions({ stamp: { name: wide } });
const plain: OptionSet = stampOptions;
plain.withOptions({ stamp: { name: wide } });

// A rename meets the receiver's own names as any set does.
new Command('list')
  .option('label', { type: 'string' })
  // @ts-expect-error TS2345: The Command already declares label.
  .options(labels);

// A plugin with a local set and no hook takes the names of that set.
const stamp = () => plugin('@acme/stamp', { localOptions: stampOptions });
const installed = stamp().withOptions({ stamp: { name: 'label' } });
installed.withOptions({ 'log-group': { name: 'group' } });
// @ts-expect-error TS2561: The plugin attaches no stmap.
stamp().withOptions({ stmap: { name: 'label' } });

const tagging = () =>
  plugin('@acme/tag', {
    onCommandAttach: (command) => {
      if (!command.hasAction) {
        return command;
      }
      return command.path.length === 0
        ? command.option('tag', { type: 'string' })
        : command.attachOptions(stampOptions).exclusive('stamp', 'log-group');
    },
  });
tagging().withOptions({ stamp: { name: 'label' }, tag: { name: 'mark' } });
// A hook's names are offered, not checked: the build reports a key that matches nothing.
tagging().withOptions({ tga: { name: 'mark' } });

// A plugin with neither a hook nor Commands states every option it contributes.
// @ts-expect-error TS2322: The plugin contributes no option at all.
plugin('@acme/quiet', {}).withOptions({ tag: { name: 'mark' } });

// A stated type argument stops inference, and a hook that attaches options still fits.
interface TimeOptions extends Record<string, { type: 'boolean' }> {
  time: { type: 'boolean' };
}
const stated = plugin<TimeOptions>('@acme/stated', {
  localOptions: stampOptions,
  onCommandAttach: (command) => command.option('tag', { type: 'string' }),
  options: { time: { type: 'boolean' } },
});
stated.withOptions({ stamp: { name: 'label' }, tag: { name: 'mark' } });

// A hook can build its value up in one variable, whatever each step attached.
const names = ['team', 'owner'] as const;
const loop = plugin('@acme/loop', {
  onCommandAttach: (command) => {
    let next = command;
    for (const name of names) {
      next = next.option(name, { type: 'string' });
    }
    return next;
  },
});
const reduced = plugin('@acme/reduced', {
  onCommandAttach: (command) =>
    names.reduce((next, name) => next.option(name, { type: 'string' }), command),
});
const conditional = plugin('@acme/conditional', {
  onCommandAttach: (command) => {
    let next = command.option('trace', { type: 'boolean' });
    if (command.result !== null) {
      next = next.option('trace-rows', { type: 'boolean' });
    } else if (command.hasAction) {
      next = command.option('quiet', { type: 'boolean' });
    }
    return next;
  },
});

// A stated third argument publishes the names, and an annotation without one accepts any key.
format().withOptions({ fields: { name: 'select' }, format: { name: 'output' } });
// @ts-expect-error TS2353: The formatter attaches no output.
format().withOptions({ output: { name: 'format' } });
const annotated = (): Plugin<{}> => stamp();
annotated().withOptions({ anything: { name: 'label' } });

// A key a later step attached is accepted, though the variable's type holds the first step's names.
conditional.withOptions({ quiet: { name: 'silent' }, trace: { name: 'spans' } });
loop.withOptions({ owner: { name: 'by' } });
plugin('@acme/both', {
  localOptions: stampOptions,
  onCommandAttach: (command) => {
    let next = command;
    next = next.attachOptions(stampOptions).option('extra', { type: 'boolean' });
    return next;
  },
}).withOptions({ extra: { name: 'more' }, stamp: { name: 'label' } });

// An inferred list takes plugins that attach other options, and stays a list of plugins.
const list = [format()];
list.push(tagging(), stamp(), plugin('@acme/none', {}), annotated());
const tags = [tagging()];
tags.push(format(), loop, reduced, conditional);

// The existing hook type composes, annotates a hook, and installs as it did.
const first: CommandAttachHook = (command) => command.option('one', { type: 'string' });
const second: CommandAttachHook = (command) => command.option('two', { type: 'string' });
const both: CommandAttachHook = (command) => second(first(command));
const helper = (command: AttachedCommand): AttachedCommand => both(command).views({});
const composed = plugin('@acme/composed', { onCommandAttach: helper });
composed.withOptions({ one: { name: 'uno' } });

// A renamed set passes where a set is taken, and plugins of every shape share one list.
const applies = (set: OptionSet): OptionSet => set;
applies(labels);
const app = new Application('notes', {
  plugins: [installed, tagging(), composed, format()],
}).command(listing);

// Nothing a plugin attaches is a key of a literal path's values.
void app.invoke(['list'], { options: { label: 'ci' } });
// @ts-expect-error TS2353: The formatter's option is no declared key of this path.
void app.invoke(['list'], { options: { format: 'json' } });
const path: readonly string[] = ['list'];
void app.invoke(path, { options: { format: 'json' } });

// An action reads a renamed global option under its new name, with the option's own type.
const audited = plugin('@acme/audit', {
  options: {
    audit: { type: 'boolean' },
    level: { type: 'string', validate: oneOf(['info', 'debug']) },
  },
});
const traced = audited
  .withOptions({ audit: { name: 'verbose' } })
  .withOptions({ audit: { name: 'trace' } });
const kit = new Application('kit', {
  plugins: [traced, help().withOptions({ help: { name: 'usage' } })],
})
  // The application may take the name the rename released.
  .globalOption('audit', { type: 'string' })
  .command(new Command('pack').action(() => undefined))
  .action(({ options }) => {
    const trace: boolean = options.trace;
    const auditor: string | undefined = options.audit;
    const level: 'debug' | 'info' | undefined = options.level;
    const usage: boolean = options.usage;
    // @ts-expect-error TS2339: An intermediate name is on no action's options.
    void options.verbose;
    // @ts-expect-error TS2339: The declared name of a renamed option is not on the options.
    void options.help;
    return [trace, auditor, level, usage];
  });
void kit.invoke([], { options: { audit: 'Ada', trace: true } });
// @ts-expect-error TS2353: A literal path takes a plugin's global option by its public name.
void kit.invoke([], { options: { help: true } });

// The name a rename gives a global option meets the Application's own names.
// @ts-expect-error TS2345: The plugin's option is already named trace.
new Application('kit', { plugins: [traced] }).option('trace', { type: 'boolean' });

// A plugin that states every option rejects a key outside them.
// @ts-expect-error TS2353: Help contributes no hepl.
help().withOptions({ hepl: { name: 'usage' } });
// @ts-expect-error TS2322: Beside a known key, a typo is still rejected.
audited.withOptions({ audit: { name: 'trace' }, levle: { name: 'detail' } });

// A global option's new name is one literal string, as globalOption() takes one.
// @ts-expect-error TS2322: A widened name cannot define a known option key.
audited.withOptions({ audit: { name: wide } });
// @ts-expect-error TS2322: A union names one option, not both possible keys.
audited.withOptions({ audit: { name: either } });

// A list of Commands states no option, so any key is accepted beside the global ones.
const commanded = plugin('@acme/commanded', {
  commands: [new Command('report').option('config', { type: 'string' }).action(() => undefined)],
  options: { audit: { type: 'boolean' } },
});
commanded.withOptions({ audit: { name: 'trace' }, config: { name: 'layout' } });

// The plugin's own code keeps its types: middleware, a generic helper, and a source.
const factory = (): Plugin<OptionsOf<typeof audited>, {}, never> => audited;
const middleware: Middleware<typeof factory> = async ({ next, options, ownOption, ownOptions }) => {
  const own: boolean | undefined = ownOptions.audit;
  const every: 'debug' | 'info' | undefined = options?.level;
  const node: OptionNode | null = ownOption('audit');
  void [own, every, node];
  await next();
};
const wrapped =
  <Options extends PluginOptions>(
    read: (context: MiddlewareContext<Options>) => void,
  ): Middleware<Plugin<Options>> =>
  async (context) => {
    read(context);
    await context.next();
  };
const generic: Middleware<typeof factory> = wrapped(({ ownOptions }) => ownOptions);

// An inferred list takes a plugin and its renamed value where the options agree.
const globals: Plugin[] = [audited, traced, commanded, help()];
globals.push(traced.withOptions({ level: { name: 'detail' } }));

// A provider that states its plugin reads declared names, and a rename still meets it.
interface PoolOptions extends PluginOptions {
  url: { type: 'string' };
}
const poolOptions = { url: { type: 'string' } } as const;
const pool: Provider<'pool', string, OwnOptionValues<typeof poolOptions>> = provider('pool', {
  load: () => Promise.resolve({ default: ({ options }) => options.url ?? '' }),
  plugin: '@acme/pool',
});
const publicUrl: Provider<'publicUrl', string, { url: string | undefined }> = provider(
  'publicUrl',
  {
    load: () => Promise.resolve({ default: ({ options }) => options.url ?? '' }),
  },
);
// @ts-expect-error TS2345: A provider that reads a plugin's own options states the plugin.
const unstated: Provider<'pool', string, OwnOptionValues<typeof poolOptions>> = provider('pool', {
  load: () => Promise.resolve({ default: () => '' }),
});
const overstated: Provider<'plain', string> = provider('plain', {
  load: () => Promise.resolve({ default: () => '' }),
  // @ts-expect-error TS2322: A provider that reads no plugin's own options states none.
  plugin: '@acme/pool',
});
const database = plugin('@acme/pool', {
  commands: [new Command('migrate', { uses: [pool] }).action(() => undefined)],
  options: poolOptions,
});
const reading = new Command('get', { uses: [pool] }).action(({ provided }) => provided.pool);
const renamedPool = database.withOptions({ url: { name: 'database-url' } });
const connected = new Application('kit', { plugins: [renamedPool] }).command(reading);
const connectedRoot = new Application('kit', { plugins: [renamedPool], uses: [pool] }).action(
  ({ provided }) => provided.pool,
);
// @ts-expect-error TS2345: No installed plugin declares the options the provider reads.
new Application('kit').command(reading);
const readsPublic = new Command('get', { uses: [publicUrl] }).action(() => undefined);
new Application('kit', { plugins: [database] }).command(readsPublic);
// @ts-expect-error TS2345: The renamed option no longer answers a provider that reads public names.
new Application('kit', { plugins: [renamedPool] }).command(readsPublic);

// An action that opts in reads the provider's options by the names its annotation states.
const connect = new Command('connect', { uses: [pool] })
  .option('retries', { type: 'count' })
  .action(({ options }) => {
    const url: string | undefined = options.url;
    const retries: number = options.retries;
    // @ts-expect-error TS2339: The options hold the names the providers and the Command state alone.
    void options.token;
    return [url, retries];
  });
const connectLater: ActionHandler<typeof connect> = ({ options }) => {
  const url: string | undefined = options.url;
  return url;
};
// The Command may declare the name an application released, and its action then reads its own option.
const fetching = new Command('fetch', { uses: [pool] })
  .option('url', { multiple: true, type: 'string' })
  .action(({ options }) => {
    const urls: string[] = options.url;
    return urls;
  });
new Application('kit', { plugins: [renamedPool] }).command(fetching);
// A plugin's own Command reads them too.
const inspecting = plugin('@acme/pool', {
  commands: [
    new Command('inspect', { uses: [pool] }).action(({ options }) => {
      const url: string | undefined = options.url;
      return url;
    }),
  ],
  options: poolOptions,
});

// A `plugin()` call that states its options lists Commands, and takes any edit key.
const statedCommands = plugin<TimeOptions>('@acme/time', {
  commands: [new Command('report').action(() => undefined)],
  options: { time: { type: 'boolean' } },
});
statedCommands.withOptions({ anything: { name: 'label' }, time: { name: 'timing' } });
plugin<TimeOptions>(wide, { options: { time: { type: 'boolean' } } }).withOptions({
  anything: { name: 'label' },
});
// @ts-expect-error TS2322: A stated plugin still takes a Command that reads no other option.
plugin<TimeOptions>('@acme/time', { commands: [reading] });

// An inferred plugin checks its keys whether its identity is one literal or any string.
const identified = plugin(wide, { localOptions: stampOptions });
identified.withOptions({ stamp: { name: 'label' } });
// @ts-expect-error TS2561: The plugin attaches no stmap.
identified.withOptions({ stmap: { name: 'label' } });
// @ts-expect-error TS2322: The plugin contributes no option at all.
plugin(wide, {}).withOptions({ tag: { name: 'mark' } });
// @ts-expect-error TS2345: An identity is a string.
plugin(5, {});
// @ts-expect-error TS2345: An identity is a string where the options are stated too.
plugin<TimeOptions>(5, {});

// An annotation states the names an action reads, so it cannot hide a rename.
const auditOptions = { audit: { type: 'boolean' } } as const;
type AuditOptions = typeof auditOptions;
const auditing = (): Plugin<AuditOptions, {}, never> =>
  plugin('@acme/auditing', { options: auditOptions });
// @ts-expect-error TS2322: The annotation names the option audit, and the edit named it trace.
const hidden: Plugin<AuditOptions, {}, never> = auditing().withOptions({
  audit: { name: 'trace' },
});
const tracing = (): Plugin<AuditOptions, {}, never, { audit: 'trace' }> =>
  auditing().withOptions({ audit: { name: 'trace' } });
new Application('kit', { plugins: [tracing()] }).action(({ options }) => {
  const trace: boolean = options.trace;
  return trace;
});

// An edit of the letter or the alias lists keeps the key, after a rename too.
const lettered = labels.withOptions({ stamp: { aliases: ['tag'], short: 'l' } });
new Command('list').options(lettered).action(({ options, out }) => out.print(options.label ?? ''));
stampOptions.withOptions({ stamp: { short: false, visibleAliases: [] } });
new Command('list')
  .options(stampOptions.withOptions({ stamp: { short: 'x' } }))
  .action(({ options, out }) => out.print(options.stamp ?? ''));
// @ts-expect-error TS2322: A short spelling is one ASCII letter.
stampOptions.withOptions({ stamp: { short: 'xy' } });
// An edit typed to hold a name it may not state names no key.
declare const optional: { readonly name?: 'tag' };
// @ts-expect-error TS2375: The option may keep its name or take another.
stampOptions.withOptions({ stamp: optional });

// A plugin's global option keeps its earlier name through an edit of its letter.
const global = plugin('@acme/global', {
  options: { detail: { short: 'd', type: 'boolean' } },
})
  .withOptions({ detail: { name: 'verbose' } })
  .withOptions({ detail: { short: 'v' } });
new Application('notes', { plugins: [global] }).action(({ options, out }) => {
  const verbose: boolean = options.verbose;
  return out.print(String(verbose));
});

// An edit held in a variable keeps its literal name under `as const satisfies`.
const toTag = { name: 'tag', short: 'x' } as const satisfies OptionEdit;
new Command('list')
  .options(stampOptions.withOptions({ stamp: toTag }))
  .action(({ options, out }) => out.print(options.tag ?? ''));
declare const anyEdit: OptionEdit;
// @ts-expect-error TS2375: An edit typed `OptionEdit` may state any name, or none.
stampOptions.withOptions({ stamp: anyEdit });

// Exposure changes neither the action type nor the public key of a direct call.
const fromHost = labels.withOptions({ 'log-group': { cli: false } });
const hostApp = new Application('kit')
  .options(fromHost)
  .globalOption('quietly', { cli: false, type: 'boolean' })
  .action(({ options, out }) => out.print(options.label ?? String(options.quietly)));
void hostApp.invoke([], { options: { label: 'reviewed', 'log-group': 'deploy', quietly: true } });
// @ts-expect-error TS2322: An edit states CLI exposure as a Boolean.
labels.withOptions({ stamp: { cli: 'never' } });

// A removal drops the key from an action's options and from a direct call's.
const unlabeled = stampOptions.withOptions({ 'log-group': false });
const removedApp = new Application('kit').options(unlabeled).action(({ options, out }) => {
  // @ts-expect-error TS7053: The removed option is not on the action's options.
  void options['log-group'];
  return out.print(options.stamp ?? '');
});
void removedApp.invoke([], { options: { stamp: 'ci' } });
// @ts-expect-error TS2353: The removed option is no key of a direct call.
void removedApp.invoke([], { options: { 'log-group': 'build' } });
// @ts-expect-error TS2345: A group call names no removed option.
unlabeled.exclusive('log-group', 'stamp');

// Removing an option again is harmless, after a rename too, and every other edit of it is refused.
const twice = labels.withOptions({ stamp: false }).withOptions({ stamp: false });
new Command('list')
  .options(twice)
  .option('label', { type: 'boolean' })
  .action(({ options }) => {
    const label: boolean = options.label;
    const group: 'build' | 'deploy' | undefined = options['log-group'];
    return [label, group];
  });
// @ts-expect-error TS2322: A removed option takes no new name.
twice.withOptions({ stamp: { name: 'label' } });
// @ts-expect-error TS2322: A removed option takes no edit that states nothing.
twice.withOptions({ stamp: {} });
plain.withOptions({ stamp: false }).withOptions({ stamp: false });
declare const maybeRemoved: { readonly short: 'x' } | false;
// @ts-expect-error TS2322: An edit removes its option or changes it, and its type says which.
stampOptions.withOptions({ stamp: maybeRemoved });

// A plugin's removed global option leaves the action's options, and its name is free.
const silenced = traced.withOptions({ audit: false }).withOptions({ audit: false });
const silent = new Application('kit', { plugins: [silenced, help().withOptions({ help: false })] })
  .globalOption('trace', { type: 'string' })
  .globalOption('audit', { type: 'count' })
  .action(({ options }) => {
    const trace: string | undefined = options.trace;
    const audits: number = options.audit;
    // @ts-expect-error TS2339: The removed help option is not on the action's options.
    void options.help;
    return [trace, audits, options.level];
  });
void silent.invoke([], { options: { audit: 2, trace: 'on' } });
new Application('kit', { plugins: [silenced] }).action(({ options }) => {
  // @ts-expect-error TS2339: Neither its declared name nor an earlier one is on the options.
  void options.trace;
  return options.level;
});
// @ts-expect-error TS2322: A removed global option takes no other edit.
silenced.withOptions({ audit: { short: 'a' } });
// The middleware of the plugin keeps the option's type, whatever the application removed.
const silencedMiddleware: Middleware<typeof silenced> = async ({ next, options }) => {
  const own: boolean | undefined = options?.audit;
  void own;
  await next();
};
// An attached option and a Command's option have no type to leave, so build judges them.
format().withOptions({ fields: false }).withOptions({ fields: false });
commanded.withOptions({ config: false }).withOptions({ config: false });
// @ts-expect-error TS2353: The formatter attaches no output to remove.
format().withOptions({ output: false });
const removedNames = (): Plugin<AuditOptions, {}, never, { audit: false }> =>
  auditing().withOptions({ audit: false });
new Application('kit', { plugins: [removedNames()] }).globalOption('audit', { type: 'string' });

// A provider that states its plugin is met by a removal, and one that reads public names is not.
const removedPool = database.withOptions({ url: false });
new Application('kit', { plugins: [removedPool] }).command(reading);
// @ts-expect-error TS2345: The removed option no longer answers a provider that reads public names.
new Application('kit', { plugins: [removedPool] }).command(readsPublic);

// Extension values of an option fit an edit, and a Command's do not.
const ranked = extension('@acme/rank', { schema: oneOf(['low', 'high']), target: 'option' });
const owned = extension('@acme/owner', { schema: oneOf(['ops']), target: 'command' });
stampOptions.withOptions({ stamp: { extensions: [ranked('high')], name: 'tag' } });
audited.withOptions({ audit: { extensions: [ranked('low')] } });
// @ts-expect-error TS2322: A Command's extension value is no option's.
stampOptions.withOptions({ stamp: { extensions: [owned('ops')] } });

export type { PoolOptions };
export {
  connectLater,
  hidden,
  inspecting,
  silencedMiddleware,
  connected,
  connectedRoot,
  generic,
  globals,
  kit,
  middleware,
  overstated,
  unstated,
  conditional,
  listing,
  loop,
  reduced,
  stated,
  tags,
  stampOptions,
  list,
  stamp,
  installed,
  tagging,
  composed,
  app,
};
