---
type: adr
title: ADR-0233 - An MCP tool call renders what its Command prints, and a Command may name another view for MCP
description: A tool call passes no view unless its Command names one, so it renders what the Command prints in a captured run, its piped view, and carries structuredContent only when that view declares application/json. mcpCommand's view names another view for MCP alone, and a name the Command's result does not declare fails every build.
status: proposed
binds: all
created: 2026-12-15
modified: 2026-12-15
---

# ADR-0233 - An MCP tool call renders what its Command prints, and a Command may name another view for MCP

## Context

[ADR-0063](0063-the-mcp-plugin-serves-opted-in-commands-as-tools.md) has a tool call select the first view, in record order, whose [media type](../core/results.md#media-types) is `application/json`, and send its output as text and, parsed, as `structuredContent`. [ADR-0226](0226-a-result-may-name-a-piped-view-that-renders-when-stdout-is-not-a-terminal.md) kept that choice when it gave a result a piped view. Under the [formatter](../plugins/format.md), every Command with a result has a `json` view, so in practice every tool call answers JSON, whatever the Command prints for a script or an agent reading its stdout.

An application whose Commands print a short records view for every reader cannot give that view to an agent that reaches it through MCP. Claude Code hands the model a result's `structuredContent` where it is present, so the agent reads the JSON of every field, null ones included, where the same read from the command line is a short page. Mimir's `overview` reads about 12 KB this way, and agents leave the MCP server for the command line.

A tool call is a [captured run](../glossary.md#output), whose stdout is not a terminal. ADR-0226 already decides what a Command prints when stdout is not a terminal and nothing selects another view: its piped view, which is its default when it names none.

## Decision

- **A call prints what the Command prints.** A tool call on a Command whose `mcpCommand` value names no view passes no `view` to `invoke`, so the call renders the Command's piped view under ADR-0226's order. The plugin no longer prefers a view because it declares `application/json`.
- **A Command may name another view for MCP.** `mcpCommand` takes an optional `view`, the name of a view the Command's result declares, which every call on that tool passes to `invoke` as its starting view. In TypeScript it is `mcpCommand({ view: 'json' })`, and in Rust `McpCommandFacts::new().view("json")`. The setting is the tool's alone: help, the manifest, a command-line run, and `invoke` outside MCP are unchanged. No application-wide setting exists, because views are named per Command and a Command's own output is the honest default.
- **Structured content follows the call's view.** The call's view is the `mcpCommand` value's `view`, else the result's piped view, as `ResultNode` publishes it. A completed call carries `structuredContent`, the output parsed as JSON, only when that view declares `application/json` and the output parses; otherwise the result is its text alone. A middleware that assigns another view still takes precedence under ADR-0226; the plugin judges `structuredContent` by the call's view all the same, and an output that does not parse is sent as text alone. A Command with no result answers text alone, as today.
- **A failed call is unchanged.** Its `structuredContent` is `{ exitCode, failure }`, and its text is the failure view's text, which `invoke` never encodes under [ADR-0064](0064-a-failure-class-declares-a-failure-code-and-a-plugin-encodes-the-failure-form-by-media-type.md). The [failure view context](../core/failure-views.md#failure-view-context)'s `view` and `mediaType` follow ADR-0226's order for a failure: a middleware's assigned name, else the `mcpCommand` view when one is named, else the declared default.
- **A name the Command does not declare fails every build.** The plugin's `onGraphBuilt` hook, under [ADR-0060](0060-ongraphbuilt-judges-the-built-graph-and-never-contributes.md), throws `@loomcli/plugins/mcp/tool-view-not-declared` for an opted-in Command whose `mcpCommand` value names a view its result does not declare, or that names a view and declares no result. The hook reads the built graph, after every plugin hook has added its views, so a view such as the formatter's `json` is judged where it ends up. The check joins the plugin's other tool faults, which reject a tool that cannot be served before any client calls it.
- **Trimming stays with the view.** What a view writes is its own. An author who wants smaller structured content shapes the JSON view's data, with `json({ map })` in TypeScript or `json_mapped(map)` in Rust, or in the action.

## Considered options

- **An application-wide view on `mcp()`.** Rejected by the owner's ruling. A view name is a Command's own, so one name would reach Commands that do not declare it, and the Command's own output is already the default.
- **Keep the first JSON view as the default and add only the per-Command setting.** Rejected by the owner's ruling. A tool would answer a view the Command does not print to any other reader unless its author opted out, Command by Command.
- **Check an undeclared name only when a call renders it.** Rejected. ADR-0226 adds no build check for a piped name under principles 1 and 8, because the author's first test by name renders the piped view. A tool's view is rendered by no command-line run and no test the author writes against the Command, only by an MCP client, so a wrong name would first fail in an agent's hands. The MCP hook reads the final graph, after every plugin hook has added its views, so it judges the name exactly, and a fault at build meets the author before any client calls the tool.

## Consequences

This is a breaking change for an application whose tool Commands print a view other than JSON off a terminal. A tool on such a Command, which answered JSON with `structuredContent` before, now answers the Command's piped view, and carries `structuredContent` only when that view declares `application/json`. An author who wants the earlier answer names a JSON piped view in `views()`, which also changes what a pipe receives, or names `view: 'json'` in `mcpCommand`, which changes the tool alone. The change fragments state both.

The shared conformance cases whose tool Commands print another view off a terminal change in both languages.

This narrows [ADR-0063](0063-the-mcp-plugin-serves-opted-in-commands-as-tools.md)'s **A call is an invocation by name**, its **Opt-in through an extension**, which gains `view`, and its list of build faults, and [ADR-0226](0226-a-result-may-name-a-piped-view-that-renders-when-stdout-is-not-a-terminal.md)'s **MCP keeps its choice**. Both carry dated entries.

## Status

Proposed. The release PR that ships the implementation moves this record to accepted.

## Changelog

- 2026-12-15: Proposed with the contract.
