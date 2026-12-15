---
type: adr
title: ADR-0235 - Middleware can read supplied options on an unknown command
description: Middleware can ask for any supplied global or its own attached option on an unknown command. Core validates it on first read and keeps the original arguments for takeover.
status: proposed
binds: all
created: 2026-12-15
modified: 2026-12-15
---

# ADR-0235 - Middleware can read supplied options on an unknown command

## Context

An operator asking for JSON needs the same error encoding when a command name is wrong or an application alias fails to expand. A formatter cannot rely on a routed request in either case. An external program may own the same words and must still receive them intact. Running every validator before takeover could perform unrelated work, including file access.

## Decision

Supersede the prohibition on reading and validating options in [ADR-0192](0192-core-holds-an-unknown-command-for-the-chain-and-a-plugin-runs-an-external-command-from-path.md) for one [middleware operation](../core/middleware.md#options-on-an-unknown-command). On an unknown command in argv, core retains the options routing read and recognizes further declared options up to the first bare `--` against the last Command reached. Parent spellings bind as usual. It keeps the unknown word, path and original tail intact. No new command routes, argument binds, unknown-option hook runs, source fills an input or option activates middleware.

An always-active middleware can ask for a supplied global from any declarer, or a local option its own plugin attached to that Command. This narrows the rule on middleware reads under a held fault in [ADR-0028](0028-plugins-run-code-at-lifecycle-hooks-and-middleware-reads-the-request.md). A read validates just that option and caches the outcome for the run. Omitted, faulted or rejected options give no value. A validator failure never replaces the held error. A successful takeover keeps its own outcome. This read narrows the argv equivalence of [ADR-0059](0059-a-command-runs-by-name-through-invoke.md). Invocation by name still stops before lowering, so the read returns no value there.

This narrows [ADR-0064](0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md) for a failure with no routed result. The formatter can assign a media type on an unknown command just as on a group. A valid machine format selects its single error line, and an invalid format leaves the original failure in text.

## Status

Proposed. The release that ships the middleware operation accepts this record.
