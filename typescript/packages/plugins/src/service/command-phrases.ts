/*
 * The sentences that tell the operator to run a `service` Command. A system service's Command needs
 * `sudo`, `--system`, and for an install the account, so each has a sentence of its own that
 * repeats the whole Command, and a user service keeps the one it always had.
 */
import type { Phrase } from '@loomcli/core';

import type { Service } from './backend.js';
import type { Child, RestartDetails, ServiceChild } from './messages.js';
import { servicePhrase } from './phrases.js';
import { throughHost } from './wording.js';

/** Whose Command a sentence names: the application's, for the user's service or the system's. */
type Subject = Pick<Service, 'name' | 'scope' | 'spelled'>;

/** What stands for the account in an install Command when the run knows none. */
const unknownAccount = '<account>';

/** A `service` Command as an operator types it once they have the permission it needs. */
function commandWords({ name, scope, spelled }: Subject, child: ServiceChild): string | undefined {
  const words = [name, 'service', child];
  if (scope.kind === 'user') {
    return words.join(' ');
  }
  if (spelled.system === undefined || (child === 'install' && spelled.account === undefined)) {
    return undefined;
  }
  const account = child === 'install' ? [spelled.account, scope.account ?? unknownAccount] : [];
  return [...words, spelled.system, ...account].join(' ');
}

/** A `service` Command in the form that works: with `sudo` for a system service, except `status`. */
function commandOf(subject: Subject, child: ServiceChild): string {
  const command = commandWords(subject, child);
  if (command === undefined) {
    return throughHost(child);
  }
  return subject.scope.kind === 'user' || child === 'status' ? command : `sudo ${command}`;
}

function serviceFromBuild(subject: Subject, build: string): Phrase {
  if (subject.scope.kind === 'user') {
    return servicePhrase('serviceFromBuild', subject.name, build);
  }
  const command = commandWords(subject, 'install');
  return command === undefined
    ? servicePhrase('systemBuildNeedsHost', subject.name, build)
    : servicePhrase('systemServiceFromBuild', subject.name, build, command);
}

function unitChanged(subject: Subject, path: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('unitChanged', subject.name, path)
    : servicePhrase('systemUnitChanged', subject.name, path, commandOf(subject, 'install'));
}

function unitHoldsControl(subject: Subject): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('unitHoldsControl', subject.name)
    : servicePhrase('systemUnitHoldsControl', subject.name, commandOf(subject, 'install'));
}

function variableNotUtf8(subject: Subject, variable: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('variableNotUtf8', subject.name, variable)
    : servicePhrase('systemVariableNotUtf8', subject.name, variable, commandOf(subject, 'install'));
}

function unitNotRegular(subject: Subject, path: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('unitNotRegular', subject.name, path)
    : servicePhrase('systemUnitNotRegular', path, commandOf(subject, 'install'));
}

function unitOwnedByAnother(subject: Subject, path: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('unitOwnedByAnother', subject.name, path)
    : servicePhrase('systemUnitOwnedByAnother', path, commandOf(subject, 'install'));
}

function unitUnrecorded(subject: Subject, path: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('unitUnrecorded', subject.name, path)
    : servicePhrase('systemUnitUnrecorded', subject.name, path, commandOf(subject, 'install'));
}

function outputFolderBlocked(subject: Subject, path: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('outputFolderBlocked', subject.name, path)
    : servicePhrase('systemOutputFolderBlocked', path, commandOf(subject, 'install'));
}

function outputFolderUnwritable(subject: Subject, path: string, readOnly: boolean): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('outputFolderUnwritable', subject.name, path, readOnly)
    : servicePhrase('systemOutputFolderUnwritable', path, readOnly, commandOf(subject, 'install'));
}

function recordUnreadable(subject: Subject, record: string, child: Child): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('recordUnreadable', subject.name, record, child)
    : servicePhrase('systemRecordUnreadable', subject.name, record, commandOf(subject, child));
}

function serviceNotInstalled(subject: Subject, label: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('serviceNotInstalled', subject.name, label)
    : servicePhrase('systemServiceNotInstalled', label, commandOf(subject, 'install'));
}

function checkServiceStopped(subject: Subject, label: string, state: string): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('checkServiceStopped', subject.name, label, state)
    : servicePhrase('systemCheckServiceStopped', label, state, commandOf(subject, 'start'));
}

function startKeepsRestarting(subject: Subject, details: Omit<RestartDetails, 'name'>): Phrase {
  return subject.scope.kind === 'user'
    ? servicePhrase('startKeepsRestarting', { ...details, name: subject.name })
    : servicePhrase('systemStartKeepsRestarting', {
        ...details,
        command: commandOf(subject, 'stop'),
      });
}

export type { Subject };
export {
  checkServiceStopped,
  commandOf,
  outputFolderBlocked,
  outputFolderUnwritable,
  recordUnreadable,
  serviceFromBuild,
  serviceNotInstalled,
  startKeepsRestarting,
  unitChanged,
  unitHoldsControl,
  unitNotRegular,
  unitOwnedByAnother,
  unitUnrecorded,
  variableNotUtf8,
};
