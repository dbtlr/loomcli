- Change the error for an option a Command does not take when the nearest Command above it that declares the option has a Command to name. It now names the Commands that take it, whether the option comes before or after the Command's name. With `--vault` on the group `vault` and on `vault status`, both `norn vault --vault x list` and `norn vault list --vault x` print `Command "vault list" does not take "--vault". Commands that take it: vault status.` Both printed the unknown-option error before. The failure is a `MisplacedOptionError` with the code `misplaced-option`, where it was an `UnknownOptionError` with the code `unknown-option`. The exit code is still 2. See [An option the routed Command does not take](../docs/core/commands.md#an-option-the-routed-command-does-not-take).
- Add `command` to `MisplacedOptionError`, and an optional third constructor parameter that sets it. It holds the path of the routed Command that does not take the option, and is `undefined` when the option belongs to the Commands named. An empty path in `commands` is the root.
- Add the sentence `optionNotTaken` to the `failures` module of core's phrasebook.

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is a failure view, an `onFailure` hook, a test, or a script that matches `UnknownOptionError` or the code `unknown-option` for an option that a Command above the routed one declares, when the error can name a Command that takes it. With the formatter installed, that includes `--format` on a Command that declares no result, when the nearest Command above it that declares `--format` can name a Command with one.

**Why.** The error can name the Commands that take the option, and those Commands are what `MisplacedOptionError` carries.

**Before and after.**

Before, a hook heard the option as unknown:

```ts
import { UnknownOptionError } from '@loomcli/core';
import type { FailureHook } from '@loomcli/core';

export const hint: FailureHook = (failure) =>
  failure instanceof UnknownOptionError ? `See the options of each command.` : undefined;
```

After, it matches both classes:

```ts
import { MisplacedOptionError, UnknownOptionError } from '@loomcli/core';
import type { FailureHook } from '@loomcli/core';

export const hint: FailureHook = (failure) =>
  failure instanceof UnknownOptionError || failure instanceof MisplacedOptionError
    ? `See the options of each command.`
    : undefined;
```

**Steps.**

1. Find each use of `UnknownOptionError` and of the code `unknown-option`.
2. Where it must also cover an option that a Command above the routed one declares, match `MisplacedOptionError` or `misplaced-option` too.
3. Remove a hook or a view that named the Commands itself, because core's sentence now does.
4. In a view for `MisplacedOptionError`, read `command` to tell the two forms apart, and handle an empty path in `commands`.

**Validation.** Run the application's tests. Then give a Command an option that only the Command above it and a sibling declare, and check that the error names the sibling.
