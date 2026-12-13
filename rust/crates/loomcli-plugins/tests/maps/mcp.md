# Test map: the MCP plugin

Reference tests live in `typescript/packages/plugins/tests`. The Rust integration tests in `tests/suite/` run the application's `mcp` Command on a mock process. The session helper in `tests/mcp_support/mod.rs` writes one request at a time to stdin and reads one message at a time from stdout. It serves the same role as `packages/mcp/tests/session.ts` and the serving half of `fixtures/mcp.mjs` in TypeScript.

| Reference file | Status | Notes |
| --- | --- | --- |
| `mcp.test.ts` (discovery and listing) | ported | `mcp_listing.rs` checks discovery, which Commands appear as tools, declaration order, descriptions, annotations, input schemas and fixed-size groups. |
| `mcp.test.ts` (numeric defaults) | ported | `mcp_listing.rs` checks integer and decimal defaults, lists of tuples, and omission when one word fails to convert. Rust also covers a single word declared for a multiple option. Only TypeScript accepts defaults declared as numbers. |
| `mcp.test.ts` (calls) | partly ported | `mcp_calls.rs` checks a Command that names a piped view keeping its `application/json` view and one without such a view rendering its piped view, and checks successful and failed calls, grouped values, initialize-era clients, protocol errors, cancellation, concurrency and excluded options. The caller-signal case cancels `RunOptions::signal`. The table and records case needs both features, and the help and manifest case needs both of those features. The stdio progress and declaration fault suites have no direct Rust counterparts. |
| `mcp.test.ts` and `mcp-time-zone-cases.ts` | ported | `mcp_calls.rs` runs all three protocol revisions with supplied and default values, an alias, invalid metadata and argument precedence. A non-object `arguments` value also takes precedence over an invalid zone. |
| `mcp-http.test.ts` | ported except for two Node-specific loading checks | `mcp_http.rs` uses the `verbose` feature and the protocol crate's `tests/http_support/client.rs` to check startup, requests, tool listings, progress, shutdown and time zones on loopback. Unit tests in `src/mcp/address.rs` and `src/mcp/serve_http.rs` cover address forms, warnings, bind and resolver errors. Rust has no dynamic loading of `node:http`. |
| `mcp-progress.test.ts` | partly ported | `src/mcp/progress.rs` checks number formatting. `mcp_http.rs` checks streamed progress before the result. The individual message and relay cases have no direct Rust counterparts. |
| `mcp-registration.test.ts` | not ported in the current suite | No dedicated Rust suite exercises agent discovery, registration, removal, configuration and recovery through the MCP plugin. |
| `installed-files.test.ts` | not applicable here | Registration record storage belongs to the [installation module](installation.md). |
| `conformance/cases/jsonkit-mcp.json` | shared | The conformance harness runs the same sessions against the built Rust example and compares the output with the TypeScript captures. |
