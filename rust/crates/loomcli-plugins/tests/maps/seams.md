# Test map: the plugins installed together

Run the package fixtures with `cargo test -p loomcli-plugins --all-features --test suite`.
The Linux [conformance harness](../../../../../conformance/README.md#running-the-harness)
checks the complete plugin sets in the jsonkit and textstat binaries, including scripted MCP
sessions for jsonkit. The package tests run on Linux and macOS with a mock process.

| Reference file | Status | Notes |
| --- | --- | --- |
| `launch.test.ts` | Not applicable, 3 cases | The TypeScript tests trace the JavaScript modules a bundled consumer loads for `--version`, `completion bash` and `mcp config`. Rust links plugins ahead of time (see [Plugins](../../../../docs/deviations.md)). |
| Catalog input schemas | Added, 1 case | [manifest_document.rs](../suite/manifest_document.rs) checks that `--manifest` prints `$schema` first, then the type and bound, for a multiple `text()` option and an `integer().min(0)` option. The assertion applies even when a shared case lists a difference. |
