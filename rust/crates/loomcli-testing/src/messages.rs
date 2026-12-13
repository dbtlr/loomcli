//! Messages from the test harness.

use loomcli_core::escape_control_characters;

pub(crate) const CHILD_WITHOUT_EXIT: &str = "The mock's child ended without an exit.";

/// The sentence the mock panics with for an answer whose signal ends no process.
pub(crate) fn answer_signal_ends_nothing(signal: &str) -> String {
    let signal = escape_control_characters(signal);
    format!(
        "ProgramAnswer::signal names {signal}, which ends no process. Name SIGHUP, SIGINT, SIGKILL, SIGQUIT, or SIGTERM."
    )
}

#[cfg(feature = "skills")]
pub(crate) const NO_PLUGIN: &str = "The application records no skills plugin. Declare skills() in the application, then run the test again.";

#[cfg(feature = "skills")]
pub(crate) const NO_SKILLS: &str =
    "The application declares no skills. Add a skill to skills(), then run the test again.";

#[cfg(feature = "skills")]
pub(crate) fn skill_diff(path: &str) -> String {
    let path = escape_control_characters(path);
    format!(
        "Committed skill differs at \"{path}\". Copy the files from a fresh skills install into this directory and commit the updated copy."
    )
}

#[cfg(feature = "skills")]
pub(crate) fn unknown_skill(name: &str) -> String {
    let name = escape_control_characters(name);
    format!(
        "Skill \"{name}\" is not declared. Pass a declared skill name or pass None to check all skills."
    )
}
