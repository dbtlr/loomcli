use std::path::Path;

use super::targets::SkillTarget;
use crate::help::cells::labeled_aliases;
use crate::own_spelling::OwnSpelling;
use crate::shell_quoting::shell_word;
use loomcli_core::escape_control_characters;

pub(super) fn unknown_command_path(skill: Option<&str>, path: &[String]) -> (String, &'static str) {
    let names: Vec<_> = path
        .iter()
        .map(|name| serde_json::Value::String(name.clone()).to_string())
        .collect();
    let path = escape_control_characters(&format!("[{}]", names.join(", ")));
    let sentence = skill.map_or_else(
        || format!("The path {path} names no Command."),
        |skill| {
            format!(
                "Skill \"{}\" selects the path {path}, which names no Command.",
                escape_control_characters(skill)
            )
        },
    );
    (
        sentence,
        "Name each Command on the path from the root down, such as [\"note\", \"add\"], or select [] for the whole application.",
    )
}

pub(super) fn reference_name_taken(
    skill: Option<&str>,
    earlier: &str,
    later: &str,
    file: &str,
) -> (String, &'static str) {
    let commands = format!(
        "Commands \"{}\" and \"{}\"",
        escape_control_characters(earlier),
        escape_control_characters(later)
    );
    let file = escape_control_characters(file);
    match skill {
        None => (
            format!("{commands} both give the file {file}."),
            "Rename one of them, or hide one.",
        ),
        Some(skill) => (
            format!(
                "Skill \"{}\" selects {commands}, which both give the file references/commands/{file}.",
                escape_control_characters(skill)
            ),
            "Rename one of them, hide one, or select one of them alone.",
        ),
    }
}

pub(super) fn root_is_index(skill: Option<&str>, application: &str) -> (String, &'static str) {
    let name = escape_control_characters(application);
    match skill {
        None => (
            format!("The root of {name} gives the file index.md, which is the name of the index."),
            "Rename the application.",
        ),
        Some(skill) => (
            format!(
                "Skill \"{}\" selects the root of {name}, whose file references/commands/index.md is the name of the index.",
                escape_control_characters(skill)
            ),
            "Select the root's Commands by their own paths, such as [\"get\"], in place of [].",
        ),
    }
}

pub(super) fn reference_aliases(aliases: &[String], heading: bool) -> Option<String> {
    let (label, names) = labeled_aliases(aliases, heading)?;
    Some(format!(
        "{}{}",
        escape_control_characters(label.text()),
        escape_control_characters(&names)
    ))
}

pub(super) fn selected_skill_missing(folder: &Path, name: &str) -> (String, String) {
    let name = escape_control_characters(name);
    let folder = escape_control_characters(&folder.to_string_lossy());
    (
        format!(
            "The skills setting lists the skill {name} without files, and the skills folder {folder} holds no skill {name}."
        ),
        format!(
            "Add a folder named {name}, holding its SKILL.md, to the skills folder, or give the entry its files."
        ),
    )
}

/// The options of `skills install`, as a suggested command types them.
pub(super) struct InstallSpellings {
    pub(super) agent: OwnSpelling,
    pub(super) directory: OwnSpelling,
    pub(super) force: OwnSpelling,
    pub(super) project: OwnSpelling,
}

/// The step that installs one skill, at one target or at both.
pub(super) fn install_step(
    name: &str,
    skill: &str,
    target: Option<SkillTarget>,
    options: &InstallSpellings,
) -> Option<String> {
    let agent = match target {
        None => String::new(),
        Some(target) if options.agent.cli => {
            format!(" {} {}", options.agent.spelling, target.as_str())
        }
        Some(_) => return None,
    };
    Some(format!("{name} skills install {skill}{agent}"))
}

/// The step that removes a recorded skill at one target.
pub(super) fn uninstall_step(
    name: &str,
    skill: &str,
    target: SkillTarget,
    agent: &OwnSpelling,
) -> Option<String> {
    agent.cli.then(|| {
        format!(
            "{name} skills uninstall {skill} {} {}",
            agent.spelling,
            target.as_str()
        )
    })
}

/// The skills whose folders refused at one target, in install order.
pub(super) struct RefusedSkills {
    pub(super) target: SkillTarget,
    pub(super) skills: Vec<String>,
}

/// The steps that force past the folders in the way. They reach no folder that did not refuse: one
/// command for both targets when they refused the same skills, or else one for each.
pub(super) fn force_steps(
    name: &str,
    refused: &[RefusedSkills],
    options: &InstallSpellings,
) -> Vec<String> {
    if !options.force.cli {
        return Vec::new();
    }
    let step = |entry: &RefusedSkills, target| {
        install_step(name, &entry.skills.join(" "), target, options)
            .map(|install| format!("{install} {}", options.force.spelling))
    };
    if let [first, second] = refused
        && first.skills == second.skills
    {
        return step(first, None).into_iter().collect();
    }
    refused
        .iter()
        .filter_map(|entry| step(entry, Some(entry.target)))
        .collect()
}

pub(super) fn directory_word(root: &Path) -> String {
    // The suggested command must select the same repository. For a native
    // path use shell dollar-single-quotes and fixed-width octal byte escapes.
    let Some(root) = root.to_str() else {
        use std::fmt::Write;
        let mut word = String::from("$'");
        for &byte in root.as_os_str().as_encoded_bytes() {
            if byte.is_ascii_alphanumeric() || b"_./:-".contains(&byte) {
                word.push(char::from(byte));
            } else {
                let _ = write!(word, "\\{byte:03o}");
            }
        }
        word.push('\'');
        return word;
    };
    escape_control_characters(&shell_word(root))
}
