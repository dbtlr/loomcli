import { Application, plugin } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { completion } from '@loomcli/plugins/completion';
import { manpage } from '@loomcli/plugins/manpage';
import { skills } from '@loomcli/plugins/skills';

interface Watching {
  /** Called at each change a command records, before the command goes on. */
  readonly onChange?: () => void;
  /** Called as a skill loads. */
  readonly onLoad?: () => void;
}

/** An application with every plugin whose commands take turns. */
function turnsApplication({ onChange, onLoad }: Watching = {}) {
  const skill = (name: string) => ({
    files: () => {
      onLoad?.();
      return [{ content: `# ${name}\n`, path: 'SKILL.md' }];
    },
    name,
    optional: true,
  });
  return new Application('notes', {
    plugins: [
      agentHooks({ hooks: [{ event: 'SessionStart', run: ['guide'] }] }),
      completion(),
      manpage(),
      skills({ skills: [skill('alpha'), skill('beta'), skill('gamma')] }),
      plugin('watching', {
        onLog: ({ message }) => {
          if (message === 'File written.') {
            onChange?.();
          }
        },
      }),
    ],
  });
}

export { turnsApplication };
