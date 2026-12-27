/*
 * How a run knows that it is the application's system service: one variable the service's unit sets,
 * which `install`, the service itself, and `status` all read.
 */
import { isAbsolute } from 'node:path';

import type { Host } from '@loomcli/core';
import { number, object, safeParse, string } from 'valibot';

/** The account a system service runs as, as its unit's variable holds it. */
interface SystemService {
  readonly account: string;
  readonly uid: number;
  readonly home: string;
}

const systemService = object({ account: string(), home: string(), uid: number() });

/** The prefix of an application's variables: its name uppercased, `_` for the rest. */
function variablePrefix(application: string): string {
  return application.toUpperCase().replaceAll(/[^A-Z0-9]/gu, '_');
}

/** The variable that tells a run it is the application's system service. */
function systemServiceVariable(application: string): string {
  return `${variablePrefix(application)}_SYSTEM_SERVICE`;
}

/** The value a unit gives that variable. */
function systemServiceValue({ account, home, uid }: SystemService): string {
  return JSON.stringify({ account, home, uid });
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The system service `env` says the run is, or none when the variable does not hold its three facts. */
function systemServiceOf(application: string, env: Host['env']): SystemService | undefined {
  const value = env[systemServiceVariable(application)];
  if (value === undefined) {
    return undefined;
  }
  const { output, success } = safeParse(systemService, parsedJson(value));
  return success && output.account !== '' && isAbsolute(output.home) ? output : undefined;
}

export type { SystemService };
export { systemServiceOf, systemServiceValue, systemServiceVariable, variablePrefix };
