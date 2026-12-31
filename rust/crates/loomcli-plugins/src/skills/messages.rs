//! The sentences of the skills plugin.

use crate::wording::{shown, shown_path};
use loomcli_core::escape_control_characters;
use std::path::Path;

#[loomcli_core::messages(module = "skills")]
mod sentences {
    /// The failure of folders the record does not list that are in the way, with the steps that
    /// force past them.
    pub(super) fn in_the_way(name: &str, verb: &str, steps: &[String]) -> String {
        let name = shown(name);
        let verb = shown(verb);
        let remedy = if steps.is_empty() {
            "remove them.".to_owned()
        } else {
            format!(
                "remove them or run {} to replace them.",
                shown(&steps.join(" and "))
            )
        };
        format!(
            "{name} skills {verb} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then {remedy}"
        )
    }

    pub(super) fn global_folder(name: &str, folder: &Path) -> String {
        format!(
            "{} is the folder {} skills install keeps for your home folder. Run the command inside a repository.",
            shown_path(folder),
            shown(name)
        )
    }

    /// The failure of a project folder that is the target's global folder.
    pub(super) fn never_global(
        name: &str,
        folder: &Path,
        project: &str,
        directory: &str,
    ) -> String {
        format!(
            "{name} skills install {project} would write to {folder}, the folder {name} skills install keeps for your home folder. Run it inside a repository, name one with {directory}, or leave out {project}.",
            name = shown(name),
            folder = shown_path(folder),
            project = shown(project),
            directory = shown(directory)
        )
    }

    /// The failure of a plugin's file that cannot be read.
    pub(super) fn record(name: &str, record: &Path, verb: &str) -> String {
        format!(
            "{record} cannot be read, so {name} will not change the folders it lists. Remove it and the folders it lists, then run {name} skills {verb} again.",
            record = shown_path(record),
            name = shown(name),
            verb = shown(verb),
        )
    }

    /// `<folder> was already gone.`
    pub(super) fn gone(folder: &Path) -> String {
        format!("{} was already gone.", shown_path(folder))
    }

    /// `Installed <name> for <target> in <folder>.`
    pub(super) fn installed(name: &str, target: &str, folder: &Path) -> String {
        format!(
            "Installed {} for {target} in {}.",
            shown(name),
            shown_path(folder),
            target = shown(target)
        )
    }

    /// `Installed <name> for <target> in <folder>, replacing the copy that was there.`
    pub(super) fn installed_over(name: &str, target: &str, folder: &Path) -> String {
        format!(
            "Installed {} for {target} in {}, replacing the copy that was there.",
            shown(name),
            shown_path(folder),
            target = shown(target)
        )
    }

    /// The line of an uninstall with nothing recorded, at the one target `--agent` gave or at both.
    pub(super) fn none_to_remove(name: &str, target: Option<&str>) -> String {
        let place = target.map_or_else(
            || "in your home folder".to_owned(),
            |target| format!("for {}", shown(target)),
        );
        format!(
            "{} has no skills installed {place}, so there is nothing to remove.",
            shown(name)
        )
    }

    /// The line of an update with nothing recorded.
    pub(super) fn none_to_update(name: &str) -> String {
        format!(
            "{name} has no skills installed in your home folder, so there is nothing to update. Run {name} skills install to install them.",
            name = shown(name)
        )
    }

    /// The line `update` prints for a default skill no target it acts on records.
    pub(super) fn skill_also_available(name: &str, skill: &str, install: &str) -> String {
        format!(
            "{} also has the skill {}, which is not installed. Run {} to install it.",
            shown(name),
            shown(skill),
            shown(install)
        )
    }

    pub(super) fn skill_not_installed(name: &str, skill: &str) -> String {
        format!(
            "{} also has the skill {}, which is not installed.",
            shown(name),
            shown(skill)
        )
    }

    /// The line of an update of a named skill that is not installed.
    pub(super) fn skill_not_updated(name: &str, skill: &str) -> String {
        format!(
            "{name} has not installed the skill {skill} in your home folder, so there is nothing to update. Run {name} skills install {skill} to install it.",
            name = shown(name),
            skill = shown(skill)
        )
    }

    /// The line of an uninstall of a named skill that is not installed, at the one target `--agent`
    /// gave or at both.
    pub(super) fn skill_not_removed(name: &str, skill: &str, target: Option<&str>) -> String {
        let place = target.map_or_else(
            || "in your home folder".to_owned(),
            |target| format!("for {}", shown(target)),
        );
        format!(
            "{} has not installed the skill {} {place}, so there is nothing to remove.",
            shown(name),
            shown(skill)
        )
    }

    /// The line of an install that names no skill when every skill is optional.
    pub(super) fn every_skill_optional(name: &str, skills: &[String]) -> String {
        format!(
            "Every skill of {} is optional, so none was installed. Name one to install it: {}.",
            shown(name),
            shown(&skills.join(", "))
        )
    }

    /// The failure line of a name the operator gave that is no skill of the application.
    pub(super) fn unknown_skill(name: &str, skill: &str, declared: &[String]) -> String {
        format!(
            "Argument \"skill\" names {}, which is not a skill of {}. Name one of: {}.",
            escape_control_characters(skill),
            escape_control_characters(name),
            escape_control_characters(&declared.join(", "))
        )
    }

    /// The issue of such a name, which a reader of the structured failure sees without the argument.
    pub(super) fn unknown_skill_issue(name: &str, skill: &str, declared: &[String]) -> String {
        format!(
            "{} is not a skill of {}. Name one of: {}.",
            escape_control_characters(skill),
            escape_control_characters(name),
            escape_control_characters(&declared.join(", "))
        )
    }

    /// The warning of a folder the record does not list.
    pub(super) fn not_installed(name: &str, folder: &Path) -> String {
        format!(
            "{} was not installed by {} skills install.",
            shown_path(folder),
            shown(name)
        )
    }

    /// `Removed <folder>.`
    pub(super) fn removed(folder: &Path) -> String {
        format!("Removed {}.", shown_path(folder))
    }

    /// The line of a folder the force mode replaced.
    pub(super) fn replaced(name: &str, folder: &Path) -> String {
        format!(
            "Replaced {}, which {} skills install did not install.",
            shown_path(folder),
            shown(name)
        )
    }

    /// The line of two skills directories that are one folder.
    pub(super) fn same_folder(name: &str, agents: &Path, claude: &Path) -> String {
        format!(
            "{} is the same folder as {}, so {} acts on it once, for claude.",
            shown_path(agents),
            shown_path(claude),
            shown(name)
        )
    }

    /// `<folder> is unchanged.`
    pub(super) fn unchanged(folder: &Path) -> String {
        format!("{} is unchanged.", shown_path(folder))
    }

    /// `Updated <name> for <target> in <folder>.`
    pub(super) fn updated(name: &str, target: &str, folder: &Path) -> String {
        format!(
            "Updated {} for {target} in {}.",
            shown(name),
            shown_path(folder),
            target = shown(target)
        )
    }

    /// The stderr line of a refresh whose binary could not start, ending with a line feed.
    pub(super) fn skills_not_refreshed(path: &str, name: &str) -> String {
        format!(
            "The skills were not refreshed because {} could not start. Run {} skills update.\n",
            escape_control_characters(path),
            escape_control_characters(name)
        )
    }

    /// The `warn` log event of a refresh whose child failed or could not start.
    pub(super) const SKILLS_REFRESH_FAILED: &str = "Skills were not refreshed after the update.";

    pub(super) const SKILLS_REFRESH_SKIPPED: &str =
        "Skipped the skills refresh: nothing is installed.";

    pub(super) fn leave_out_directory(directory: &str) -> String {
        format!("Leave out {}.", escape_control_characters(directory))
    }

    pub(super) fn directory_needs_project_install(directory: &str) -> String {
        let directory = escape_control_characters(directory);
        format!("Option \"{directory}\" needs a project install. Leave out {directory}.")
    }

    pub(super) fn directory_without_project_issue(directory: &str, project: &str) -> String {
        format!(
            "Add {project}, or leave out {directory}.",
            project = escape_control_characters(project),
            directory = escape_control_characters(directory)
        )
    }

    pub(super) fn directory_without_project(directory: &str, project: &str) -> String {
        let directory = escape_control_characters(directory);
        let project = escape_control_characters(project);
        format!("Option \"{directory}\" needs {project}. Add {project}, or leave out {directory}.")
    }

    pub(super) const DIRECTORY_MISSING_ISSUE: &str = "Name a directory that exists.";

    pub(super) fn directory_missing(start: &str, directory: &str) -> String {
        format!(
            "Option \"{}\" names {}, which is not a directory. Name a directory that exists.",
            escape_control_characters(directory),
            escape_control_characters(start)
        )
    }

    pub(super) fn reference_changed(name: &str, file: &Path) -> String {
        format!(
            "{} changed since {} skills install wrote it.",
            shown_path(file),
            shown(name)
        )
    }

    pub(super) fn replaced_modified(name: &str, folder: &Path) -> String {
        format!(
            "Replaced {}, whose command references changed since {} skills install wrote them.",
            shown_path(folder),
            shown(name)
        )
    }

    pub(super) fn modified_kept(name: &str, folder: &Path) -> String {
        format!(
            "{} was left in place, because command references in it changed since {} skills install wrote them. Copy what you want to keep, then remove the folder.",
            shown_path(folder),
            shown(name)
        )
    }

    /// The line of a folder the other target uses, with the step that removes it there.
    pub(super) fn shared_kept(folder: &Path, target: &str, uninstall: &str) -> String {
        format!(
            "{} was left in place, because it is the same folder as the skill installed for {}. Run {} to remove it.",
            shown_path(folder),
            shown(target),
            shown(uninstall)
        )
    }

    /// The line of such a folder whose command references changed.
    pub(super) fn shared_modified_kept(
        name: &str,
        folder: &Path,
        target: &str,
        uninstall: &str,
    ) -> String {
        format!(
            "{} was left in place, because it is the same folder as the skill installed for {}, and command references in it changed since {} skills install wrote them. Copy what you want to keep, then run {}.",
            shown_path(folder),
            shown(target),
            shown(name),
            shown(uninstall)
        )
    }

    pub(super) fn shared_without_agent(folder: &Path, target: &str) -> String {
        format!(
            "{} was left in place, because it is the same folder as the skill installed for {}.",
            shown_path(folder),
            shown(target)
        )
    }

    pub(super) fn shared_modified_without_agent(name: &str, folder: &Path, target: &str) -> String {
        format!(
            "{} was left in place, because it is the same folder as the skill installed for {}, and command references in it changed since {} skills install wrote them.",
            shown_path(folder),
            shown(target),
            shown(name)
        )
    }

    /// The failure of a child that cannot read whether the other target uses a folder it would
    /// remove.
    pub(super) fn shared_record_unreadable(
        name: &str,
        record: &Path,
        target: &str,
        folder: &Path,
    ) -> String {
        format!(
            "{} cannot be read, so {} cannot tell whether {} uses {}. Repair or remove that file, then run the command again.",
            shown_path(record),
            shown(name),
            shown(target),
            shown_path(folder)
        )
    }

    pub(super) fn status_same_folder(name: &str, agents: &Path, claude: &Path) -> String {
        format!(
            "{} is the same folder as {}, so {} reports on it once, for claude.",
            shown_path(agents),
            shown_path(claude),
            shown(name)
        )
    }

    pub(super) fn status_record(name: &str, path: &Path) -> String {
        let name = shown(name);
        let path = shown_path(path);
        format!(
            "{path} cannot be read, so {name} cannot tell which skills it installed. Remove it and the folders it lists, then run {name} skills install again."
        )
    }

    pub(super) fn status_project_global(
        name: &str,
        folder: &Path,
        project: &str,
        directory: &str,
    ) -> String {
        let name = shown(name);
        let folder = shown_path(folder);
        let project = shown(project);
        let directory = shown(directory);
        format!(
            "{name} skills status {project} would read {folder}, the folder {name} skills install keeps for your home folder. Run it inside a repository, name one with {directory}, or leave out {project}."
        )
    }

    pub(super) fn obsolete_skill_without_agent(name: &str, folder: &Path) -> String {
        format!(
            "{} skills install recorded {}, a skill this version no longer declares.",
            shown(name),
            shown_path(folder)
        )
    }

    /// The line of a recorded skill the application no longer declares, with the step that removes
    /// one whose command references did not change.
    pub(super) fn obsolete_skill(
        name: &str,
        folder: &Path,
        modified: bool,
        uninstall: &str,
    ) -> String {
        let name = shown(name);
        let folder = shown_path(folder);
        if modified {
            format!(
                "{name} skills install recorded {folder}, a skill this version no longer declares, and command references in it changed, so {name} skills update will leave it in place. Copy what you want to keep, then remove the folder."
            )
        } else {
            format!(
                "{name} skills install recorded {folder}, a skill this version no longer declares. Run {} to remove it.",
                shown(uninstall)
            )
        }
    }

    pub(super) const SKILL_FILE_LEFT_OUT: &str = "Left out {path}, which the skill {skill} supplies, because the plugin owns that name for its command references.";

    pub(super) const FOLDER_LABEL: &str = "folder";
    pub(super) const CHANGED_LABEL: &str = "changed";
    pub(super) const NOTE_LABEL: &str = "note";

    pub(super) fn global_skill_missing(install: &str) -> String {
        format!("Run {} to install it.", escape_control_characters(install))
    }

    /// The note under an optional skill nobody installed, at either scope.
    pub(super) fn skill_available(install: &str) -> String {
        format!("Run {} to add it.", escape_control_characters(install))
    }

    pub(super) fn global_skill_unmanaged(install: &str, force: &str) -> String {
        format!(
            "The installation record does not list what is at this path. Remove it, or run {} {} to replace it.",
            escape_control_characters(install),
            escape_control_characters(force)
        )
    }

    pub(super) fn global_skill_modified(name: &str, install: &str, force: &str) -> String {
        let name = escape_control_characters(name);
        format!(
            "Its command references changed since {name} skills install wrote them, so {name} skills update will not replace it. Copy the changed files elsewhere to keep them, then run {} {} to replace the folder.",
            escape_control_characters(install),
            escape_control_characters(force)
        )
    }

    pub(super) fn global_skill_outdated(name: &str, skill: &str) -> String {
        format!(
            "Run {} skills update {} to bring it up to date, once no copy of it reads modified.",
            escape_control_characters(name),
            escape_control_characters(skill)
        )
    }

    pub(super) fn project_skill_missing(install: &str) -> String {
        format!("Run {} to install it.", escape_control_characters(install))
    }

    pub(super) fn project_skill_unmanaged(name: &str, install: &str, project: &str) -> String {
        format!(
            "{} skills install {} did not write this, because it is not a folder. Run {} to replace it.",
            escape_control_characters(name),
            escape_control_characters(project),
            escape_control_characters(install)
        )
    }

    pub(super) fn project_skill_outdated(install: &str) -> String {
        format!(
            "Run {} to replace it with this version's.",
            escape_control_characters(install)
        )
    }
}
