import { Application, Command, processHandle } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';
import type { ServiceStatusExtras, StatusContext } from '@loomcli/plugins/service';

// The packed service plugin compiles against its declaration, the status callback and its context
// Included. A run on a platform with neither manager refuses before it reads or runs anything.
const status = ({ result }: StatusContext): ServiceStatusExtras => ({ word: result.state });

const app = new Application('packed-service', {
  description: 'Serve from the packed plugin.',
  plugins: [service({ label: 'com.acme.packed', run: ['serve'], status })],
}).command(
  new Command('serve', { description: 'Serve.' }).action(({ out }) => out.print('serving')),
);

process.exitCode = await app.run({
  process: processHandle({ argv: ['service', 'status'], platform: 'win32' }),
});
