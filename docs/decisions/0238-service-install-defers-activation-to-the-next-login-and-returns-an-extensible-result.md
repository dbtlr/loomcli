---
type: adr
title: ADR-0238 - Service install defers activation to the next login and returns an extensible result
description: On launchd, install, start, and restart first read the user's gui/<uid> domain under the five-second read limit. When it exits 112, 113, or 125, there is no login session. Install then writes and records the agent as before, skips enable, unload, bootstrap, and the start window, and succeeds with activation at-login. start and restart fail with a plain sentence. stop, uninstall, and status read 112 and 125 as not loaded. install sends a typed ServiceInstall result through a declared text view that an application can override, and an optional installed callback merges the author's own members into it. The final install line moves from stderr to stdout.
status: proposed
binds: all
created: 2026-12-17
modified: 2026-12-17
---

# ADR-0238 - Service install defers activation to the next login and returns an extensible result

## Context

[ADR-0074](0074-the-service-plugin-supervises-one-user-unit-per-application-through-the-installation-record.md) installs a launchd agent by writing its plist, then running `launchctl enable`, `bootout`, and `bootstrap` in the user's `gui/<uid>` domain. That domain exists only while the user has a desktop session. An account reached over SSH, or a machine that has not logged in since boot, has none. On macOS 15, `launchctl print gui/<uid>` and `launchctl enable gui/<uid>/<label>` then exit 125, `Domain does not support specified action`. A uid with no desktop session that never logged in, or one with no account, exits 112, `Could not find domain for user`, on macOS 15 and on macOS 27. Earlier releases answered 113. Install writes and records the plist, then fails at `enable`, although launchd loads every agent in `~/Library/LaunchAgents` at the next login and the agent's `RunAtLoad` starts it then. Status's session note reads only 113, so it never fires on a current macOS. `bootout`'s unloaded codes omit 112 and 125, so `stop` and `uninstall` fail too. An application that installs its agent over SSH works around this by matching the text of Loom's `enable` failure.

`install` also reports only a sentence on stderr, `Started <label> (pid <pid>).` A script or an agent that runs it cannot read what happened, and an author cannot add what the application knows, such as the address it listens on.

## Decision

- **A session check before activation.** On launchd, `install`, `start`, and `restart` read `launchctl print gui/<uid>` under the five-second read limit of [ADR-0126](0126-service-status-bounds-each-manager-read-at-five-seconds-and-reports-an-unknown-state-when-one-runs-out.md) before any call that activates the agent. Exit 0 means a login session. Exit 112, 113, or 125 means none. Any other answer fails the child with exit 1 and the sentence the plugin gives for that answer today: a missing program, an unnamed exit code, or a read that ran out. For `install`, the check runs after every check, write, and record step, and after the stop of an earlier unit, so it changes none of them.
- **Install defers activation without a session.** With no session, `install` skips `enable`, the unload, `bootstrap`, and the start window of [ADR-0225](0225-service-starts-and-status-check-verify-a-stable-process.md), and succeeds with exit 0 and the activation `at-login`. launchd loads the plist at the next login, and `RunAtLoad` starts it. With a session, `install` makes the calls ADR-0074 and ADR-0225 state, and its activation is `started`. One limit stands. An agent that was disabled earlier stays disabled at login, because `enable` needs the session.
- **No session elsewhere.** `start` and `restart` with no session fail with exit 1 and `<label> cannot start because there is no login session. Log in to start it.`, with `restart` in place of `start` for that child. They run no other call. On launchd, `bootout` treats 112 and 125 as not loaded, like 3 and 113, and so do the loaded check and the unload wait. So `stop`, `uninstall`, and an install that retires an earlier unit work with no session. Status reads a `print gui/<uid>/<label>` that exits 112 or 125 as `not loaded`. Its session note fires for a domain read that exits 112, 113, or 125.
- **The session is a fact.** `ServiceState` gains `session?: { loggedIn: boolean; lingering?: boolean }`, after `lastExitCode`. On launchd, `loggedIn` is whether the domain read exited 0. On systemd, the session read becomes `loginctl show-user <uid> --property=State,Linger`. `loggedIn` is a `State` of `active` or `online`, and `lingering` is a `Linger` of `yes` or `no`. The member is absent when the session read gave no answer it names, or when the unit is not installed. Status's summary for an installed launchd agent that is not loaded, with no session, is `not loaded, starts at next login`.
- **Install returns a typed result.** `install` declares the result `ServiceInstall`, with the members `label`, `unit`, `manager` (`systemd` or `launchd`), `written` (whether this run wrote the unit), `activation` (`started` or `at-login`), `running`, `pid` when known, `session` when known, `notes`, `output` and `logs` as status reads them, and `statusCommand`, the command that reports on the service. Its views are `text`, the default, and `json` from the [formatter](../plugins/format.md), as status declares them. The `Wrote`, `is unchanged`, `Removed`, and `Kept` lines stay on stderr. A start that fails its window stays a `FatalError` that sends no result. The `Started` line that `install` printed on stderr is gone: its facts are in the result on stdout.
- **The text view is declared.** `install`'s `text` view is the declared view `serviceInstall`, identity `@loomcli/plugins/service/install`, exported from `@loomcli/plugins/service/views`. Under [ADR-0237](0237-a-declared-view-in-a-results-views-resolves-through-the-applications-overrides.md), an application replaces it with `override(serviceInstall, …)`. Loom's view is the default. It prints a headline, `Installed <label> and started it (pid <pid>).` or `Installed <label>. It starts at the next login.`, then the rows `unit`, `output`, `log`, `note`, each scalar member the author added, and `next`.
- **The author extends the result.** An optional `installed` setting receives `{ result, host, invoke, log, signal }` once Loom has built the result, under either activation, and returns an object. Loom merges it one level deep. Loom's members come first in their declared order, then the author's keys in their own order. Every member name `ServiceInstall` declares is reserved even where Loom omits the member, such as `pid` for an agent waiting for login. The setting's type makes a reserved key a compile error, and at run time Loom's value wins and a reserved key the author returns is dropped. A string, number, or boolean member prints as a text row of Loom's view. An object or an array appears in JSON alone. A callback that throws or rejects takes the ordinary failure path. The unit stays installed, and the stderr lines already printed stand.

## Considered options

- **Leave install failing and let the operator log in first.** Rejected. A server-class Mac reached over SSH has no desktop session to log in to while it is being set up, and the plist Loom already wrote is everything launchd needs at the next login.
- **Install into the `user/<uid>` domain when `gui/<uid>` is missing.** Rejected. An agent loaded there runs outside the login session, without the session's keychain and services. It also leaves a second loaded copy once the user logs in.
- **Treat only 125 as no session.** Rejected. 112 is what macOS 27 answers for an account with no session, and 113 is what earlier releases answered. Reading all three keeps one rule across releases.
- **Extras through a probe-style list of rows.** Rejected. Rows reach the text view alone. An author's members belong in the JSON too, where an agent reads them.
- **A result type generic over the author's members.** Rejected. A declared view is one module-level value, so its data type cannot vary per application. The extras read as `unknown` in a replacement view, and the author who wrote them narrows them there.

## Consequences

An application can install its agent over SSH, and a script reads `activation` to tell a started service from one that waits for login. Install's final line moves from stderr to stdout, so a script that read it from stderr reads stdout instead. With a formatter installed, `--format json` gives the whole record. An install on launchd makes one more bounded call before it activates the agent, and so do `start` and `restart`.

[The service plugin](../plugins/service.md) states the contract. This record narrows ADR-0074's **Linger stays the operator's.** bullet, its launchd install steps, and its statement that only `status` writes stdout. It narrows ADR-0225's rule that every `install` runs the start window to an install with a session, and ADR-0126's bounded reads to include the domain read before activation. The rest of those records stands. Each carries a dated entry.

## Status

Proposed. It moves to accepted in the release PR of the release that ships it.

## Changelog

- 2026-12-17: Proposed for installing a launchd agent without a login session and a typed install result (LM-784, requested from handspike as LM-s120). It narrows ADR-0074, ADR-0126, and ADR-0225, which carry dated entries.
