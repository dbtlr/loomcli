# loomcli-testing

Testing support for [Loom CLI](https://github.com/dbtlr/loomcli) applications in Rust:

- The assembly check fails a test for a fault that only the assembled application reveals, which an operator would otherwise meet on the first run.
- `MockProcess` is a process handle a test runs the application on, then reads the run's stdout, stderr, and exit code from, with nothing read from the real environment, terminal, clock, or home folder.
- The context and value builders build what one author function reads, so a test calls that function with no application.

The `completion` and `skills` features add the checks that need `loomcli-plugins`.

## Install

```sh
cargo add --dev loomcli-testing
```

[`loom init --language rust`](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/docs/guide/shipping.md#the-loom-toolchain), in `loom` 0.21.0 or later, adds it with an assembly test.

## Documentation

The [Rust README](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/README.md) shows a complete application and maps the crates, and the [author guides](https://github.com/dbtlr/loomcli/blob/rust/v0.22.0/rust/docs/guide/application.md) document the framework. The rustdoc on [docs.rs](https://docs.rs/loomcli-testing) holds every signature.

## License

MIT, in [LICENSE](LICENSE).
