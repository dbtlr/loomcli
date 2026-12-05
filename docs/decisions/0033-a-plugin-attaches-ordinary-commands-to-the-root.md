---
type: adr
title: ADR-0033 - A plugin attaches ordinary Commands to the root
description: A plugin definition may list Commands, which attach to the root in installation order before the application's own Commands. A plugin Command is an ordinary Command attached from a different point, so every Command rule applies to it unchanged and no projection or invocation stage treats it differently.
status: accepted
binds: all
created: 2026-09-25
modified: 2026-11-16
---

# ADR-0033 - A plugin attaches ordinary Commands to the root

## Context

Some capabilities are Commands by nature: printing a shell completion script, or showing the resolved configuration. Today a plugin cannot add one. `onCommandAttach` publishes no `command()` call, because a hook that changed the graph's shape would change what an action was compiled against, and the plugin definition has no other way to reach the graph. The workaround is an option that takes over the run, such as `--completion bash`, which is the wrong shape for an operation with its own inputs and subcommands.

## Decision

- **The attachment point.** A plugin definition may declare `commands`, a list of the same Command values an application builds with `new Command(name)`. At graph build, core attaches each installed plugin's Commands to the root, in plugin installation order and in list order within a plugin, before the application's own Commands.
- **An ordinary Command.** Once attached, a plugin Command is a child of the root like any other. Every Command rule applies unchanged: naming, aliases, collisions, the one-parent rule, the arguments-beside-children rule, hidden and deprecated, routing, validation, and the input-source stage. Help, `inspect()`, the manifest, and every lifecycle hook read it as they read any Command, and nothing in the graph records which plugin attached it. Its action receives what every action receives and runs only when its Command runs.
- **No rename or removal.** The application cannot rename or remove a plugin Command. An application that does not want it does not install the plugin, or forks it.
- **Collisions are build errors.** A plugin Command whose name or alias repeats another root child's, from the application or from another plugin, fails the build under the existing sibling rules. Nothing shadows silently.

## Considered options

- **A `command()` call on the attached Command a hook receives.** Rejected. ADR-0028 withholds every call that changes the graph's shape from a hook, and a hook runs once per Command, so a plugin would attach from code that branches on which Command it received where a plain declaration states the same fact.
- **Attachment anywhere in the tree, or under a plugin namespace.** Rejected. The root is the one point every application has, and a namespace such as `plugins completion` names the mechanism rather than the capability.
- **Plugin-specific handling in the projections, such as a separate help section or a lazy action loader.** Rejected. A plugin Command that behaves differently from an application's is a second kind of Command that every projection must learn. An action is already lazy: it runs only when its Command runs.
- **Letting the application rename or remove a plugin Command.** Deferred. The application's remedy is not to install the plugin, and a rename would let one application's help, manifest, and completion disagree with the plugin's documentation.

## Consequences

`PluginDefinition` gains `commands`, and the plugin build rules gain the two shape rules its other lists carry. An application whose root declares arguments cannot install a plugin that brings Commands, because the root would then hold arguments beside children; the existing build error names the root and the plugin Command. The list's type requires no globals, so a plugin builds its Commands in its own compilation, where no Application's `Register` augmentation adds them. Plugin Commands precede the application's Commands in authoring order, so they lead the root help page's command rows and the manifest's children. ADR-0013 lists Commands among the contribution kinds by a dated entry: a plugin Command composes by the collision rule, never first-in-wins.

## Status

Accepted 2026-09-25 with the implementation. Core reads each plugin's `commands` list at plugin build, rejects a value that is not an array and an entry that is not a Command, and attaches the Commands to the root ahead of the application's own, where every existing Command rule reads them. The private `@loom/doctor` plugin attaches `doctor` to jsonkit's root, and the acceptance in [Plugin Commands](../core/plugin-contract.md#plugin-commands) passes under Node and Bun.

## Changelog

- 2026-09-25: Accepted with the implementation.
- 2026-09-25: [ADR-0034](0034-a-declaration-fault-throws-at-the-earliest-point-that-knows-it.md), proposed, moves the attachment point and the collision check from graph build to Application construction. The constructor attaches each installed plugin's Commands to the root in the same order, ahead of the application's own, so a collision between two plugins throws from the constructor and one with the application's own Command throws from the `command()` call that attaches it. A root that declares arguments beside plugin Commands throws from its `argument()` call. Every Command rule still applies unchanged. It binds when that record is accepted.
- 2026-09-25: ADR-0034 is accepted. The entry above binds as written.
- 2026-09-26: [ADR-0041](0041-every-action-reads-the-frozen-graph-and-its-routed-command.md), proposed, widens what every action receives with `graph` and `command`, the frozen graph and routed node a middleware reads. The rule above that a plugin Command's action receives what every action receives is unchanged, so a plugin Command's action reads them as any action does. It binds when that record is accepted.
- 2026-10-05: [ADR-0058](0058-help-owns-ordered-sections-with-at-most-two-heading-levels.md), proposed, lets a page's authored help section order place another section before a plugin Command's section. It narrows the consequence that plugin-attached Commands lead the root help page's rows. Attachment order, member order within a section, and the manifest's child order retain this record's rules. No projection distinguishes a plugin Command, and no plugin-specific section is introduced. It binds when that record is accepted.
- 2026-11-15: [ADR-0160](0160-a-command-with-an-action-may-declare-arguments-and-hold-children-and-an-exact-child-name-routes-first.md), proposed, withdraws this record's sentence that an application whose root declares arguments cannot install a plugin that brings Commands, along with the arguments-beside-children rule in its list of Command rules. A plugin's Commands join a root that declares arguments like any other children. It binds when that record is accepted.
- 2026-11-16: [ADR-0165](0165-first-party-plugins-say-what-they-did-at-v-and-record-each-change-they-make-as-a-log-event.md), proposed, supersedes in part the rule above that a plugin Command's action receives what every action receives: its action's `log` names the plugin whose `commands` list contributed the Command, or a Command above it, so the plugin's change events tell the plugins apart, while the application's own actions still log under no plugin. Every other member of the action's context is unchanged, and the rule that nothing in the graph records which plugin attached a Command still holds: core keeps that record beside the graph, so `inspect()`, the manifest, help, and every hook read a plugin Command as they read any Command. It binds when that record is accepted.
