- Add the `agent-hooks` feature to `loomcli-plugins`, a plugin that adds an application's own commands to the hooks Claude Code and Codex run at their events, such as the start of a session. `agent_hooks::agent_hooks(hooks)` takes a list of `AgentHook` values, each an event, the argument words to run, and optionally a matcher, a time limit, and a status message, and contributes three Commands:
  - `hooks install` adds one entry for each event and matcher to each agent's user-level file, `settings.json` for Claude Code and `hooks.json` for Codex, keeps every other byte of the file, and records what it added. A second run updates an entry this version writes differently and leaves one the operator changed.
  - `hooks status` reports each entry at each agent as `missing`, `current`, `stale`, or `modified`, with what to do about it.
  - `hooks uninstall` removes only the entries an install recorded.

  Each Command sends typed rows, so `--format json` works with the formatter installed. Codex runs a new hook only after the operator reviews it, which `install` and `status` say. The Commands work on Linux and macOS. See the [agent hooks reference](../docs/plugins/agent-hooks.md).
