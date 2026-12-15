# loomcli-derive

The procedural macros of [Loom CLI](https://github.com/dbtlr/loomcli) for Rust: `#[derive(Inputs)]`, `#[derive(Failure)]`, `#[messages]`, and `message_registry!`. Each expands to `loomcli-core`'s public API alone, so the expansion is code an author could write by hand.

An application does not depend on this crate. `loomcli-core` re-exports every macro, and its documentation states each attribute grammar.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-derive) holds every signature.

## License

MIT, in [LICENSE](LICENSE).
