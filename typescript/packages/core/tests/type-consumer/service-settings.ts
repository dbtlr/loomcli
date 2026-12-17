import { override } from '@loomcli/core';
import { service } from '@loomcli/plugins/service';
import type { InstalledContext, ServiceInstallExtras } from '@loomcli/plugins/service';
import { serviceInstall } from '@loomcli/plugins/service/views';
import type { ServiceInstallResult } from '@loomcli/plugins/service/views';

// The callback reads Loom's result and returns the author's own members.
const extended = service({
  installed: ({ result }: InstalledContext) => ({
    listen: '127.0.0.1:8080',
    started: result.activation === 'started',
  }),
  label: 'com.acme.notes',
  run: ['serve'],
});
const awaited = service({
  installed: async () => await Promise.resolve({ port: 8080 }),
  label: 'com.acme.notes',
  run: ['serve'],
});

// Every member name Loom's result declares is reserved, present or omitted.
// @ts-expect-error TS2322: label is a member Loom's result declares.
const label: ServiceInstallExtras = { label: 'com.acme.other' };
// @ts-expect-error TS2322: pid is reserved even when Loom omits it.
const pid: ServiceInstallExtras = { pid: 1 };
const collides = service({
  // @ts-expect-error TS2322: activation is a member Loom's result declares.
  installed: () => ({ activation: 'now' }),
  label: 'com.acme.notes',
  run: ['serve'],
});

// An override reads Loom's members typed and the author's as unknown.
const branded = override(serviceInstall, {
  render: ({ activation, label: name, listen }: ServiceInstallResult) =>
    `${name} ${activation} ${String(listen)}\n`,
});
const wrongData = override(serviceInstall, {
  // @ts-expect-error TS2322: the install view's data is the install result, not a string.
  render: (text: string) => text,
});

export { awaited, branded, collides, extended, label, pid, wrongData };
