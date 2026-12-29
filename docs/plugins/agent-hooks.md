---
description: "The agent hooks plugin: adding an application's commands to the hooks Claude Code and Codex run at their own events, reporting on them, and removing them."
binds: mixed
---

# Agent hooks plugin

This page documents the agent hooks plugin, which adds an application's [agent hooks](../glossary.md#product-surface) to Claude Code's and Codex's own settings, reports whether they are there, and removes them. An author installs it so an operator's coding agent runs one of the application's Commands at an event of its own, such as the start of a session.

```ts sketch
// @loomcli/plugins/agent-hooks
import type { Plugin } from '@loomcli/core';

// The events both agents run a hook at, spelled as the agents spell them.
export type AgentHookEvent =
  | 'SessionStart'
  | 'SessionEnd'
  | 'UserPromptSubmit'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PermissionRequest'
  | 'PreCompact'
  | 'PostCompact'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'Stop'
  | 'Interrupt';
// The two events neither agent filters with a matcher.
type UnmatchedEvent = 'UserPromptSubmit' | 'Stop';
interface AgentHookFacts {
  readonly run: readonly string[]; // the argument words the agent runs the application with
  readonly timeoutSeconds?: number | undefined; // how long the agent lets the command run
  readonly statusMessage?: string | undefined; // what the agent shows while the command runs
}
export type AgentHook =
  | (AgentHookFacts & { readonly event: Exclude<AgentHookEvent, UnmatchedEvent>; readonly matcher?: string | undefined })
  | (AgentHookFacts & { readonly event: UnmatchedEvent; readonly matcher?: undefined });
export interface AgentHooksSettings {
  readonly hooks: readonly AgentHook[];
}
export declare function agentHooks(settings: AgentHooksSettings): Plugin<{}, {}, 'agent'>;

export type AgentHookAgent = 'claude' | 'codex';
export type AgentHookState = 'missing' | 'current' | 'stale' | 'modified';
// One row of hooks status: one entry at one agent.
export interface AgentHookStatus {
  readonly agent: AgentHookAgent;
  readonly event: AgentHookEvent;
  readonly matcher?: string; // absent when the entry has none
  readonly commands: readonly string[]; // each command as this version writes it
  readonly state: AgentHookState;
  readonly file: string; // the agent's file, as configured
  readonly notes: readonly string[];
}
// One row of hooks install or hooks uninstall: what the run did to one entry at one agent.
export interface AgentHookChange {
  readonly agent: AgentHookAgent;
  readonly event: AgentHookEvent;
  readonly matcher?: string;
  readonly commands: readonly string[]; // this version's commands, or the recorded entry's for kept, removed, and gone
  readonly file: string; // the file the run read or changed for this entry
  readonly change: 'added' | 'replaced' | 'unchanged' | 'found' | 'kept' | 'removed' | 'gone';
}
```

```ts
import { Application, Command } from '@loomcli/core';
import { agentHooks } from '@loomcli/plugins/agent-hooks';

// What guide prints at the start of a session, the agent adds to the session's context.
const guide = new Command('guide', { description: 'Print how to use notes.' })
  .option('hook', { description: 'Print the short form a session starts with.', type: 'boolean' })
  .action(({ options, out }) =>
    out.print(options.hook ? 'Run notes list first.' : 'Run notes list, then notes show <id>.'),
  );

export const notes = new Application('notes', {
  plugins: [
    agentHooks({
      hooks: [{ event: 'SessionStart', matcher: 'startup', run: ['guide', '--hook'] }],
    }),
  ],
}).command(guide);
```

```text
$ notes hooks install
Added the SessionStart (startup) hook to /home/me/.claude/settings.json for claude.
Added the SessionStart (startup) hook to /home/me/.codex/hooks.json for codex.
Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.
Start a new agent session to use it.
$ notes hooks status --agent codex
SessionStart (startup) for codex: current
  file     /home/me/.codex/hooks.json
  command  /home/me/.local/bin/notes guide --hook
  note     Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.
$ notes hooks uninstall
Removed the SessionStart (startup) hook from /home/me/.claude/settings.json.
Removed the SessionStart (startup) hook from /home/me/.codex/hooks.json.
```

The examples omit the glyph each lane view adds.

## What the plugin relies on

Neither agent has a command that adds, lists, or removes a hook, as each has for an MCP server, so the plugin edits the agent's own file. That differs from the [MCP plugin](mcp.md#registering-with-an-agent), which never reads or writes an agent's configuration file. The plugin edits the file as the [completion plugin](completion.md#installing-completion) edits a shell's startup file: it changes only the entry it added, records that entry and never the file's digest, and never takes the file over.

The plugin relies on these facts about the agents. A maintainer who changes a rule below checks its fact first. Each was read on 2026-12-22, from Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks) and Codex's [hooks page](https://developers.openai.com/codex/hooks), the facts marked observed were seen with Claude Code 2.1.355 or Codex 0.179.0, and the fact marked source was read in Codex's source at the tags `rust-v0.179.0` and `rust-v0.180.0`. How Codex runs the command and where it keeps an approval were observed again with Codex 0.180.0 on 2026-12-23, and Claude Code 2.1.357 was seen to refuse a whole `settings.json` that holds a comment.

| Fact | Claude Code | Codex |
| --- | --- | --- |
| The user-level file | `~/.claude/settings.json`, under `CLAUDE_CONFIG_DIR` when it is set | `$CODEX_HOME/hooks.json`, or `~/.codex/hooks.json` when it is unset |
| The file's shape | A JSON object whose `hooks` member maps an event name to an array of matcher groups | The same, in a JSON object that holds `hooks` and an optional `description` |
| A matcher group | `{ "matcher": <string>, "hooks": [<handler>] }`, the matcher optional | The same |
| A command handler | `{ "type": "command", "command": <string>, "timeout": <seconds>, "statusMessage": <string> }`, the last two optional | The same |
| How the command runs | The string goes to `sh -c` when the handler has no `args` | The string goes to `<shell> -c`, where `<shell>` is the account's login shell when that is Zsh, Bash, or `sh`, and otherwise the first of Bash and Zsh found, Zsh first on macOS (source; Bash observed) |
| A command for adding or removing a hook | None (observed: `claude --help`) | None (observed: `codex --help`) |
| Hooks from several files | All run; the same handler in two settings files runs once | All run; the same command in two files can run twice |
| A review before a hook runs | None stated for a hook in the user-level file | A new or changed hook is skipped until the operator reviews it, at startup or under `/hooks`; `codex exec` skips it without a message (observed) |
| Where an approval is kept | Not applicable | In `config.toml`, by the hook's position in its file (observed) |

The twelve events are the ones both agents name. What a matcher filters is each agent's own rule:

| Event | Claude Code filters | Codex filters |
| --- | --- | --- |
| `PreToolUse`, `PostToolUse`, `PermissionRequest` | The tool's name | The tool's name |
| `SessionStart` | How the session started: `startup`, `resume`, `clear`, `compact`, `fork` | The same values |
| `SessionEnd` | Why the session ended: `clear`, `resume`, `logout`, `prompt_input_exit`, `other` | Only `other` |
| `PreCompact`, `PostCompact` | What triggered compaction: `manual`, `auto` | The same values |
| `SubagentStart`, `SubagentStop` | The agent type | The subagent type |
| `Interrupt` | The source: `user`, `session`, `system` | Nothing; a matcher is ignored |
| `UserPromptSubmit`, `Stop` | Nothing; a matcher is ignored | Nothing; a matcher is ignored |

## Declaring agent hooks

- **A hook.** An [agent hook](../glossary.md#product-surface) names an event, the argument words to run, and optionally a matcher, a time limit, and a status message. `agentHooks` takes the list, and an application installs the plugin once.
- **The event.** One of the twelve names above, written as the agents write it. An event only one agent has is not in the type.
- **The matcher.** The plugin writes the matcher to both agents as the author gave it, and reads none of it. Its values are each agent's own, in the table above, so one matcher can filter differently in each. The type takes no matcher for `UserPromptSubmit` or `Stop`, which neither agent filters. A hook with no matcher runs at every occurrence of its event.
- **The command.** The command is [`host.program`](../core/host.md#host-facts)'s words followed by the hook's `run` words, the words that run this application again, joined by single spaces into one string, because both agents hand the string to a shell. Each word is written as it is when it is not empty and holds only ASCII letters, digits, `_`, `.`, `/`, `:`, and `-`, and otherwise in single quotes, each `'` written `'\''`, so a program under `/home/me/my tools` reads `'/home/me/my tools/notes' guide --hook`. For a bundle that Bun runs, those words include [two options](../core/host.md#how-bun-starts-a-bundle), so when a session starts in a project, Bun never runs that project's `preload` or loads its `.env` into the application: `/opt/bun --no-env-file '--config=/dev/null' /srv/notes/main.js guide --hook`. Each shell an agent hands the string to reads such a word as it was given.
- **What the command does.** The plugin adds the command to the agent's file and takes no part when an agent runs it. What the Command prints, and the JSON form an agent expects in answer at an event such as `PreToolUse`, are the author's, and each agent's own reference states them. At `SessionStart` both agents add what the command prints to standard output to the session's context.
- **The time limit.** `timeoutSeconds` is written as the handler's `timeout`, which both agents read in seconds. With none, each agent applies its own default.
- **The status message.** `statusMessage` is written as the handler's `statusMessage`, which each agent shows while the command runs.
- **An entry.** The plugin writes one matcher group, an [agent hook entry](../glossary.md#product-surface), for each distinct pair of event and matcher the list holds, in the order each pair first appears. The entry holds one handler for each hook of that pair, in list order, and a hook listed twice counts once. An entry is `{ "matcher": <matcher>, "hooks": [<handler>] }` with `matcher` left out when the hooks declare none, and a handler is `{ "type": "command", "command": <command>, "timeout": <timeoutSeconds>, "statusMessage": <statusMessage> }` with each of the last two left out when the hook declares none. Both agents receive the same entry.
- **No build fault.** The plugin declares no [Developer Diagnostic](../core/declaration-faults.md). The types state what a hook may hold.

## The Commands

`hooks`, `Manage this application's hooks in your coding agents.`, is a group with three children, each visible with no arguments:

- `install`, `Add this application's hooks to your coding agents.`, with the string option `--agent`, `The agent to add them to: claude or codex. Every agent found when left out.`, validated to `claude` or `codex`.
- `status`, `Report whether this application's hooks are in your coding agents' settings.`, with `--agent`, `The agent to report on: claude or codex. Every agent found when left out.`, validated the same way.
- `uninstall`, `Remove this application's hooks from your coding agents.`, with `--agent`, `The agent to remove them from: claude or codex. Every agent they were added to when left out.`, validated the same way.

An `--agent` value outside the set is core's usage error for that input, with exit 2. No child carries `mcpCommand`, so none is a tool. An application runs a child from its own code through an [invocation by name](../core/invocation.md#invocation-by-name), as an `init` Command that also adds the hooks does.

- **Agents.** `claude` and `codex`, in that order, which every child follows. Each agent has one directory and one file in it:

  | Agent | Directory | File |
  | --- | --- | --- |
  | `claude` | `<claude>`, which is `CLAUDE_CONFIG_DIR` when it is an absolute path, else `<home>/.claude` | `<claude>/settings.json` |
  | `codex` | `<codex>`, which is `CODEX_HOME` when it is an absolute path, else `<home>/.codex` | `<codex>/hooks.json` |

  `<home>` is `host.home`, and each variable is read from `host.env`. An agent is found when its directory exists. The plugin starts no agent program.
- **User level alone.** Every entry is at the agent's user level, so one install serves every directory the agent starts in, and no option names a scope. The plugin writes nothing into a repository.
- **Codex's other form.** Codex also reads a `[hooks]` table in `<codex>/config.toml`. The plugin reads and writes `hooks.json` alone. Codex loads both forms and warns at startup when one directory holds both, which an operator who keeps hooks in `config.toml` sees after an install.
- **The record.** Each agent's entries are recorded in the plugin's file for that agent in the installation record, `agent-hooks.claude.json` and `agent-hooks.codex.json`, through the module [Installed files](../core/installation-record.md#installed-files) defines, as [JSON entries](../core/installation-record.md#installed-files) at the path `hooks`, then the event's name. The module reads, adds, replaces, and removes an entry under its rules, which this page does not repeat.
- **Taking turns.** `install` and `uninstall` take the plugin's lock before they read the record and hold it until their last write, so two that overlap run one after the other, as [Taking turns](../core/installation-record.md#installed-files) states.

## Checks first

`install`, `status`, and `uninstall` check, in this order, before they write anything, and fail with a `FatalError` and exit 1 at the first that fails. `<command>` is the child's own words, such as `notes hooks install`.

- **Not on Windows.** On `win32`: `<command> works with claude and codex on Linux and macOS. Add the hook to your agent's settings yourself.` Loom ships no Windows code without Windows CI.
- **The program's path.** For `install`, a program path [outside UTF-8](../core/host.md#text-outside-utf-8), because an agent's file holds the command as text, which would name another file: `notes cannot write the command that starts it, because the path of its program, /opt/bin-\xFD/notes, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.` Each byte outside UTF-8 shows as `\xFF`, and a literal U+FFFD in the path is text that installs. `status` reads an entry that names such a path's text as `stale`.
- **The home folder.** Unless every agent the child may act on has its variable set to an absolute path: `notes cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.`
- **The record's directory.** `applicationDirectory('installation', name, host)`, which answering `{ variable }` fails: `notes cannot find its installation record because XDG_STATE_HOME is not an absolute path. Set XDG_STATE_HOME to an absolute path, then run the command again.`, naming the variable the lookup answers.
- **The record.** The plugin's file of every agent the child may act on, the one `--agent` names or both. One that is damaged or holds an unknown `format` fails with `<record> cannot be read, so notes will not change the entries it lists. Remove it, then run notes hooks install again.`, with `uninstall` in place of `install` for that child, and for `status` with `<record> cannot be read, so notes cannot tell which entries it added. Remove it, then run notes hooks install again.`
- **The agents.** For `install`, under [Install](#install).
- **Each agent's file.** For `install` and `status`, the file of every agent the child acts on, and each other file that agent's plugin's file records an entry in, under [The states](#the-states); for `uninstall`, each file an agent's plugin's file records an entry in, and no other. Each is checked before any is written, so a refusal changes no agent's file. The module's own failures apply to a path that cannot be reached, read, or written. Beyond them, a file the plugin cannot use fails with one of these, where `<purpose>` is `change its agent hooks` for `install` and `uninstall` and `report on its agent hooks` for `status`:

  | The file | The failure |
  | --- | --- |
  | Is a directory, a link to nothing, or another thing that is not a regular file | `<file> is not a file, so notes cannot <purpose>. Remove it, then run <command> again.` |
  | Is not UTF-8 | `<file> is not UTF-8, so notes cannot <purpose>. Save it as UTF-8, then run <command> again.` |
  | Is not valid JSON | `<file> is not valid JSON at line <line>, column <column>, so notes cannot <purpose>. Correct its syntax, then run <command> again.` |
  | Does not hold an object | `<file> does not hold a JSON object, so notes cannot <purpose>. Write its settings as one JSON object, then run <command> again.` |
  | Holds a `hooks` member that is not an object | `The hooks member of <file> is not a JSON object, so notes cannot <purpose>. Correct it, then run <command> again.` |
  | Holds, for an event the child reads, a member that is not an array | `The hooks.<event> member of <file> is not an array, so notes cannot <purpose>. Correct it, then run <command> again.` |

  The file is strict JSON, as each agent reads it: a comment, a trailing comma, and a file with no text are not valid JSON. Lines and columns count as the [configuration plugin](config.md#missing-and-broken-files) counts them. A file that does not exist passes, and so does a link whose file is gone when the child reads it for recorded entries alone: each of those entries reads as gone. An array item the plugin did not write is never judged, whatever it holds.

## The states

Each child reads an entry's state at one agent from three things: this version's entry, which the declaration above builds; the recorded entry, which that agent's plugin's file lists for the same file, event, and matcher, when it lists one and the operator did not add this version's first, as below; and the agent's file, as [The Commands](#the-commands) computes it for this run.

- **A recorded entry this version does not write.** A recorded entry whose event and matcher no declared hook has, whose file is not the agent's file as this run computes it, as after `CLAUDE_CONFIG_DIR` or `CODEX_HOME` changed, or which stands beside this version's entry that the operator added first, as below. The two files are compared by their real paths, each resolved through the nearest ancestor that exists, so a recorded file that the agent's file reaches through a symbolic link, or that reaches it through one, is the agent's file, and its entries are read and recorded there. It stands for no declared entry, so it has no state. Each child reads it in the file the record names, never in the agent's file, and `install` and `uninstall` treat it alike, under An entry this version does not write. The plugin's file holds one agent's entries for one file at a time, so an operator who keeps two directories for one agent has the hooks in the one `install` last ran for.

- **An entry the operator added first.** When the agent's file holds an item equal to a recorded entry and one equal to this version's entry for the same event and matcher, and the two differ, the operator added this version's by hand. That entry then reads as `current` with none recorded, and the recorded one is an entry this version does not write. So `install` removes the outdated hook and leaves the operator's as the only copy, and `uninstall` never removes it.
- **Equal.** Two entries are equal when their JSON values are: objects by their members whatever the order, arrays item by item, and numbers by value. Whitespace and the order of an object's members never make an entry differ.
- **A changed copy.** The file holds a changed copy of a recorded entry when the event's array holds no item equal to it, and holds a matcher group with the same matcher, or likewise none, one of whose handlers has a `command` that contains one of the recorded entry's commands, that contains this application's program, the words of `host.program` as The command writes them, or one of whose words, split at spaces and with each `'` and `"` taken out, is the name of the program's file or a path that ends with `/` and that name. For a recorded entry that stands for a declared one at `install` and `status`, a group equal to this version's entry is not a changed copy, because it is `current`; at `uninstall` it is one, because the hook is still there. The name is the last segment of the last word of `host.program`, `notes` for `/home/me/.local/bin/notes`. So the plugin still knows its entry after an operator puts words before or after the command, changes a word after the program, or writes the program's path another way, such as `$HOME/.local/bin/notes` or `"$HOME/.local/bin/notes"`. The plugin reads the command as text and never evaluates it.

| State | When, the first that applies |
| --- | --- |
| `modified` | An entry is recorded, and the file holds a changed copy of it. |
| `stale` | An entry is recorded, differs from this version's, and the file holds an item equal to it. |
| `current` | The file holds an item equal to this version's entry. |
| `missing` | Otherwise. |

So an operator who edits the entry, by changing its time limit or the words of its command, or by adding a handler to its group, makes it `modified`; an application that moved, or whose new version declares other words for the same event and matcher, makes it `stale`; and an operator who deletes the entry, changes its matcher, or rewrites its command to run another program, makes it `missing`.

## Install

- **Which agents.** With `--agent`, `install` acts on that agent, and one whose directory does not exist fails: `notes hooks install cannot add its hooks for codex, because /home/me/.codex does not exist. Install codex and start it once, or leave out --agent.` With no `--agent`, it acts on every agent found, in table order, and prints `Skipped codex, because /home/me/.codex does not exist.` through `out.info` for each other one; with none found, it fails: `notes hooks install found no agent to add its hooks to, because neither /home/me/.claude nor /home/me/.codex exists. Install claude or codex and start it once, then run notes hooks install again.` It never creates an agent's directory.
- **Each entry.** For each agent in table order, and each entry in declared order, `install` acts by the entry's state and reports one row:

  | State | What install does | `change` |
  | --- | --- | --- |
  | `missing` | Adds this version's entry as the last item of the event's array, and records it. | `added` |
  | `stale` | Replaces each item equal to the recorded entry with this version's, where it stands, and records it. | `replaced` |
  | `current`, with an entry recorded for that event and matcher | Writes nothing to the agent's file, and records this version's entry. | `unchanged` |
  | `current`, with none recorded | Writes nothing and records nothing, because the operator added the entry. | `found` |
  | `modified` | Writes nothing and keeps the recorded entry, because the operator changed it. | `kept` |

  An entry is added last, and no other item moves, because Codex keeps an approval by a hook's position in its file.
- **An entry this version does not write.** After an agent's declared entries, each recorded entry this version does not write, under [The states](#the-states), is dropped from the record and reported as `uninstall` reports it, in the file the record names: removed where that file holds an item equal to it, kept where it holds a changed copy, and gone otherwise. So an install after `CLAUDE_CONFIG_DIR` changed removes the entry from the old file and adds it to the new one, one row each.
- **A new file.** A file that does not exist is created with the entry, under the module's rules. The plugin creates `settings.json` or `hooks.json` and never the directory that holds it.
- **The lines after.** When any row of the run is `added` or `replaced` for `codex`, `install` prints `Codex runs a new or changed hook only after you review it. Start codex and open /hooks to review it.` through `out.info`. When any row of the run is `removed` for `codex`, it prints the line [Uninstall](#uninstall) prints for a removed Codex entry. When any row is `added` or `replaced`, it then prints `Start a new agent session to use it.` through `out.info`. The plugin does not read or write Codex's record of what the operator approved, so it cannot tell an approved hook from one that waits.
- **Any build.** `install` adds from a `source`, `development`, or `distributed` build alike, because an agent runs the command on demand. When the build is not `distributed`, it then prints `notes is a development build, so the hooks run it from this checkout. Run hooks install from an installed notes to add that one instead.` through `out.info`, with `a source build` for a source build. A source build's command is the runtime and the script alone, so a loader flag such as `--import tsx` is not passed on.
- **No update.** There is no `update` child, and a self-update refreshes nothing, because it replaces the binary at the path the entry names. A re-run of `install` replaces a `stale` entry.
- **Exit code.** `install` exits 0 whenever it produced a report, whatever the rows. The checks above, a cancelled run, and a write the module fails, such as [a file that changed](../core/installation-record.md#installed-files) while the run read it, fail it.

## Uninstall

- **Which agents.** `uninstall` acts on each agent whose plugin's file records an entry, a pending one included, in table order, or on the one `--agent` names. With none, it prints `notes hooks install added no hook to any agent, so there is nothing to remove.`, or `notes hooks install added no hook to codex, so there is nothing to remove.` under `--agent`, through `out.success`, reports no row, and exits 0. It reads each recorded entry in the file the record names, whatever the agent's file is now, and a recorded file that is gone reads each of its entries as gone.
- **Each entry.** For each recorded entry, in the record's order, `uninstall` removes each item of the event's array equal to it, in the file the record names, and reports `removed`; leaves a changed copy in place and reports `kept`; and reports `gone` when the file holds neither. It then deletes that agent's plugin's file, so a kept entry is no longer recorded and is the operator's. An entry the record does not list is never removed.
- **What stays.** `uninstall` removes items alone. An array it leaves empty, the `hooks` member, and the file all stay, because the plugin cannot tell which of them the operator made. Codex keeps its own record of an approval, which the plugin does not remove.
- **The line after.** Removing an item moves each item after it in the same array, and Codex keeps an approval by a hook's position. So when any row of the run is `removed` for `codex`, `uninstall` prints `Codex keeps an approval by a hook's place in its file, so a hook listed after the one removed may need your review again. Start codex and open /hooks to check.` through `out.info`.
- **Exit code.** `uninstall` exits 0 whenever it produced a report, whatever the rows.

## Status

`status` reports each declared entry at each agent it acts on as one result row, and changes nothing: no agent's file, no record, and no leftover removed. It reads a `pending` plugin's file as recovery would resolve it, without writing it.

- **Which agents.** With `--agent`, that agent. With none, every agent found and every agent whose plugin's file records an entry, in table order, and it prints `Skipped codex, because /home/me/.codex does not exist.` through `out.info` for each other one. An agent it acts on whose directory does not exist reports each entry as `missing`.
- **The row.** One `AgentHookStatus` per agent and entry, in table order and then declared order, through `out.results`: `agent`; `event`; `matcher`, absent when the entry has none; `commands`, each handler's command as this version writes it; `state`; `file`, the agent's file as configured, before any link is resolved; and `notes`, below. An application that declares no hook reports no row.
- **The notes.** Each note names the row's own agent, so its step never acts on the other one, `codex` in the sentences below:
  - `missing` has `Run notes hooks install --agent codex to add it.`
  - `stale` has `Run notes hooks install --agent codex to bring it up to date.`
  - `modified` has `It changed since notes hooks install added it, so notes hooks install will leave it as it is. Remove it from the file, then run notes hooks install --agent codex to add this version's.`
  - `current` with no entry recorded has `notes hooks install did not add it, so notes hooks uninstall will leave it in place.`
  - Every `codex` row that is not `missing` then has `Codex runs a new or changed hook only after you review it. If this one has not run, start codex and open /hooks to review it.`
- **An entry this version does not write.** After the rows, `status` prints one line through `out.info` for each recorded entry this version does not write that the file the record names still holds, in table order and then the record's order. The line writes `an` before `Interrupt` and `a` before every other event. One the file holds an equal item for prints `notes hooks install added a SessionEnd hook to /home/me/.claude/settings.json that this version does not write. Run notes hooks install --agent claude to remove it.`, and one the file holds a changed copy of prints `notes hooks install added a SessionEnd hook to /home/me/.claude/settings.json that this version does not write, and it changed since, so notes hooks install will leave it in place. Remove it from the file yourself.` One the file no longer holds prints nothing.
- **What it does not report.** `status` reports what is in the file. It does not report whether the agent will run the hook: an agent can hold a hook back, for a folder it does not trust, a setting or a policy that turns hooks off, or, in Codex, a review the operator has not made.
- **Exit code.** `status` exits 0 whenever it produced a report, whatever the states.

## Output

- **The views.** `status` declares `rows<AgentHookStatus>`, and `install` and `uninstall` declare `rows<AgentHookChange>`, each with the views `text`, its default, a row view, and `json: json()` from the [formatter](format.md), so an installed formatter selects either and adds `jsonl`. Every member is present in every row except `matcher`. The `text` view of `status` is the declared row view `agentHookStatus`, identity `@loomcli/plugins/agent-hooks/status`.
- **A change row.** One `AgentHookChange` per agent and entry the run acted on, in the order the run acted: `agent`; `event`; `matcher`, absent when the entry has none; `commands`, each handler's command as this version writes it for `added`, `replaced`, `unchanged`, and `found`, and as the recorded entry holds it for `kept`, `removed`, and `gone`; `file`, the file the run read or changed for the entry, which is the file the record names for a recorded entry this version does not write; and `change`.
- **An entry's name.** `<entry>` is the event's name, followed by a space and the matcher in parentheses when the entry has one: `SessionStart (startup)`.
- **The status view.** One block per row, a blank line before each block but the first: the line `<entry> for <agent>: <state>`, then two-space-indented rows, `file` and the file's path, `command` and each command, one row each, and `note` and each note, one row each, the names padded to the longest name in the block plus two spaces.
- **Replacing the status view.** An application replaces `agentHookStatus` with `override`, under [Views](../core/views.md). The replacement is a [row view](../core/results.md#row-views): `row: (row, index, context) => string`, with optional `head` and `tail`. A row's `notes` are English, as they are in its JSON, so a replacement prints them through [`localizedText`](../core/localization.md#translated-text-in-a-views-data). One that reads `row.notes` directly prints English in every locale, and nothing warns about it. `@loomcli/plugins/agent-hooks/views` exports `agentHookStatus` with `AgentHookStatus` and the types it names, `AgentHookAgent`, `AgentHookEvent`, and `AgentHookState`.

  ```ts
  import { escapeControlCharacters, localizedText, override } from '@loomcli/core';
  import { agentHookStatus } from '@loomcli/plugins/agent-hooks/views';

  export const briefHooks = override(agentHookStatus, {
    row: (row, _index, context) =>
      [`${row.event} for ${row.agent}: ${row.state}`, ...localizedText(row, 'notes', context)]
        .map((line) => `${context.style.escape(escapeControlCharacters(line))}\n`)
        .join(''),
  });
  ```
- **The install and uninstall view.** One line per row, by its `change`:

  | `change` | The line |
  | --- | --- |
  | `added` | `Added the <entry> hook to <file> for <agent>.` |
  | `replaced` | `Updated the <entry> hook in <file> for <agent>.` |
  | `unchanged` | `The <entry> hook in <file> is unchanged.` |
  | `found` | `<file> already holds the <entry> hook, which notes hooks install did not add, so it is left as it is.` |
  | `kept`, from `install` | `The <entry> hook in <file> changed since notes hooks install added it, so it is left as it is. Remove it from the file, then run notes hooks install again to add this version's.` |
  | `removed` | `Removed the <entry> hook from <file>.` |
  | `kept`, from `uninstall` or for an entry this version does not write | `The <entry> hook in <file> changed since notes hooks install added it, so it was left in place. Remove it from the file yourself.` |
  | `gone` | `<file> no longer holds the <entry> hook.` |
- **Text.** Every path, matcher, command, and status message a line repeats passes through [`escapeControlCharacters`](../core/styles.md#strings-and-composition), and no style applies. The rows reach stdout, and the `Skipped`, Codex, session, and build lines, and the line of a command that [waits its turn](../core/installation-record.md#installed-files), reach stderr through their lanes. Every refusal and check failure above is a `FatalError` that exits 1.
- **The log.** Each write of an agent's file and of the plugin's file is one [change event](../core/logging.md#change-events), `File written.`, and `uninstall`'s removal of the plugin's file is one `File removed.`, as every first-party plugin records them.
