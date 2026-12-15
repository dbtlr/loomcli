# loomcli-mcp

A Model Context Protocol server over stdio and streamable HTTP, the protocol layer of [Loom CLI](https://github.com/dbtlr/loomcli) for Rust: JSON-RPC 2.0 framing, protocol revisions, and tool dispatch. It knows nothing of Loom's core and serves the tools a caller supplies.

An application serves its Commands as MCP tools through the MCP plugin, the `mcp` feature of `loomcli-plugins`, and does not depend on this crate directly.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-mcp) holds every signature.

## License

MIT, in [LICENSE](LICENSE).
