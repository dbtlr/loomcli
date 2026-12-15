# loomcli-validators

The validator catalog of [Loom CLI](https://github.com/dbtlr/loomcli) for Rust: `text`, `integer`, `number`, `port`, `one_of`, `url`, `uuid`, `date`, `date_time`, `time`, `duration`, `path`, `bytes`, `host`, `ip`, `cidr`, `key_value`, and `email`, with `create_validator`, `pipe`, and typed issue codes. Each validator judges one raw input, returns a typed value or one issue, and publishes the JSON Schema of the value it accepts.

## Install

```sh
cargo add loomcli-validators
```

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.21.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-validators) holds every signature.

## License

MIT, in [LICENSE](LICENSE).
