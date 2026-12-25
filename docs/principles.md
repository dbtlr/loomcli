---
description: Eight principles for designing, testing and reviewing Loom in every language.
binds: all
---

# Principles

An author defines a typed command-line application once. A person can discover it at a terminal, an agent can use it on first encounter, a script can consume its results, and another application can call it directly. Loom supplies the tools to build and ship it, too.

These principles guide every [implementation](glossary.md#implementations) and take precedence over the references. The [architecture](core/architecture.md) explains how the parts fit together. [TypeScript](../typescript/docs/principles.md) and [Rust](../rust/docs/principles.md) apply the same principles in their own ecosystems.

## 1. Loom owns what it ships. The author owns what they write

Loom takes on recurring work across applications, from parsing and rendering through building, cutting a changelog, installing and updating. When applications repeat that work, it belongs in the toolkit. One [toolchain](toolchain/README.md) serves every language. Each repository decides how to approve and publish its releases.

Trust the author's code. An author decides how long an action runs, how it recovers from a failure and when to use the underlying runtime directly. A terminal application may run all day. Its operator still expects Ctrl-C to work promptly. Loom owns [shutdown](core/signals.md), and has no basis for imposing a timeout on the action.

A mistake in an action, validator, view, hook, translator or declared default takes the ordinary failure path. Avoid adding guards, limits, freezes or special recovery for values only author code creates.

## 2. The operator's experience is the product

Design for both kinds of [operator](glossary.md#people). Fit output to the screen at the moment it is drawn. Give an agent enough information to construct a valid call without learning by failed attempts. Keep results usable in a pipeline while progress and warnings are visible.

[Parity](core/architecture.md#what-implementations-share) means preserving what people and agents can do and what authors get out of the box. Make each authoring API idiomatic. Distinguish a limit of the language from a limit of a library we chose.

## 3. Forgiving, and helpful when it counts

Accept familiar usage and relax restrictions where possible. Give operators a way to resolve ambiguity without guessing their intent. A file can really be called `completion`. An operator should still be able to [pass that name](core/commands.md#global-consumption-and-routing) after installing a Command called `completion`.

Say what went wrong and how to proceed, in a [failure](core/failures.md) for the operator or a [Developer Diagnostic](core/declaration-faults.md) for the author. Treat rejected input as potentially private. Give programs structured facts so a better sentence or a translation cannot break a caller.

## 4. Defaults, not handcuffs

Authors can skip, replace or work around defaults. Core installs no plugins. First-party plugins use the same [public contract](core/plugin-contract.md) as anyone else. If help needs a private privilege, ask what an author writing a replacement would need.

When the right answer depends on how an application works, the author decides. Where the choices are known, offer them as a setting, with Loom's choice as the default. Where they are open, offer a hook that receives the facts Loom has gathered. Loom refuses only what it cannot do safely or correctly itself, and a risk the author may accept is a fact to report.

Constrain a declaration only when a projection needs that constraint to work. Name the projection and the affected Command. An MCP tool name limit gives core no reason to cap how deeply Commands nest.

## 5. One system per concept

Typed declarations compose into one immutable command graph. Execution and every projection read it. A shared fact belongs where each reader can use it independently. Projections describe what the application accepts and produces, keeping authoring history private.

Use one name and one mechanism for each concept. A Command supplied by a plugin is an ordinary Command. Offer one operation per job when the language can derive the types from the key.

## 6. Standards before inventions

Follow established command-line standards such as getopt, no-color.org, sysexits, Cobra's completion protocol, MCP and OpenTelemetry log shapes. Follow the standards of each language so authors can bring their existing tools. Explain departures and their reasons in the relevant reference.

## 7. Guide with types, then lint, then diagnostics

Use types first. For mistakes beyond the type system, use the language's compiler and linter so authors get feedback in the editor and CI. Reserve development diagnostics for plausible mistakes that only the assembled application reveals, such as two plugins claiming the same spelling. Leave deliberate bypasses of the type system to the runtime.

## 8. Depth follows reach

[Reach](glossary.md#people) determines how far to specify, test and review a behavior.

| Who can cause it? | How far to go |
| --- | --- |
| An operator through something Loom ships | Cover it in full, including a hidden spelling. Fix a defect even if a reference describes it. |
| Only the author's code | At most one test shows the ordinary failure path. |
| Only a construction invented to break the code | No rule, test or finding. |

Judge plausibility by real command lines and hand-written configuration. Prove behavior through the public API. Assert exact bytes where the bytes are the product, as in operator output. [Judging review findings](../AGENTS.md#judging-review-findings) applies principles 1 and 8.
