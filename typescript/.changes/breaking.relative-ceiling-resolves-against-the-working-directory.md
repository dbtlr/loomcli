- Change how the [configuration plugin](../docs/plugins/config.md#lookup)'s project walk places a relative [ceiling](../docs/core/host.md#the-process-handle): it now resolves against the run's working directory, `host.cwd`, where the walk starts unless the directory option names another start, and no longer against the directory the process runs in. `mockProcess({ ceiling: '../..', cwd })` and `processHandle({ ceiling: '../..', cwd })` now bound the walk two directories above `cwd`. A mock whose `cwd` is a relative path now reads `.` from `mock.ceiling`, and its walk looks in its working directory as before. An absolute ceiling, a handle with no ceiling, and a real run are unchanged. [ADR-0220](../docs/decisions/0220-a-relative-ceiling-resolves-against-the-runs-working-directory.md) records the decision.

### Migration

**Affected surface.** No compile error: the walk looks in other directories at run time. The surface is a `mockProcess` or `processHandle` call, or a `ProcessHandle` the application builds itself and passes as `process`, that names a relative `ceiling` together with a `cwd` other than the directory the process runs in, and a test that compares `mock.ceiling` with a relative `cwd`.

**Why.** The walk started under the handle's working directory and was bounded under the process's, so where a test's walk looked depended on the directory the test ran in.

**Before and after.**

Before, a ceiling written relative to the directory the tests run in:

```ts
const mock = mockProcess({ ceiling: 'fixtures/project', cwd: resolve('fixtures/project/packages/cli') });
```

After, the same ceiling as an absolute path, or relative to `cwd`:

```ts
const mock = mockProcess({ ceiling: resolve('fixtures/project'), cwd: resolve('fixtures/project/packages/cli') });
const same = mockProcess({ ceiling: '../..', cwd: resolve('fixtures/project/packages/cli') });
```

**Steps.**

1. Search the tests and any embedding host for a `ceiling` passed to `mockProcess` or `processHandle`, or set on a `ProcessHandle` the application builds itself.
2. Where it is a relative path and the handle also names a `cwd`, give the ceiling as an absolute path, or write it relative to `cwd`.
3. Where a test compares `mock.ceiling` with a relative `cwd`, compare it with `.`.

**Validation.** Run the application's tests. A test that reads a configuration file from a parent of its `cwd` still reads it, and a test that expects no file above its ceiling still finds none.
