/*
 * The install result: Loom's members, the names they reserve, and the install text view.
 */
import { localizedText, nowrap, phrasedData } from '@loomcli/core';
import type { ViewContext } from '@loomcli/core';

import { shown } from '../wording.js';
import type { Installed } from './children.js';
import { memberRows, rowsText } from './members.js';
import type { ReservedMembers, Row } from './members.js';
import { servicePhrase } from './phrases.js';
import { accountRows, logRows, outputRows } from './status.js';
import type { Destinations } from './status.js';
import type { ServiceInstall, ServiceInstallResult } from './types.js';

/** Every member name `ServiceInstall` declares. */
const installMembers: ReservedMembers<ServiceInstall> = {
  account: true,
  label: true,
  logs: true,
  manager: true,
  notes: true,
  output: true,
  pid: true,
  running: true,
  session: true,
  start: true,
  statusCommand: true,
  unit: true,
  written: true,
};

/** Loom's install result, its members in the order the type lists them. */
function installOf(
  installed: Installed,
  { logs, output }: Destinations,
  command: string,
): ServiceInstall {
  const { plan, reading, session, start, written } = installed;
  const { account, prepared } = plan;
  const { label, unit } = prepared.service;
  return phrasedData({
    label,
    unit,
    ...(account === undefined ? {} : { account: account.name }),
    manager: prepared.backend.name,
    written,
    start,
    running: reading?.running ?? false,
    ...(reading?.pid === undefined ? {} : { pid: reading.pid }),
    ...(session.session === undefined ? {} : { session: session.session }),
    notes: [...session.notes, ...plan.notes],
    ...(output === undefined ? {} : { output }),
    ...(logs === undefined ? {} : { logs }),
    statusCommand: command,
  });
}

/**
 * The install text view: the headline, then `unit`, `account`, `output`, each `log`, each `note`, each scalar
 * member the author added, and `next`. Loom's words and paths are escaped and paths kept whole.
 */
function installText(result: Readonly<ServiceInstallResult>, context: ViewContext): string {
  const { localize, style } = context;
  const atLogin = result.start === 'at-login';
  const headline = atLogin
    ? servicePhrase('installedAtLogin', result.label)
    : servicePhrase('installedStarted', result.label, result.pid);
  const unitRow = localize(servicePhrase('installedUnitRow', result.unit, result.written));
  const rows: Row[] = [
    [localize(servicePhrase('unitLabel')), nowrap(style.escape(unitRow))],
    ...accountRows(result.account, localize),
    ...outputRows(result.output, style, localize),
    ...logRows(result.logs, style, localize),
    ...localizedText(result, 'notes', context).map((note): Row => [
      localize(servicePhrase('noteLabel')),
      shown(note),
    ]),
    ...memberRows<ServiceInstall>(result, installMembers),
    [
      localize(servicePhrase('nextLabel')),
      style.escape(localize(servicePhrase('installedNext', result.statusCommand, atLogin))),
    ],
  ];
  return rowsText(style.escape(localize(headline)), rows);
}

export { installMembers, installOf, installText };
