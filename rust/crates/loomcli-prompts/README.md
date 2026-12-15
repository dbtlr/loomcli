# loomcli-prompts

Questions and progress for the actions of a [Loom CLI](https://github.com/dbtlr/loomcli) application in Rust: `text`, `secret`, `editor`, `confirm`, `select`, and `multiselect` questions, and progress lines. A question links at most one input of the routed Command, so a run with interaction off answers from that input or fails as a missing input would, and progress writes plain lines off a terminal.

## Install

```sh
cargo add loomcli-prompts
```

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-prompts) holds every signature.

## License

MIT, in [LICENSE](LICENSE).
