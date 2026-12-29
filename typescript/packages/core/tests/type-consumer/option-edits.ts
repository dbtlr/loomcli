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
const list = new Command('list').options(labels).action(({ options, out }) => {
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

// A rename meets the receiver's own names as any set does.
new Command('list')
  .option('label', { type: 'string' })
  // @ts-expect-error TS2345: The Command already declares label.
  .options(labels);

// A plugin offers the names of its local set, and those its hook's returned value carries.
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
// @ts-expect-error TS2353: No branch of the hook attaches tga.
tagging().withOptions({ tga: { name: 'mark' } });

// A plugin that attaches nothing has nothing to edit.
// @ts-expect-error TS2322: The plugin attaches no option.
plugin('@acme/quiet', {}).withOptions({ tag: { name: 'mark' } });

// A stated third argument publishes the names, and an annotation without one accepts any key.
format().withOptions({ fields: { name: 'select' }, format: { name: 'output' } });
// @ts-expect-error TS2353: The formatter attaches no output.
format().withOptions({ output: { name: 'format' } });
const annotated = (): Plugin<{}> => stamp();
annotated().withOptions({ anything: { name: 'label' } });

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
}).command(list);

// Nothing a plugin attaches is a key of a literal path's values.
void app.invoke(['list'], { options: { label: 'ci' } });
// @ts-expect-error TS2353: The formatter's option is no declared key of this path.
void app.invoke(['list'], { options: { format: 'json' } });
const path: readonly string[] = ['list'];
void app.invoke(path, { options: { format: 'json' } });

export { stampOptions, list, stamp, installed, tagging, composed, app };
