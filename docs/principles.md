---
description: Loom's mission and the eight principles that bind every implementation and decide how deep a solution goes, what a test covers, and which review findings are defects.
binds: all
---

# Principles

Loom is a toolkit, not the application. The author ships the application, and Loom gives them type-safe, idiomatic lanes to assemble it simply, with sane defaults for the people and agents who run it, so no application rebuilds the same machinery. Loom is not paternalistic: it gives the author safe, predictable lanes and leaves the application's choices to them. Declarations compose into one typed tree, and each implementation carries each declaration's types to the code that reads them in its own language's idiomatic way.

These principles bind every [implementation](glossary.md#implementations) and rank above the [decision records](decisions/README.md) and the [core reference](core/README.md). Each implementation keeps a page that applies them to its own language and ecosystem: [TypeScript](../typescript/docs/principles.md) and [Rust](../rust/docs/principles.md). Check a design, a test, or a review finding against these principles first. When a record or a contract rule conflicts with a principle, a superseding record reworks it.

## 1. Loom owns what it ships; the author owns what they write

Loom finishes its own part: parsing, routing, rendering, every projection, the toolchain, the installer, and every surface an operator reaches through them. A defect there is fixed, even when the contract specifies the defective outcome and even when only a hand-typed hidden spelling reaches it.

Loom's part is the whole repeated work of a command-line application: defining it, building, changelogging, releasing, installing, and updating it. The toolchain is as much Loom as the runtime. Releasing means the pieces a release needs: the changelog cut, the release facts a build bakes in, and the installer script. Loom's first consumers are applications such as Heimdall, Mimir, and Loom itself, so a function that two of them repeat belongs in Loom, whether or not another author has asked for it. Release orchestration is the exception: PR guards, publishing, and release workflows differ with each repository's hosting and policy, so they stay with each repository, as [loom build](toolchain/build.md) states.

The author's code is trusted. An action, validator, view, hook, translator, or declared default may be good or bad, and a mistake in it fails the run through the ordinary failure path as a [defect](glossary.md#failures) the author fixes. Loom adds no guard, limit, timer, freeze, or special recovery rule for what an author's code creates, raises, or hands back, and it ships no capability an application does not need, such as a JSON validator for arguments.

Loom is general-purpose, so it does not decide how an application behaves. One action streams a response from a service, and another runs a terminal interface that an operator works in for twelve hours. Loom cannot know which, and an application that needs a timeout or a limit sets it in its own action. The host language's standard library and runtime are always underneath, and an author who needs something Loom does not offer uses them directly.

## 2. The operator's experience is the product

The [operator](glossary.md#people) is the person or agent who runs the application. Output fits the real screen at the moment it is drawn, every message Loom ships says what went wrong and what to do instead, and an agent reads the same facts a person does from the one command graph. Depth belongs here, and polish on what the operator sees is never cosmetic.

## 3. Forgiving, and helpful when it counts

Loom forgives authors and operators where it can. It accepts what common tools accept, relaxes a rule rather than adding one, and asks for no ceremony that a projection does not need. Forgiveness never means guessing in silence: when a change is required or a fault is raised, Loom is helpful above all. Its message says what went wrong and what to do instead, for the operator in a [failure](glossary.md#failures) and for the author in a Developer Diagnostic.

## 4. Defaults, not handcuffs

Every capability is a default the author can replace, skip, or route around. Core installs no plugin, and a first-party plugin uses the same public contract as any other. A rule prescribes how an author builds only when a projection cannot work without it, and the rule names that projection.

## 5. One system per concept

A concept has one mechanism and one name. A thing a plugin supplies is the ordinary thing attached from a different point. Before adding a lane, check whether the ordinary path already covers the case, and merge parallel kinds of one thing into one.

The same holds for a public operation: one job is one operation, not one method per kind of input, where the language can derive or dispatch the parameter types from the key cleanly.

## 6. Standards before inventions

Loom meets the standards that already exist and uses them, so an application works with the tools around it and an operator's habits carry over. Where the command-line ecosystem has an accepted standard, such as getopt, no-color.org, sysexits, Cobra's completion protocol, MCP, or OpenTelemetry log shapes, every implementation follows it. Where a language's ecosystem has an accepted standard, that implementation follows it and names it on its own principles page. A Loom-only mechanism is a named deviation with its reason.

## 7. Guide with types, then lint, then diagnostics

Loom steers an author toward a well-built application through three lanes, in order:

1. A type turns the mistake into a compile error.
2. Static checks or lint rules run through the language's standard compiler and linter catch what a type cannot express, so the author sees them in the editor and in CI, and Loom builds no check framework of its own for them.
3. A development diagnostic reports a plausible mistake that only the assembled application reveals, such as two plugins that claim one spelling.

Values that bypass the language's type system and constructions built to break the code get no rule. The platform's own error reports them.

## 8. Depth follows reach

[Reach](glossary.md#people) is who can supply a value or set off a behavior. Specification, tests, and review effort scale with it:

| Reach | Depth |
| --- | --- |
| An operator, through what Loom ships | Specified, tested, and reviewed in full. A defect is fixed. |
| Only the author's own code | Fails through the ordinary failure path. At most one test shows that it does. |
| Only a construction built to break the code | No rule, no test, and no finding. |

Plausibility bounds operator reach. Command-line length bounds what an operator types, and an operator writes ordinary values into a configuration file by hand. A value that no operator plausibly produces, such as an integer past 64 bits in a configuration file, is a probe.

A test states a behavior someone relies on, and reaches it through the public surface. Assertions on exact bytes belong where the bytes are the product, which is operator output.

A review seat probes what Loom ships and what an operator can reach. [Judging review findings](../AGENTS.md#judging-review-findings) applies principles 1 and 8 to each finding.
