# loomcli-core

The core of [Loom CLI](https://github.com/dbtlr/loomcli) for Rust, a framework for command-line applications that serve people, agents, and automation from one declaration. An author declares an `Application` and its `Command`s once, with typed inputs and declared results, and installs plugins that project that one command graph as help pages, a machine-readable manifest, structured output, MCP tools, and shell completion.

Core holds the declarations, the parser, input sources and validation, the run, output and views, failures, the plugin contract, providers, and the host. It re-exports `#[derive(Inputs)]` and `#[derive(Failure)]` from `loomcli-derive` and the style API from `loomcli-style`, so an application depends on neither directly.

## Install

```sh
cargo add loomcli-core
cargo add --dev loomcli-testing
```

[`loom init --language rust`](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/shipping.md#the-loom-toolchain), in `loom` 0.21.0 or later, scaffolds an application with both, its application module, its entry point, and an assembly test.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-core) holds every signature.

## License

MIT AND Unicode-3.0: the crate is under the MIT License, in [LICENSE](LICENSE), and its locale alias table holds Unicode CLDR data under the Unicode License V3, in [src/host/locale_data_LICENSE.txt](src/host/locale_data_LICENSE.txt).
