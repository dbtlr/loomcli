# loomcli-plugins

Every first-party plugin of [Loom CLI](https://github.com/dbtlr/loomcli) for Rust and the pack views, one Cargo feature each: help, version, format, manifest, completion, MCP, configuration, logging, skills, agent hooks, self-update, service, and the rest. The crate has no default features, so depending on it installs nothing. An application turns on the features of the plugins it lists in `Application::plugins`.

## Install

```sh
cargo add loomcli-plugins --features help,version,format,manifest,completion
```

[The first-party plugins](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/docs/guide/plugins.md) guide names what each plugin adds for an operator and for an agent, and the feature that compiles it. `loom docs` and `loom skills export` read an application's command graph through the `loomcli-plugins` it resolves.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-plugins) holds every signature.

## License

MIT AND Apache-2.0: the crate is under the MIT License, in [LICENSE](LICENSE), and the Bash, Zsh, Fish, and PowerShell completion scripts derive from Cobra under the Apache License 2.0, as [src/completion/licenses/NOTICE](src/completion/licenses/NOTICE) states.
