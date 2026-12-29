import { Command, locate, plugin } from '@loomcli/core';
import type { ActionContext, Plugin } from '@loomcli/core';
import { oneOf } from '@loomcli/validators';

import { packageName } from '../constants.js';
import { exactText } from '../exact-text.js';
import type { CompletionSettings } from './completer.js';
import { completionArgument, completionInput } from './extension.js';
import { judgeCompleters } from './judge.js';
import type { ChildRun } from './run.js';
import { shells } from './shell-names.js';

/** What makes a shell's script for the application it is installed in. */
type ShellScript = (application: string) => string;

/**
 * One child that prints the script its shell sources, for the application it is installed in. The
 * script's module loads when the child runs.
 */
function shellCommand(name: string, shell: string, script: () => Promise<ShellScript>) {
  return new Command(name, { description: `Print the ${shell} completion script.` }).action(
    async ({ graph, out }) => {
      const write = await script();
      return out.render(write(graph.name), exactText);
    },
  );
}

// The words arrive after a bare `--`, so the parser never reads one of them as an option.
function answerCommand(settings: CompletionSettings) {
  return new Command('__complete', {
    description: 'Answer a completion script.',
    hidden: true,
  })
    .passthrough()
    .action(async ({ graph, host, log, out, passthrough, signal }) => {
      const { answerWith, completerNameAt } = await import('./answer.js');
      const position = locate(graph, passthrough);
      const name = completerNameAt(position);
      // The completer's module loads only when an input names one.
      const named =
        name === undefined
          ? undefined
          : await import('./named.js').then((module) =>
              module.namedAnswer(settings, { at: position, name }, { host, log, signal }),
            );
      return out.render(answerWith(graph, position, { named }), exactText);
    });
}

/** The five shell names `install` and `uninstall` accept. */
const shellInput = oneOf(shells);

/** What every installing child reads from its action context. */
type ChildContext = Pick<ActionContext<unknown>, 'graph' | 'host' | 'log' | 'out' | 'signal'>;

/** The run an installing child acts on, read from its action context. */
function childRun({ graph, host, log, out, signal }: ChildContext): ChildRun {
  return {
    host,
    info: (message) => out.info(message),
    log,
    name: graph.name,
    print: (message) => out.print(message),
    signal,
    success: (message) => out.success(message),
    warn: (message) => out.warn(message),
  };
}

/** `install`: the script and startup line of the shell its argument names, or the login shell. */
const installCommand = new Command('install', {
  description: 'Install completion for your shell.',
})
  .argument('shell', {
    description: 'The shell: bash, zsh, fish, pwsh, or nu. Your login shell when left out.',
    validate: shellInput,
  })
  .action(async (context) => {
    const { installShell } = await import('./install.js');
    return installShell(childRun(context), context.args.shell);
  });

/** `update`: every recorded shell's script and line brought up to this version. */
const updateCommand = new Command('update', {
  description: 'Bring installed completion up to date with this version.',
}).action(async (context) => {
  const { updateShells } = await import('./update.js');
  return updateShells(childRun(context));
});

/** `uninstall`: the script and line of the shell its argument names, or of every installed shell. */
const uninstallCommand = new Command('uninstall', {
  description: 'Remove completion from your shell.',
})
  .argument('shell', {
    description: 'The shell: bash, zsh, fish, pwsh, or nu. Every installed shell when left out.',
    validate: shellInput,
  })
  .action(async (context) => {
    const { uninstallShells } = await import('./uninstall.js');
    return uninstallShells(childRun(context), context.args.shell);
  });

// This package compiles outside any Application's registration, so the Command requires no globals.
function completionCommand(settings: CompletionSettings) {
  return new Command('completion', {
    description: 'Print or install a shell completion script.',
  })
    .command(
      shellCommand('bash', 'Bash', () => import('./bash.js').then(({ bashScript }) => bashScript)),
    )
    .command(
      shellCommand('zsh', 'Zsh', () => import('./zsh.js').then(({ zshScript }) => zshScript)),
    )
    .command(
      shellCommand('fish', 'Fish', () => import('./fish.js').then(({ fishScript }) => fishScript)),
    )
    .command(
      shellCommand('nu', 'Nushell', () => import('./nu.js').then(({ nuScript }) => nuScript)),
    )
    .command(
      shellCommand('powershell', 'PowerShell', () =>
        import('./powershell.js').then(({ powershellScript }) => powershellScript),
      ),
    )
    .command(installCommand)
    .command(updateCommand)
    .command(uninstallCommand)
    .command(answerCommand(settings));
}

/**
 * A plugin that prints Bash, Zsh, Fish, Nushell, and PowerShell completion scripts, installs them into the
 * operator's shell on Linux and macOS, and answers them. Its contribution is the `completion`
 * Command, the two extensions that hint an input's values, and an `onGraphBuilt` hook that judges
 * each completer name an input gives; it declares no option or middleware. Each child loads its
 * work when it runs.
 *
 * @example
 * ```ts
 * import { Application } from '@loomcli/core';
 * import { completion } from '@loomcli/plugins/completion';
 *
 * export const app = new Application('notes', { plugins: [completion()] });
 * ```
 *
 * @see https://github.com/dbtlr/loomcli/blob/main/docs/plugins/completion.md
 *
 * @public
 */
export function completion(settings: CompletionSettings = {}): Plugin<{}, {}, never> {
  return plugin(`${packageName}/completion`, {
    commands: [completionCommand(settings)],
    extensions: [completionInput, completionArgument],
    onGraphBuilt: judgeCompleters(settings),
  });
}

export type {
  Completer,
  CompleterContext,
  CompletionSettings,
  CompletionValue,
  CompletionValues,
} from './completer.js';
export type { RefreshContext } from '../refresh.js';
export { refreshCompletion } from './refresh.js';

// The plugin pack's member of MessagePackages, which this entry's declarations load.
export type {} from '../registry.js';
