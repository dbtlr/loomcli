- Fix startup logging so dotenv-supplied file and level settings apply from the first event, including the import itself. At `-v`, the logging plugin names the file that receives the first record. An invalid level warns once at the first event.
- Deliver events logged by `onEnvironment` hooks in call order when [environment preparation](../docs/core/plugin-contract.md#environment-preparation) ends or the run is cancelled. A direct warning can appear before a log line from an earlier call.
- Confirm a service remains running across two manager readings three seconds apart before `install`, `start`, or `restart` succeeds. The confirmation includes the process ID when available. An early exit, replacement, or unreadable state fails with exit 1 and leaves the unit installed.
- Report pending restarts separately from activation. Service status includes `restarts` and `lastExitCode` when the manager reports them. Ordinary status still exits 0 for every report. With `status --check`, it reports once and exits 1 unless the running service passes the stability check. See [Service](../docs/plugins/service.md#status).

### Migration

**Affected surface.** Neither change produces a compile error. Check plugins that expect an `onLog` observer to have run before an `onEnvironment` hook returns. Applications that install `service()` and declare a global option named `check` now fail at construction with `@loomcli/core/option-declared-twice`. A global alias named `check` raises `@loomcli/core/spelling-taken`.

**Why.** A later hook can supply the file or level for the first event. Core captures the event when the hook logs it and waits for the accepted additions before delivering it.

The service plugin now declares `--check` on `service status`. A global option applies to that Command too, so the two declarations would claim the same spelling.

**Before and after.** Previously, a test could call `log.info('Preparing.')` in `onEnvironment` and immediately assert that its observer had recorded the event. Now make that assertion after `await app.run({ process: mock })`. Warnings through `out.warn` still reach the operator during preparation.

With the service plugin installed, change `.globalOption('check', { type: 'boolean' })` to a free name such as `.globalOption('verify', { type: 'boolean' })`. Keeping `check` as an alias still causes a conflict.

**Steps.**

1. Find `onEnvironment` hooks that read an observer's output or wait for it after logging.
2. Move those reads to middleware or the action. If preparation itself needs a value, use the original data directly.
3. If the application installs the service plugin, rename any global `check` option and remove `check` from global aliases. Update code that reads the option and scripts that use its old spelling.

**Validation.** Run the application's tests with `pnpm test`. Check that preparation completes, the observer sees each event once in order, and the first eligible record lands in the file named at `-v`. For a service application, construct the Application and verify that `app.check()` returns `[]`. Test the renamed global option and `service status --check` separately.
