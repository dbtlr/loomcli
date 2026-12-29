import { Application, Command } from '@loomcli/core';
import type { ActionHandler, OptionsOf, PluginOptionValues, Provider } from '@loomcli/core';
import { configuration } from '@loomcli/plugins/config';
import { configInput } from '@loomcli/plugins/config/extension';
import { toml } from '@loomcli/plugins/config/toml';
import { actionContext } from '@loomcli/testing';
import { z } from 'zod';

// Every object key is optional outside an array item and a record's values.
const source = z.object({ dir: z.string().optional(), harness: z.string() });
const optional = z.object({
  minBytes: z.number().int().nonnegative().optional(),
  retries: z.number().default(3),
  sessions: z.object({ sources: z.array(source).optional() }).optional(),
});
const records = z.object({ owners: z.record(z.string(), z.object({ id: z.string() })).optional() });
const loose = z.record(z.string(), z.unknown());
const updates = z.object({ up: z.object({ channel: z.string() }).optional() });
const kinds = z.discriminatedUnion('kind', [z.object({ kind: z.literal('a') })]);

const { plugin: configPlugin, values: config } = configuration({
  directory: { name: 'project', short: 'p' },
  env: 'APP_CONFIG',
  file: '.app.{toml,json}',
  formats: [toml],
  notice: true,
  schema: optional,
  short: 'c',
});
const looseConfig = configuration({ schema: loose });
const recordConfig = configuration({ schema: records });
const anyConfig = configuration({ schema: z.unknown() });

// The provider's value is the schema's output, read as provided.config.
const sources = new Command('sources', { description: 'List.', uses: [config] }).action(
  ({ provided }) => {
    const retries: number = provided.config.retries;
    const minBytes: number | undefined = provided.config.minBytes;
    const harness: string | undefined = provided.config.sessions?.sources?.[0]?.harness;
    return [retries, minBytes, harness];
  },
);
const app = new Application('app', { plugins: [configPlugin] })
  .option('min-bytes', { extensions: [configInput({ path: 'minBytes' })], type: 'string' })
  .command(sources);

// A Command that opts in fails to compile where the Application does not install the plugin.
// @ts-expect-error TS2345: The Application installs no plugin that declares --config.
const uninstalled = new Application('app').command(sources);

// Globals written out under the declared names annotate a Command that opts in, as they do without a rename.
type ConfigGlobals = PluginOptionValues<OptionsOf<typeof looseConfig.plugin>>;
interface WrittenGlobals {
  readonly config: string | undefined;
  readonly 'no-config': boolean;
}
type Loose = Record<string, unknown>;
const opting = (name: string) =>
  new Command(name, { uses: [looseConfig.values] }).action(() => undefined);
const annotated: Command<unknown, unknown, ConfigGlobals> = opting('annotated');
const written: Command<unknown, unknown, WrittenGlobals> = opting('written');
const listed: readonly Command<unknown, unknown, ConfigGlobals>[] = [opting('listed')];
const held: Provider<'config', Loose, ConfigGlobals> = looseConfig.values;
const taking = (values: Provider<'config', Loose, WrittenGlobals>) =>
  new Command('taking', { uses: [values] }).action(({ options }) => options.config);
const taken = new Application('app', { plugins: [looseConfig.plugin] }).command(
  taking(looseConfig.values),
);
const owned = new Application('app')
  .globalOption('config', { type: 'string' })
  .globalOption('no-config', { type: 'boolean' })
  .command(opting('owned'));
const mistyped = new Application('app')
  .globalOption('config', { type: 'boolean' })
  .globalOption('no-config', { type: 'boolean' })
  // @ts-expect-error TS2345: The application's own --config has another type.
  .command(opting('mistyped'));

// A helper that returns the context of a Command that opts in has a type a declaration file can name.
const shown = new Command('shown', { uses: [looseConfig.values] }).option('all', {
  type: 'boolean',
});
const handler: ActionHandler<typeof shown> = ({ out, provided }) =>
  out.print(String(provided.config.title));
function contextFor(title: string) {
  return actionContext(handler, {
    args: {},
    options: { all: false, config: undefined, 'no-config': false },
    provided: { config: { title } },
  });
}

// A required key outside an array item or a record value is a compile error.
// @ts-expect-error TS2375: Make every key optional outside an array item or a record value.
const required = configuration({ schema: z.object({ name: z.string() }) });
// @ts-expect-error TS2375: A required key at a nested depth loses the whole table.
const nested = configuration({ schema: updates });
// @ts-expect-error TS2375: A top level that is not an object cannot accept an empty file.
const text = configuration({ schema: z.string() });
// @ts-expect-error TS2375: A loose object that requires a key fails like any other.
const looseRequired = configuration({ schema: z.looseObject({ name: z.string() }) });
// @ts-expect-error TS2375: A union at an object key is judged by each member.
const union = configuration({ schema: z.object({ mode: kinds.optional() }) });
// @ts-expect-error TS2741: Only the pack makes a reader, so an object written by hand lacks its brand.
const handReader = configuration({ formats: [{ format: 'TOML' }], schema: optional });

// A directory option named config would claim the spelling --config.
// @ts-expect-error TS2322: A directory option named config would claim --config.
const claimed = configuration({ directory: { name: 'config' }, schema: optional });

// A short spelling is one ASCII letter.
// @ts-expect-error TS2322: A short spelling is one ASCII letter.
const spelled = configuration({ schema: optional, short: 'cc' });

// The schema is required.
// @ts-expect-error TS2741: configuration() needs a schema.
const schemaless = configuration({ file: '.app.json' });

export {
  annotated,
  anyConfig,
  app,
  claimed,
  config,
  configPlugin,
  contextFor,
  handReader,
  held,
  listed,
  looseConfig,
  looseRequired,
  mistyped,
  nested,
  owned,
  recordConfig,
  required,
  schemaless,
  spelled,
  taken,
  text,
  uninstalled,
  union,
  written,
};
