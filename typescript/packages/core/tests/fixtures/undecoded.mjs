import { Application, Command, processHandle } from '@loomcli/core';

/**
 * Prints what a run's host holds of the text the runtime could not decode, from an action another
 * action invoked, so the call reads its run's fact. `supplied` gives the handle an environment and a
 * program of its own, which the process's bytes say nothing about.
 */
const [mode] = process.argv.slice(2);
const own = { env: { ...process.env }, program: [process.execPath] };

await new Application('facts')
  .command(
    new Command('inner').action(async ({ host, out }) => {
      await out.print(JSON.stringify(host.undecoded ?? null));
    }),
  )
  .command(
    new Command('outer').action(async ({ invoke, out }) => {
      const { output } = await invoke(['inner'], {});
      await out.print(output.trim());
    }),
  )
  .run({
    process: processHandle({ argv: ['outer'], ...(mode === 'supplied' ? own : {}) }),
  });
