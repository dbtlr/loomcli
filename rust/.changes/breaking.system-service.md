- Add system services to the service plugin. `service(label, run).system()` lets an operator install a service that starts at boot, runs as a named account, and needs nobody logged in, with `sudo notes service install --system --account svc`: a systemd system unit on Linux and a launchd daemon on macOS. The other `service` Commands reach it with `--system`. Without the setting, no Command, option, or message changes. See [A system service](docs/guide/shipping.md#a-system-service).
  - `.system_with(callback)` allows one with a callback that decides each install before anything is written. It receives the account, the options, the program, and the paths Loom chose as a `SystemContext`, and returns the paths to use in their place as `SystemChoices`, or an error to refuse.
  - The results of `service install` and `service status` hold `account` for a system service, and both text views print it.
- Change the callback of `.environment(callback)` to take an `EnvironmentContext` after the host. Its `options` reads every option of the install by name, for a user service too, and its `account` is the account a system service runs as.
- Reserve the member name `account` in the results of `service install` and `service status`. Loom drops an `account` member that an `installed` or `status` callback returns.

### Migration

**Affected surface.** The compiler reports every closure or function passed to `service(…).environment(…)`. It reports nothing about the reserved name: the other surface is an `installed` or `status` callback of `service(…)` whose map holds a member named `account`, which Loom drops at run time.

**Why.** `sudo` drops most environment variables, so the environment of a system service is computed from the options and the account of the install. Both results now hold `account`, the account a system service runs as, and Loom's own members keep their names whatever a callback returns.

**Before and after.**

Before:

```rust
service("com.acme.notes", ["serve"])
    .environment(|host| {
        let path = host.env.get("PATH").cloned().unwrap_or_default();
        Ok(Env::from([("PATH".to_owned(), path)]))
    })
    .status(|_status| {
        Box::pin(async { Ok(Map::from_iter([("account".to_owned(), json!("team-7"))])) })
    })
```

After:

```rust
service("com.acme.notes", ["serve"])
    .environment(|host, _context| {
        let path = host.env.get("PATH").cloned().unwrap_or_default();
        Ok(Env::from([("PATH".to_owned(), path)]))
    })
    .status(|_status| {
        Box::pin(async { Ok(Map::from_iter([("team".to_owned(), json!("team-7"))])) })
    })
```

**Steps.**

1. Add a second parameter to each callback passed to `.environment(…)`. Name it `_context` when the callback reads the host alone.
2. Rename the `account` member in each `installed` and `status` callback.
3. Read the new name wherever a replaced view, a script, or a tool reads `account` from the result of `service install` or `service status`.

**Validation.** Run `cargo check`. Then run `<application> service status --format json`, or the application's own JSON option, and check that the renamed member is there.
