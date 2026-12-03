---
type: adr
title: ADR-0220 - A relative ceiling resolves against the run's working directory
description: The configuration plugin's project walk resolves a relative ceiling against host.cwd, the working directory core read from the run's process handle, which is where the walk starts. A handle that names both a working directory and a relative ceiling therefore bounds the walk under its own working directory, and no implementation reads the real process's working directory to place the ceiling. An absolute ceiling, a handle with no ceiling, and a real run are unchanged. It amends ADR-0153's sentence that a relative ceiling resolves against the process's working directory.
status: proposed
created: 2026-12-03
modified: 2026-12-03
---

# ADR-0220 - A relative ceiling resolves against the run's working directory

## Context

[ADR-0153](0153-a-process-handle-may-name-a-ceiling-the-configuration-walk-never-looks-above-and-a-mock-names-its-working-directory.md) gives a process handle an optional ceiling, a directory the configuration plugin's project walk never looks above. Its clause **The walk never looks above it.** ends: "The ceiling compares lexically, as `node:path` resolves it, like every other path of the walk, so a relative ceiling resolves against the process's working directory."

The walk's other paths do not resolve that way. The walk starts at `host.cwd`, the working directory core read from the run's handle, or at the directory option's value resolved against it. The reference resolved a relative ceiling with `node:path` alone, which reads the real process's working directory. On the real process the two directories are one. On a handle that names a working directory of its own, such as a [mock](../libs/testing.md#mockprocess), they differ: the walk started under the handle's directory and was bounded under the real process's. A mock with the working directory `/work/sandbox/app/src` and the ceiling `..` then had its ceiling placed above the directory the test process ran in, so where the walk looked depended on where the test ran, and not on the directories the test named.

That read also goes around the handle. Under [ADR-0107](0107-a-run-reads-the-process-through-one-process-handle.md) a run reads every process fact from its handle, and the real process's working directory is such a fact.

The Rust implementation resolved a relative ceiling against the working directory it captured from the handle, and recorded the difference from the reference as a deviation.

## Decision

- **A relative ceiling resolves against `host.cwd`.** The project walk resolves a relative `host.ceiling` against `host.cwd`, lexically, as it resolves the directory option's value. An absolute ceiling is used as given. With the working directory `/work/sandbox/app/src`, the ceiling `..` is `/work/sandbox/app`, on a mock and on the real process alike.
- **The directory option does not move it.** The directory option's value replaces the walk's start and leaves `host.cwd` as it was, so a relative ceiling resolves against `host.cwd` whatever start the option names.
- **The host keeps the ceiling as given.** Core copies the handle's ceiling into `host.ceiling` unchanged, as ADR-0153 states, and the walk resolves it. Code that reads `host.ceiling` reads the path the handle named.
- **Every implementation.** The rule binds each implementation of Loom. No implementation reads the real process's working directory to place a ceiling.

The amendment: in ADR-0153's clause **The walk never looks above it.**, the conclusion that a relative ceiling resolves against the process's working directory now reads that it resolves against `host.cwd`. Every other rule of ADR-0153 stands, including the mock's default ceiling at its working directory.

## Considered options

- **Keeping ADR-0153's rule in every implementation.** Rejected. Each implementation would read the real process's working directory behind its handle, and a test's walk would depend on the directory the test process runs in.
- **Refusing a relative ceiling.** Rejected. It breaks every handle that names one, to avoid a rule that is one resolve call.
- **Resolving the ceiling when core copies it into the host.** Rejected. `host.ceiling` would stop being the path the handle named, which changes a member authors can read, and the walk already resolves each of its other paths itself.

## Consequences

A real run is unchanged, because its handle's working directory is the process's. A handle with an absolute ceiling or with none is unchanged, which covers a mock's default. A handle that names a working directory other than the process's and a relative ceiling now bounds the walk under its own working directory. A test that relied on the old placement reads different directories with no compile error, so the change fragment is breaking and carries the migration: name the ceiling as an absolute path. [Host](../core/host.md#the-process-handle) states the rule. The Rust implementation's deviation row is removed.

## Status

Proposed. It moves to accepted in the release PR of the release that ships it.

## Changelog

- 2026-12-03: Proposed for the resolution of a relative ceiling (LM-708). It amends ADR-0153's sentence that a relative ceiling resolves against the process's working directory. ADR-0153 carries a dated entry.
