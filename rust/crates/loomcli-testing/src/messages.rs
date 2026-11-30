//! Panic messages for the committed-skill assertion.

use loomcli_core::escape_control_characters;

pub(crate) const NO_PLUGIN: &str = "The application records no skills plugin. Declare skills() in the application, then run the test again.";

pub(crate) const NO_SKILLS: &str =
    "The application declares no skills. Add a skill to skills(), then run the test again.";

pub(crate) fn skill_diff(path: &str) -> String {
    let path = escape_control_characters(path);
    format!(
        "Committed skill differs at \"{path}\". Copy the files from a fresh skills install into this directory and commit the updated copy."
    )
}

pub(crate) fn unknown_skill(name: &str) -> String {
    let name = escape_control_characters(name);
    format!(
        "Skill \"{name}\" is not declared. Pass a declared skill name or pass None to check all skills."
    )
}
