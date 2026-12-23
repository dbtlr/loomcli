- Change `ConfigOptions::config` to `Option<PathBuf>` and read the configuration plugin's directory option as a `PathBuf`, so `--config`, the directory option, and the configuration variable open the file their native bytes name. A `--config` path outside UTF-8 no longer fails with `Supply valid UTF-8 text.`, and messages show each such byte as `\xFF`.

### Migration

**Affected surface.** The compiler reports each use of `loomcli_plugins::config::ConfigOptions::config` as a `String`. It reports nothing for a read by name: `option::<Option<String>>("config")`, and the same call for the option `DirectoryOption::new(name)` declares, on a `Context`, a `MiddlewareContext`, `InputValues`, or `ProviderContext::options`, and a `String` field of either name in a `#[derive(Inputs)]` struct read through `globals::<G>()`, compile and fail at run time with an `input-read` fault when the operator gives the option.

**Why.** A Unix path can hold bytes outside UTF-8, which a `String` cannot. The value is still the path as the operator wrote it, and a relative one still resolves against `host.cwd`.

**Before and after.**

```rust
let config: Option<String> = context.option("config")?;
let project: Option<String> = context.option("project")?;
```

```rust
let config: Option<PathBuf> = context.option("config")?;
let project: Option<PathBuf> = context.option("project")?;
```

**Steps.**

1. Search for reads of the `config` option and of the directory option's name, and for struct fields that hold either, and change each `String` to `std::path::PathBuf`.
2. Pass the path to file system calls directly. To print it, pass `loomcli_core::escape_control_characters(&loomcli_core::inputs::display_word(path.as_os_str()))` through `context.style.escape`.

**Validation.** Run `cargo check --all-targets`, then run each Command that reads one of these options with the option given, such as `notes --config notes.json list`.
