- Let an application ship skills that an operator chooses. `Skills::optional(name)` leaves a skill out of a `skills install` that names no skill, and `install`, `update`, `uninstall`, and `status` each take skill names and then act on those alone. An application that marks no skill optional installs every skill, as before. See [Choosing skills](../docs/plugins/skills.md#choosing-skills).
  - `skills status` reports an optional skill nobody installed as `available`, the new `SkillState::Available`. Each step its notes suggest names the skill, and acts on no other.
- Change `skills update` to update the skills an operator has and add none. It prints a line for each default skill that is not installed, with the command that installs it. An earlier version installed every skill the new version declared.
- Stop a skill with a changed command reference, or a folder in its way, from blocking `skills install` and `skills update` for the other skills when the operator names those.
- Add a parameter to three sentences of the phrasebook trait `Skills` in `loomcli_plugins::phrasebooks`, so each names the skill in the command it suggests: `in_the_way` takes the steps that force past the folders in the way, `global_skill_outdated` the skill's name, and `obsolete_skill` the step that removes the skill.
- Name the agent when `skills uninstall --agent` names no skill and that agent has none, where the line spoke for the whole home folder. The phrasebook method `none_to_remove` of the same trait takes the agent as a new last parameter, `None` without `--agent`.

### Migration

**Affected surface.** The compiler reports each phrasebook that overrides `in_the_way`, `global_skill_outdated`, `obsolete_skill`, or `none_to_remove` of the `Skills` trait. The rest gives no compile error: behavior changes at run time. The surface is an application whose operators rely on `skills update`, or on the self-update plugin's `refresh_skills`, to install a skill a new version adds or renames, and a script that reads the notes of `skills status`, whose commands now name the skill.

**Why.** An operator can now choose which skills to have, and an update that added every declared skill would bring back one the operator removed.

**Before and after.**

Before, a phrasebook's method took the application and the Command:

```rust
fn in_the_way(&self, name: &str, verb: &str) -> Option<String> {
    let name = escape(&escape_control_characters(name));
    Some(format!("{name} skills {verb} hat nichts geändert. Ersetze die Ordner mit {name} skills install --force."))
}
```

After, it also takes the steps to suggest:

```rust
fn in_the_way(&self, name: &str, verb: &str, steps: &[String]) -> Option<String> {
    let name = escape(&escape_control_characters(name));
    let steps = escape(&escape_control_characters(&steps.join(" und ")));
    Some(format!("{name} skills {verb} hat nichts geändert. Ersetze die Ordner mit {steps}."))
}
```

**Steps.**

1. Add the new last parameter to each of the first three methods a phrasebook overrides, `steps: &[String]`, `skill: &str`, or `uninstall: &str`, and use it in place of a command written out in the translation. Add `target: Option<&str>` to `none_to_remove`, and name the agent when it is given.
2. When a release adds a skill or renames one, say so in its notes, with the command that installs it, such as `notes skills install review`. After a rename, `skills update` removes the skill under its old name.

**Validation.** Build the application. Install the skills with the earlier version, then run `skills update` with the new one. It updates each installed skill and prints a line for each default skill that is not installed.
