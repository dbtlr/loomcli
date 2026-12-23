import { Application } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';
import { completion } from '@loomcli/plugins/completion';
import { manpage } from '@loomcli/plugins/manpage';
import { mcp } from '@loomcli/plugins/mcp';
import { version } from '@loomcli/plugins/version';

await new Application('notes', {
  plugins: [version(), completion(), mcp(), manpage(), agentHooks({ hooks: [] })],
  version: '1.0.0',
}).run();
