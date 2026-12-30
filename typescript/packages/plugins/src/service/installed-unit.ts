/*
 * What the unit file on disk says of a system service: the account it runs as, the file its output
 * goes to, and the variables it sets. Every account can read that file, and it holds whatever the settings say now.
 */
import { existsSync, readFileSync } from 'node:fs';

import { FatalError } from '@loomcli/core';

import { commandOf } from './command-phrases.js';
import { servicePhrase } from './phrases.js';
import type { Prepared } from './prepare.js';
import type { UnitNames } from './unit.js';

/** What a system service's unit names, or undefined for a user's, a missing, or an unreadable unit. */
function installedNames({ backend, place, service }: Prepared): UnitNames | undefined {
  if (place.kind === 'user') {
    return undefined;
  }
  try {
    return backend.namedIn(readFileSync(service.unit, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Fails a start whose output file is gone, because the manager would create one others can read. */
function requireOutput(prepared: Prepared): void {
  const { account, output } = installedNames(prepared) ?? {};
  if (output !== undefined && !existsSync(output)) {
    const { name, spelled } = prepared.run;
    const subject = { name, scope: { account, kind: 'system' as const }, spelled };
    throw new FatalError(servicePhrase('outputMissing', output, commandOf(subject, 'install')));
  }
}

export { installedNames, requireOutput };
