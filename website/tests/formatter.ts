import type { Application } from '@loomcli/core';
import { mockProcess } from '@loomcli/testing';

type Destination = 'redirected' | 'terminal';

/** Runs an example on released Loom packages, and returns everything a caller receives. */
export async function runItems(
  application: Pick<Application, 'run'>,
  argv: string[] = [],
  destination: Destination = 'redirected',
) {
  const process = mockProcess({
    argv,
    ...(destination === 'terminal' ? { terminal: { columns: 80, rows: 24 } } : {}),
  });
  const status = await application.run({ process });
  return { status, stderr: process.stderr.text, stdout: process.stdout.text };
}
