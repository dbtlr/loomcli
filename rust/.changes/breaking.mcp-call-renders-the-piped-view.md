- Change an MCP tool call to render what its Command prints when stdout is not a terminal, its piped view, instead of the first view that declares `application/json`. A call answers structured content only when the view it renders declares `application/json` and its output parses.
- Add `McpCommandFacts::view`, which names a view the Command's result declares for every call of that tool, and the build fault `@loomcli/plugins/mcp/tool-view-not-declared` for a name the result does not declare or a view on a Command that declares no result.

### Migration

**Affected surface.** An MCP client that reads `structuredContent` from the call of a Command whose piped view does not declare `application/json`, such as a Command that declares a table view and a JSON view and pipes the table.

**Why.** A call now matches what the Command prints in a pipe, so an agent reads what an operator reads, and the author names the view when they want another.

**Before and after.**

```rust
// Before: the call answered the first JSON view as structured content.
Command::new("count").extend([MCP_COMMAND.value(McpCommandFacts::new())]);
// After: name the view for the tool alone, or make a JSON view the Command's piped view.
Command::new("count").extend([MCP_COMMAND.value(McpCommandFacts::new().view("json"))]);
```

**Steps.**

1. For each Command that opts in to MCP and whose clients read `structuredContent`, call `.view("json")` on its `McpCommandFacts`, or name a JSON view as its piped view with `piped_view`.
2. Make sure each name is a view the Command's result declares, after every plugin has added its views, or the build fails under `@loomcli/plugins/mcp/tool-view-not-declared`.

**Validation.** Call each tool and check that `structuredContent` is present where the client reads it.
