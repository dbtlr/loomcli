# loomcli-style

Marked strings, color resolution, glyphs, and text measurement for [Loom CLI](https://github.com/dbtlr/loomcli) applications in Rust. A style call returns an ordinary `String` with private-use framing that composes by concatenation and `format!`, and nothing resolves until a renderer writes it for a destination.

An application does not depend on this crate. `loomcli-core` re-exports it.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-style) holds every signature.

## License

MIT AND Unicode-3.0: the crate is under the MIT License, in [LICENSE](LICENSE). The width iterator ports uucode and its tables derive from the Unicode Character Database, and the glyph sets come from figures and @inquirer/figures. [licenses/](licenses) holds each license text.
