---
description: Intentional differences between the Blood implementation and the TypeScript reference, and their reasons.
binds: blood
---

# Deviations

| Area | Difference | Reason |
| --- | --- | --- |
| Plugins | The last plugin listed in `provide { .. }` is the outermost; the reference runs the first one outermost. | The compiler stacks layers of one service left to right, and Blood authors read every layer list that way. |
| Invocation by name | An action has no `invoke`. It calls another Command's function directly, which skips the plugins. MCP and embedding hosts still run every plugin. | A layer sees only the layers inside it, so an application cannot call the plugins that wrap it. |
| Self-update | There is no attestation setting. Downloads are checked against `SHA256SUMS` alone. | Blood has no Sigstore package. |
| Validators | A validator is a type that implements `loom.Value`, or a function an author calls from one. There is no `pipe` or `createValidator`. | Blood does not store functions, and its own libraries read values through a trait on the type. |
| Validators | A wrong setting, such as a minimum above its maximum, traps with `assert` when the value is read. The reference raises a Developer Diagnostic at the declaration. | A plain function has no declaration to report on. The `_valid` and `_fault` functions let the derive check settings first. |
| Validators | `DateTime` keeps the date, the time and the offset that were written, and `instant_in` applies a time zone. | Reading a value is pure, so it cannot ask the host for its zone. |
| Validators | A `text` pattern takes no backreference and no lookaround. | Blood's `regex` package has neither, and matches in linear time. |
| Styles | One padded frame adds at most 1,048,576 columns to a line. | A mistaken width would otherwise use all memory, and an allocation failure in Blood ends the process. |
| Configuration | A YAML directive with a non-ASCII name reports its column in characters. | The Rust reader counts bytes there, and an editor counts characters. |
| Results | A view is data in the command graph, such as `.Table { view }`. A cell or an item that depends on other fields is computed as a field of the row before it is shown. | Blood does not store functions, so a view cannot hold one. |
| Results | An empty list of table columns or record fields shows every key. | The reference shows nothing, which no author would ask for, and the empty list is Blood's default. |
| Logging | An application logs through `std.Log`. `loom.LogLines` shows its events at `-v`. | It is Blood's own logging service, so a program's other libraries reach the same lines. |
| Commands | The rule that one option needs others is the attribute `require`. | `requires` is a keyword in Blood, and its own command-line library uses `require`. |

## Gaps

Known differences that are not intended. Each leaves this list when it is fixed.

- A path that is not valid UTF-8 is refused. Rust keeps the original bytes, as [its principles](../../rust/docs/principles.md#2-preserve-the-operators-input) require. `loom.Value` reads text, so it needs a second way in for native words.
- An issue carries its sentence and no code or parameters, so a program cannot tell one rejection from another.
- There is no time zone validator.
