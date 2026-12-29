import { Application, Command, optionSet, plugin } from '@loomcli/core';
import type { AttachedCommand, CommandAttachHook, OptionSet, Plugin } from '@loomcli/core';
import { format } from '@loomcli/plugins/format';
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

// Where no name is known, any key is accepted, and the build reports one that matches nothing.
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

export {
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
