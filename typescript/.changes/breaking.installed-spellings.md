- Change help, error hints, and the first-party plugins' messages and commands to name each option by the spelling the application installed. After `help().withOptions({ help: { name: 'usage', short: 'u' } })`, `-u` prints the compact page, a usage error says `Run "kit --usage" to see the usage.`, and the page's hints spell the same. The skills, MCP, agent hooks, service, and self-update plugins do the same for their own options. See [Name an option as the application installed it](../docs/plugins/README.md).
  - A help page prints no hint when the graph has neither a help option with a spelling nor a marked help Command.
  - Add `opensHelp` to `helpInput()`, which marks the option that prints help, so a plugin that replaces `help()` has the page's hints spell its option. See [Help variants](../docs/plugins/help.md#help-variants).

### Migration

**Affected surface.** The type checker reports a phrasebook entry that replaces `channelConflict`, `channelConflictIssue`, `refreshNoticeConflict`, `directoryWithoutProject`, or `directoryWithoutProjectIssue` with a string, because each is now a function. No compile error: behavior changes at run time for a phrasebook entry that writes an option out in one of the sentences below, which compiles with the earlier parameters and names the old spelling. It also changes for a replacement help plugin that neither marks its option nor names it `help`, whose pages lose their hints.

The sentences that gained a value, under each plugin's name in `MessagePackages`:

| Plugin | Sentences |
| --- | --- |
| `help` | `usageHint` |
| `agent-hooks` | `hooksAgentMissing`, `missingHookNote`, `modifiedHookNote`, `staleHookNote`, `unwrittenHook` |
| `mcp` | `addFailed`, `agentMissing`, `registrationInTheWay` |
| `self-update` | `cacheUnwritable`, `channelConflict`, `channelConflictIssue`, `refreshNoticeConflict` |
| `service` | `accountMissing` |
| `skills` | `directoryMissing`, `directoryWithoutProject`, `directoryWithoutProjectIssue`, `globalSkillModified`, `globalSkillUnmanaged`, `projectIsGlobal`, `projectSkillUnmanaged`, `statusProjectIsGlobal` |

Each takes the new value last, after the parameters it had, except `unwrittenHook`, whose third argument now also holds `option`.

**Why.** An application can respell any option a plugin contributes, so a sentence that writes one out can tell an operator to type a word the application rejects.

**Before and after.**

Before, a phrasebook's entry wrote the option out:

```ts sketch
usageHint: (command) => `Führe "${command.join(' ')} --help" aus.`,
```

After, it takes the option as the application spells it:

```ts sketch
usageHint: (command, option) => `Führe "${[...command, option].join(' ')}" aus.`,
```

**Steps.**

1. In a phrasebook, turn each of the five former strings into a function, and use each sentence's new value in place of an option written out in the translation. The [localization plugin's page](../docs/plugins/localization.md) shows how an entry escapes the values it repeats.
2. In a plugin that replaces `help()`, add `helpInput({ opensHelp: true })` to the option's `extensions`.

**Validation.** Run the type checker. Then rename an option with `withOptions()` and read a usage error in the translated locale: its hint names the new spelling.
