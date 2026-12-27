# Cargo launcher for Loom

Run the standalone Loom toolchain as `loom` or `cargo loom`. The launcher needs
`curl` for the first verified download of a release. A cached version works offline.

Until the launcher is published, install it from this repository's root:

```sh
cargo install --path rust/launcher
cargo loom --version
```

After publication, use `cargo install loomcli`. Add `--bin cargo-loom` to either
installation command to keep an existing `loom` and use only `cargo loom`.

Commit the exact CLI version that full Rust init writes to the package or
workspace manifest. The current default CLI, 0.22.0, predates automatic pinning.
With that version, add `cli-version = "0.22.0"` yourself under
`[package.metadata.loom]` or the workspace root's `[workspace.metadata.loom]`.
Without a pin, the launcher runs the version it was built for. See [version selection and offline use](https://github.com/dbtlr/loomcli/blob/main/docs/toolchain/install.md#select-the-cli-version).
