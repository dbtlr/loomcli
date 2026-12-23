- Remove the `probe` setting of `service()`, the `details` member of the `service status` result, and the types `ProbeContext`, `ServiceDetail`, and `ServiceState`. The new `status` setting replaces them, as `installed` does for `service install`. It receives `{ result, host, invoke, log, signal }` once status has built its result for an installed unit, and returns an object whose members status adds after Loom's. A member name Loom's result declares is a compile error, and at run time Loom's value stands. String, number, and boolean members print as rows of the text view, now below the `note` rows, and an object, an array, or `null` appears in JSON alone.
- Add the declared view `serviceStatus` to `@loomcli/plugins/service/views`, so an application replaces the text of `service status` with `override(serviceStatus, …)`. Add the types `ServiceStatusExtras`, `ServiceStatusResult`, and `StatusContext`.

### Migration

**Affected surface.** The type checker reports a `probe` written in the call `service({ … })`, each import of `ProbeContext`, `ServiceDetail`, or `ServiceState`, and each read of `details` on a `ServiceStatus`. It reports nothing in three cases. A `probe` in a settings object built elsewhere, then spread or passed by name, compiles and is ignored, so its rows disappear. A callback that builds its object from computed keys, such as with `Object.fromEntries`, compiles, and status drops a key `ServiceStatus` declares. A script that reads `details` from `service status --format json` finds no such member.

**Why.** `probe` returned rows, and `installed` returns an object. One shape now serves both results, and a member can hold any JSON value instead of text alone.

**Before and after.** A row's `name` is now the member's key, and its `value` the member's value.

```ts
service({
  label: 'com.acme.notes',
  run: ['serve'],
  probe: ({ state }) => [{ name: 'health', value: state.running ? 'ok' : 'down' }],
});
```

```ts
service({
  label: 'com.acme.notes',
  run: ['serve'],
  status: ({ result }) => ({ health: result.running ? 'ok' : 'down' }),
});
```

**Steps.**

1. Search for `probe` in the settings the application passes to `service()`, and rename it to `status`.
2. Read `result` in place of `state`. It holds the same members, and `output` and `logs`.
3. Return an object in place of the rows, one member per row. Quote a key that is not an identifier, such as `'last sync'`. Rename a row that takes a name `ServiceStatus` declares, such as `state`. Give rows that share a name one key each.
4. Replace `ProbeContext` with `StatusContext`, `readonly ServiceDetail[]` with `ServiceStatusExtras`, and `ServiceState` with `ServiceStatus`.
5. Change each script that reads `details` from the JSON to read the member by its key. To keep the old list for such a script, also return it as `details`, a name Loom does not reserve: `details: [{ name: 'health', value: 'ok' }]`. Status does not call the callback for a unit that is not installed, so there the script finds no `details`, where it found an empty list before.

**Validation.** Run the application's type check, then `service status` and `service status --format json` with the service installed, and check that each former row appears.
