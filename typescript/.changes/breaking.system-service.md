- Add system services to the service plugin. `service({ system: true })` lets an operator install a service that starts at boot, runs as a named account, and needs nobody logged in, with `sudo notes service install --system --account svc`: a systemd system unit on Linux and a launchd daemon on macOS. The other `service` Commands reach it with `--system`. Without the setting, no Command, option, or message changes. See [A system service](../docs/plugins/service.md#a-system-service).
  - `system` also takes a function, which decides each install before anything is written. It receives the account, the options, the program, and the paths Loom chose as `SystemContext`, and returns any of `output`, `workingDirectory`, and `program` as `SystemChoices`, returns nothing, or throws to refuse.
  - `environment` receives a second argument, `{ options, account }`, for a user service too, where `account` is absent. A callback that reads the host alone works as before.
  - The results of `service install` and `service status` hold `account` for a system service, and both text views print it. The name is reserved in what an `installed` or `status` callback returns, as the migration below states.

### Migration

**Affected surface.** An `installed` or `status` callback of `service()` that returns a member named `account`, which Loom drops at run time. The type checker reports a callback whose returned type names `account`. It reports nothing for one that returns a value typed as an open record, such as `Record<string, unknown>`, or in JavaScript, so search those callbacks for the name.

**Why.** Both results now hold `account`, the account a system service runs as, and Loom's own members keep their names whatever a callback returns.

**Before and after.**

Before:

```ts
service({
  label: "com.acme.notes",
  run: ["serve"],
  status: () => ({ account: "team-7" }),
});
```

After:

```ts
service({
  label: "com.acme.notes",
  run: ["serve"],
  status: () => ({ team: "team-7" }),
});
```

**Steps.**

1. Rename the `account` member in each `installed` and `status` callback, those the type checker does not report included.
2. Read the new name wherever a replaced view, a script, or a tool reads `account` from the result of `service install` or `service status`.

**Validation.** Run the application's typecheck. Then run `<application> service status --format json`, or the application's own JSON option, and check that the renamed member is there.
