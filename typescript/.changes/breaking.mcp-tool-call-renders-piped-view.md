- Change an MCP tool call to render what its Command prints when stdout is not a terminal, its piped view, in place of the first view that declares `application/json`. A call carries `structuredContent` only when the view it renders declares `application/json` and its output parses.
- Add a `view` setting to `mcpCommand`, the name of a view the Command's result declares, which every call on that tool renders. It changes the tool alone.
- Add the build fault `@loomcli/plugins/mcp/tool-view-not-declared`, raised for a `view` the Command's result does not declare and for a `view` on a Command that declares no result. Its sentences read `Command "get" names view "table" for its MCP tool, which its result does not declare.` and `Command "get" names view "records" for its MCP tool and declares no result.`

### Migration

**Affected surface.** No compile error: a tool call answers a different view at run time. The surface is a Command that opts in with `mcpCommand` and prints a view other than JSON when stdout is not a terminal, whose tool answered JSON text and `structuredContent` before.

**Why.** A tool call is a captured run, so it now renders what the Command prints for a script or an agent reading its stdout, and an author who wants JSON for agents asks for it.

**Before and after.**

Before, the tool answered the `json` view the formatter appends, although the Command printed records when piped:

```ts
new Command('overview', { extensions: [mcpCommand({})] })
  .rows<Row>({ views: { records: records({ identifier: 'id' }) } })
  .action(async ({ out }) => out.results(rows));
```

After, either name a JSON piped view, which also changes what a pipe receives:

```ts
new Command('overview', { extensions: [mcpCommand({})] })
  .rows<Row>({ views: { records: records({ identifier: 'id' }) } })
  .views({}, { piped: 'json' })
  .action(async ({ out }) => out.results(rows));
```

or name the view for the tool alone:

```ts
new Command('overview', { extensions: [mcpCommand({ view: 'json' })] })
  .rows<Row>({ views: { records: records({ identifier: 'id' }) } })
  .action(async ({ out }) => out.results(rows));
```

**Steps.**

1. List each Command that carries `mcpCommand` and whose piped view is not JSON.
2. For each one whose tool should keep answering JSON with `structuredContent`, name a JSON piped view in `views()`, or pass `mcpCommand({ view: 'json' })`.
3. Make sure each name in `view` is a view the Command's result declares, including one a plugin adds such as the formatter's `json`; a build now fails on any other name.

**Validation.** Run `pnpm loom changelog check`, then build the application and call each tool with an MCP client. For each tool whose view declares `application/json` and whose output parses, check that the response has `structuredContent` when the call is served on the per-request revision, even on a connection that opened with `initialize`. A call served on an initialize-era revision carries `structuredContent` for a JSON object alone, so an array, a scalar, or `null` answers as text without it. `invoke` shows the rendered `output` alone.
