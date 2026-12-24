- Change the self-update plugin's update notices to read the run's clock, `Host::now`, so a test that sets `MockFields::now` decides when a check was made and whether it is still fresh. An application's own runs are unchanged, because the process's clock is the system clock.

### Migration

**Affected surface.** Tests that run an application with `self_update()` on `mock_process`, write `update.json` with a recent `checked`, and expect no refresh. They still compile, and then fail.

**Why.** The notices read the system clock, so a test could not choose when a check was due. A mock's clock stands at the Unix epoch unless the test sets it, which puts a recent `checked` in the future, and a check dated in the future is not fresh.

**Before and after.**

```rust
mock_process(MockFields::new().argv(["add"]))
```

```rust
mock_process(MockFields::new().argv(["add"]).now(SystemTime::now()))
```

**Steps.**

1. Add `.now(…)` to the mock of each test that writes `update.json`, with the time its `checked` is measured from.

**Validation.** Run `cargo test`.
