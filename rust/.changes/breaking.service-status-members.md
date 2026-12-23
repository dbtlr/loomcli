- Remove `Service::probe`, the `details` field of `ServiceStatus`, and the types `ProbeContext`, `ProbeRows`, `ServiceDetail`, and `ServiceState`. The new `Service::status` replaces them, as `Service::installed` does for `service install`. Its callback receives a `StatusContext` with the result, host, signal, log, and `invoke` once status has built its result for an installed unit, and returns a JSON map of the author's own members, which status adds after Loom's. A name a `ServiceStatus` member takes is dropped at run time, so Loom's value stands. String, number, and boolean members print as rows of the text view, now below the `note` rows, and an object, an array, or `null` appears in JSON alone. An `Err` fails status with no report.
- Add the declared view `service_status()`, identity `@loomcli/plugins/service/status`, to `loomcli_plugins::service::views`, so an application replaces the text of `service status` with `override_view(service_status(), …)`. Status now sends a `ServiceStatusResult`, which holds Loom's members in `status` and the author's in `extras`. Add the types `StatusContext`, `StatusMembers`, and `ServiceStatusResult`.

### Migration

**Affected surface.** The compiler reports each call of `.probe(…)`, each use of a removed type, and each read of `details`. It reports nothing for a script that reads `details` from `service status --format json`, which finds no such member, or for a name `ServiceStatus` takes in the returned map, which is dropped.

**Why.** `probe` returned rows, and `installed` returns a map. One shape now serves both results, and a member can hold any JSON value instead of text alone.

**Before and after.** A row's `name` is now the member's key, and its `value` the member's value.

```rust
service("com.acme.notes", ["serve"]).probe(|probe| {
    Box::pin(async move {
        let health = if probe.state.running { "ok" } else { "down" };
        Ok(vec![ServiceDetail::new("health", health)])
    })
})
```

```rust
service("com.acme.notes", ["serve"]).status(|status| {
    Box::pin(async move {
        let health = if status.result.running { "ok" } else { "down" };
        Ok(serde_json::Map::from_iter([("health".to_owned(), json!(health))]))
    })
})
```

**Steps.**

1. Add `serde_json = "1"` to the application's dependencies when it is not there, because the callback returns a `serde_json::Map`.
2. Rename each `.probe(…)` on the service settings to `.status(…)`.
3. Read `result` in place of `state`. It holds the same members, and `output` and `logs`.
4. Return a `serde_json::Map` in place of the rows, one member per row. Rename a row that takes a name the status JSON already uses, such as `state`. Give rows that share a name one key each.
5. Replace `ProbeContext` with `StatusContext`, `ProbeRows` with `StatusMembers`, and `ServiceState` with `ServiceStatus`.
6. Change each script that reads `details` from the JSON to read the member by its key. To keep the old list for such a script, also return it as `details`, a name Loom does not reserve: `("details".to_owned(), json!([{ "name": "health", "value": "ok" }]))`. Status does not call the callback for a unit that is not installed, so there the script finds no `details`, where it found an empty list before.

**Validation.** Run `cargo check --all-targets`, then `service status` and `service status --format json` with the service installed, and check that each former row appears.
