- Change `MCP_INPUT` to a collecting extension, so a later value adds to an earlier one in place of replacing it. `read_extension(&option, &MCP_INPUT)` returns `Vec<McpInputFacts>`, in order, and `inspect()` publishes an array under `@loomcli/plugins/mcp/input`. The MCP plugin keeps the last description and the last exposure, and one `McpInputFacts::excluded()` among them excludes the option.

### Migration

**Affected surface.** Code that reads `MCP_INPUT` with `read_extension`, and code that reads `@loomcli/plugins/mcp/input` from the inspected graph. An application that only declares one value per option compiles and lists its tools as before.

**Why.** An application can now change who may supply an option that a plugin or an option set declares. Its edit adds to the declaration's own value, so stating an exposure keeps the description.

**Before and after.**

```rust
let facts = read_extension(&option, &MCP_INPUT)?;
let description = facts.and_then(|facts| facts.description);
```

```rust
let facts = read_extension(&option, &MCP_INPUT)?;
let description = facts
    .into_iter()
    .rev()
    .find(|facts| facts.description.is_some() || facts.exclude == Some(true))
    .and_then(|facts| facts.description);
```

**Steps.**

1. Read each `read_extension` result for `MCP_INPUT` as a list, and take the last value that states the fact you need. An exclusion sets aside every description and exposure stated before it.
2. Read the inspected value under `@loomcli/plugins/mcp/input` as an array.

**Validation.** Build the crate. The compiler reports each read that still expects an `Option`. Then compare the application's `tools/list` answer with the one from before the update.
