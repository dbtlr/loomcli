- Let an application ship skills that an operator chooses. `optional: true` on a skill's entry in `skills()` leaves it out of a `skills install` that names no skill, and `install`, `update`, `uninstall`, and `status` each take skill names and then act on those alone. An application that marks no skill optional installs every skill, as before. See [Choosing skills](../docs/plugins/skills.md#choosing-skills).
  - An entry for a skill of the folder may leave out `commands`.
  - `skills status` reports an optional skill nobody installed as `available`, a new member of `SkillState`. Each step its notes suggest names the skill, and acts on no other.
- Change `skills update` to update the skills an operator has and add none. It prints a line for each default skill that is not installed, with the command that installs it. An earlier version installed every skill the new version declared, so tell operators when a release adds a skill or renames one: `update` removes the skill under its old name, and installs the new one only when the operator asks.
- Stop a skill with a changed command reference, or a folder in its way, from blocking `skills install` and `skills update` for the other skills when the operator names those.
- Add a parameter to three sentences a phrasebook can translate, so each names the skill in the command it suggests: `skillsInTheWay` takes the steps that force past the folders in the way, `globalSkillOutdated` the skill's name, and `obsoleteSkill` the step that removes the skill.
- Name the agent when `skills uninstall --agent` names no skill and that agent has none, where the line spoke for the whole home folder. A phrasebook's `noSkillsToRemove` takes the agent as a new last parameter, `undefined` without `--agent`.

### Migration

**Affected surface.** No compile error: behavior changes at run time. The surface is an application whose operators rely on `skills update`, or on the self-update plugin's `refreshSkills`, to install a skill a new version adds or renames. It is also a phrasebook that translates `skillsInTheWay`, `globalSkillOutdated`, or `obsoleteSkill`, which compiles with the earlier parameters and suggests a command that names no skill, one that translates `noSkillsToRemove`, which compiles too and speaks for the home folder under `--agent`, and a script that reads the notes of `skills status`, whose commands now name the skill.

**Why.** An operator can now choose which skills to have, and an update that added every declared skill would bring back one the operator removed.

**Before and after.**

Before, a phrasebook's entry took the application and the Command:

```ts sketch
// A failure is marked text, so each value it repeats passes both escapes.
const shown = (value: string) => style.escape(escapeControlCharacters(value));

skillsInTheWay: (name, verb) => `${shown(name)} skills ${shown(verb)} hat nichts geändert. Ersetze die Ordner mit ${shown(name)} skills install --force.`,
```

After, it also takes the steps to suggest:

```ts sketch
skillsInTheWay: (name, verb, steps) => `${shown(name)} skills ${shown(verb)} hat nichts geändert. Ersetze die Ordner mit ${steps.map(shown).join(' und ')}.`,
```

**Steps.**

1. When a release adds a skill or renames one, say so in its notes, with the command that installs it, such as `notes skills install review`. After a rename, `skills update` removes the skill under its old name.
2. In a phrasebook, use the new last parameter of each of the three sentences in place of a command written out in the translation. In `noSkillsToRemove`, name the agent when the new parameter is given. The [localization plugin's page](../docs/plugins/localization.md) shows how an entry escapes the values it repeats.

**Validation.** Install the skills with the earlier version, then run `skills update` with the new one. It updates each installed skill and prints a line for each default skill that is not installed. For a phrasebook, change a file under an installed skill's `references/commands/`, run `skills update` in the translated locale, and check that the command it suggests names the skill.
