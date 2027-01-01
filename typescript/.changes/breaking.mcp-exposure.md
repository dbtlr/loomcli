- Let an application choose which options an MCP tool's caller may supply, apart from what an operator types. `mcpInput({ exposure: 'allow' })` opens an option with `cli: false` to the tool's caller, `'deny'` leaves an option to the server's environment and configuration, and `'inherit'`, the default, follows the command line. State it where an option is declared, or in a `withOptions()` edit of an option set or a plugin. See [Who may supply an option](../docs/plugins/mcp.md#who-may-supply-an-option).
  - `tools/list` holds exactly the options a call may name. A call that names any other is refused before the action runs.
  - The command line, help and `invoke()` read the option as declared. `mcpInput({ exclude: true })` still keeps the server's own values out of a call as well.
  - An exposure of `'allow'` on an option that is hidden, is a control option or was excluded first is the new `@loomcli/plugins/mcp/exposure-conflict` diagnostic. A required option or group that neither the tool's caller nor a source can supply is the `@loomcli/plugins/mcp/required-input-excluded` diagnostic.
- Change `mcpInput` into a [collecting extension](../docs/core/extensions.md#collecting-extensions), so an option edit adds to what the option's declaration says. The last description and the last exposure win, each on its own, and one `exclude: true` holds whatever follows.
- Add `callerInput` to `invoke()`'s options, with which a host says whether its own caller can supply an option. A sentence about a missing option then asks the caller for a value or names the host's source. In an MCP call, a sentence about a missing required option or a group that lacks a value no longer asks the caller for a hidden, control or excluded option. It names the variable or the configuration that can supply the option, when one is bound. See [Invocation by name](../docs/core/invocation.md#invocation-by-name).

### Migration

**Affected surface.** The type checker reports each `readExtension(option, mcpInput)` whose result is read as one value. No compile error: behavior changes at run time for code that reads the `@loomcli/plugins/mcp/input` key of an option node's `extensions` from `inspect()`, which now holds a list. An application that only writes `mcpInput` values changes nothing.

**Why.** An application that edits a plugin's option adds a value to the one the plugin stated. An ordinary extension would replace the whole value, so denying an option would lose its description.

**Before and after.**

Before, the read answered one value or `undefined`:

```ts sketch
const description = readExtension(option, mcpInput)?.description;
```

After, it answers every value in order, and an empty list for none:

```ts sketch
const description = readExtension(option, mcpInput).findLast(
  (value) => value.description !== undefined || value.exclude === true,
)?.description;
```

**Steps.**

1. Find each `readExtension()` call that takes `mcpInput`, and each read of the `@loomcli/plugins/mcp/input` key.
2. Fold the list: take the last `description` and the last `exposure`, each on its own, and read the option as excluded when any value holds `exclude: true`, which also drops the description and the exposure stated before it.

**Validation.** Run the type checker. Then read an option that carries a description and an edit that states an exposure, and check that the fold keeps both.
