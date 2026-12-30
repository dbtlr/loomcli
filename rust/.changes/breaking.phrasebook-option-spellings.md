- Pass the installed spelling of each option a sentence names to the phrasebook methods that named it in fixed text.
  - `AgentHooks`: `agent_missing`, `unwritten_hook`, `missing_note`, `stale_note`, and `modified_note` take the agent option as a new last parameter.
  - `Mcp`: `add_failed` and `in_the_way` take the force option, and `agent_missing` the agent option, as a new last parameter.
  - `SelfUpdate`: `cache_write` takes the refresh notice option as a new last parameter. `refresh_notice_conflict` now takes that option, and `channel_conflict` and `channel_conflict_issue` the channel option.
  - `Service`: `account_missing` takes the account option as a new last parameter.
  - `Skills`: `never_global` and `status_project_global` take the project and directory options, `directory_without_project` and `directory_without_project_issue` the directory and project options, and `directory_missing` the directory option. `global_skill_unmanaged` and `global_skill_modified` take the force option, and `project_skill_unmanaged` the project option, as a new last parameter.

### Migration

**Affected surface.** A phrasebook that overrides one of these methods. The compiler reports each.

**Why.** An application can rename any option a plugin contributes, and a sentence that writes the option out would name one the operator cannot type.

**Before and after.**

```rust
fn missing_note(&self, name: &str, agent: &str) -> Option<String> {
    Some(format!("Füge ihn mit {name} hooks install --agent {agent} hinzu."))
}
```

```rust
fn missing_note(&self, name: &str, agent: &str, option: &str) -> Option<String> {
    Some(format!("Füge ihn mit {name} hooks install {option} {agent} hinzu."))
}
```

**Steps.**

1. Add the new parameters to each method the compiler reports, and use them in place of the options written out in the translation.

**Validation.** Build the application. `cargo check` reports no phrasebook method whose parameters differ from its trait.
