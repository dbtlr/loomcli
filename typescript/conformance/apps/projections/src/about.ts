import { Command, extension, plugin, readExtension, UnknownOptionError } from '@loomcli/core';
import type { FailureHook, Middleware, Plugin, PluginOptions } from '@loomcli/core';
import { box } from '@loomcli/plugins/box';
import { heading } from '@loomcli/plugins/heading';
import { list } from '@loomcli/plugins/list';
import { rule } from '@loomcli/plugins/rule';
import { z } from 'zod';

/*
 * A private plugin that uses the public plugin contract as any third-party plugin would: it adds
 * one Command, one control option whose middleware takes the invocation over, one Command
 * extension that middleware reads, and one failure hint.
 */

const packageName = '@loom/projections-about';

/** A sentence a Command declares for `--about` to print after its description. */
const aboutCommand = extension(`${packageName}/command`, {
  schema: z.object({ note: z.string() }),
  target: 'command',
});

const options = {
  about: {
    control: true,
    description: 'Describe the selected command and exit.',
    short: 'a',
    type: 'boolean',
  },
} satisfies PluginOptions;

type AboutOptions = typeof options;

/**
 * Prints the routed path, or the application's name for the root, then the description and the
 * declared note. It never calls `next()`, so the routed action never runs.
 */
const describe: Middleware<Plugin<AboutOptions>> = async ({ command, graph, out }) => {
  // No first segment means the root was routed, which answers to the application's own name.
  const [segment] = command.path;
  const routed = segment !== undefined;
  const description = routed ? command.description : graph.description;
  const note = readExtension(command, aboutCommand)?.note;
  const lines = [
    routed ? `${graph.name} ${command.path.join(' ')}` : graph.name,
    ...(description === undefined ? [] : [description]),
    ...(note === undefined ? [] : [note]),
  ];
  for (const line of lines) {
    await out.print(line);
  }
};

/** Points an unknown option at `--about` for the routed Command, from declared names only. */
const aboutHint: FailureHook = (failure, { application, invokedBy, path }) =>
  failure instanceof UnknownOptionError && invokedBy === 'argv'
    ? `Run "${[application, ...path, '--about'].join(' ')}" to describe this command.`
    : undefined;

/** A plugin Command that renders through four pack views. */
const ping = new Command('ping', { description: 'Answer with a short report.' }).action(
  async ({ out }) => {
    await out.render('Ping', heading());
    await out.render(['One reply'], list<string>());
    await out.render('', rule());
    await out.render('Pong.', box({ title: 'Result' }));
  },
);

function about(): Plugin<AboutOptions> {
  return plugin(packageName, {
    commands: [ping],
    extensions: [aboutCommand],
    middleware: { activate: ['about'], load: () => Promise.resolve({ default: describe }) },
    onFailure: aboutHint,
    options,
  });
}

export { about, aboutCommand };
