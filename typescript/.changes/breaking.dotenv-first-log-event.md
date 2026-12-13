- Fix startup logging so dotenv-supplied file and level settings apply from the first event, including the import itself. At `-v`, the logging plugin names the file that receives the first record. An invalid level warns once at the first event.
- Deliver events logged by `onEnvironment` hooks in call order when [environment preparation](../docs/core/plugin-contract.md#environment-preparation) ends or the run is cancelled. A direct warning can appear before a log line from an earlier call.

### Migration

**Affected surface.** No compile error identifies this change. Check plugins that expect an `onLog` observer to have run before an `onEnvironment` hook returns.

**Why.** A later hook can supply the file or level for the first event. Core captures the event when the hook logs it and waits for the accepted additions before delivering it.

**Before and after.** Previously, a test could call `log.info('Preparing.')` in `onEnvironment` and immediately assert that its observer had recorded the event. Now make that assertion after `await app.run({ process: mock })`. Warnings through `out.warn` still reach the operator during preparation.

**Steps.**

1. Find `onEnvironment` hooks that read an observer's output or wait for it after logging.
2. Move those reads to middleware or the action. If preparation itself needs a value, use the original data directly.

**Validation.** Run the application's tests with `pnpm test`. Check that preparation completes, the observer sees each event once in order, and the first eligible record lands in the file named at `-v`.
