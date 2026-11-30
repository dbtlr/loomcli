//! Guidance is an ordinary Command extension, available without the plugin.

#![cfg(feature = "skills-extension")]
#![allow(clippy::unwrap_used)]

use loomcli_core::{Application, Command, Context, read_extension};
use loomcli_plugins::skills::extension::{SKILL_COMMAND, SkillCommandFacts};

#[test]
fn a_command_library_can_declare_guidance_without_installing_skills() {
    let graph = Application::new("notes")
        .command(
            Command::new("get")
                .extend([SKILL_COMMAND.value(SkillCommandFacts::new("First advice."))])
                .extend([SKILL_COMMAND.value(SkillCommandFacts::new("Read the id."))])
                .action(|_: Context| async { Ok(()) }),
        )
        .inspect()
        .unwrap();
    let get = graph.command(&["get"]).unwrap();
    let facts = read_extension(get, &SKILL_COMMAND).unwrap().unwrap();
    assert_eq!(facts.guidance, "Read the id.");
}

#[test]
#[should_panic(expected = "@loomcli/core/invalid-extension-value")]
fn guidance_that_is_whitespace_alone_fails_at_the_declaration() {
    let _ = Command::new("get").extend([SKILL_COMMAND.value(SkillCommandFacts::new(" \n "))]);
}
