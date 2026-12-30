//! The sentences of the installed-files module: the refusals of a host that cannot name a folder, and the text of its errors.

use loomcli_core::escape_control_characters;

use crate::wording::{shown, shown_path};

#[loomcli_core::messages(module = "installation")]
mod sentences {
    pub(super) fn home_not_absolute(name: &str) -> String {
        format!(
            "{} cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.",
            shown(name)
        )
    }

    pub(super) fn record_directory_not_absolute(name: &str, variable: &str) -> String {
        let variable = shown(variable);
        format!(
            "{} cannot find its installation record because {variable} is not an absolute path. Set {variable} to an absolute path, then run the command again.",
            shown(name)
        )
    }

    pub(super) const RUN_CANCELLED: &str = "The run was cancelled.";

    pub(super) const PATH_NOT_UTF8: &str = "The installation record holds UTF-8 paths, and the path of a file it would list is not UTF-8. Use a folder whose path is UTF-8, then run the command again.";

    /// The refusal of a program path that no text names, by a plugin that writes the command.
    pub(super) fn program_not_utf8(name: &str, program: &std::path::Path) -> String {
        format!(
            "{} cannot write the command that starts it, because the path of its program, {}, is not UTF-8. Move the program to a folder whose path is UTF-8, then run the command again.",
            shown(name),
            shown_path(program)
        )
    }

    /// The refusal of any other path that a plugin writes into a file or hands on as text.
    pub(super) fn path_not_text(name: &str, path: &std::path::Path) -> String {
        format!(
            "{} cannot use {}, because that path is not UTF-8. Use a folder whose path is UTF-8, then run the command again.",
            shown(name),
            shown_path(path)
        )
    }

    pub(super) fn startup_file_unreadable(path: &str) -> String {
        format!(
            "Startup file \"{}\" is one the process may not read.",
            escape_control_characters(path)
        )
    }

    pub(super) fn startup_file_encoding(path: &str) -> String {
        format!(
            "Startup file \"{}\" is not in an encoding the module reads.",
            escape_control_characters(path)
        )
    }

    pub(super) fn startup_file_changed(path: &str) -> String {
        format!(
            "Startup file \"{}\" changed while its line was added.",
            escape_control_characters(path)
        )
    }

    pub(super) fn path_blocked(path: &std::path::Path) -> String {
        format!(
            "Cannot reach {} because a file sits where one of its folders is needed. Remove or rename that file, then run the command again.",
            shown_path(path)
        )
    }

    pub(super) fn read_unreadable(path: &std::path::Path) -> String {
        format!(
            "Cannot read {} because you do not have permission to reach or read it. Make it readable, then run the command again.",
            shown_path(path)
        )
    }

    pub(super) fn write_unwritable(path: &std::path::Path, read_only: bool) -> String {
        let path = shown_path(path);
        if read_only {
            format!(
                "Cannot write {path} because the file system is read-only. Make the location writable, then run the command again."
            )
        } else {
            format!(
                "Cannot write {path} because you do not have permission to write or search there. Make the location writable and searchable, then run the command again."
            )
        }
    }

    pub(super) fn path_dangling(path: &std::path::Path) -> String {
        format!(
            "Cannot reach {} because one of its folders is a link to a folder that does not exist. Create that folder or remove the link, then run the command again.",
            shown_path(path)
        )
    }

    pub(super) fn folder_changed_meanwhile(path: &std::path::Path) -> String {
        format!(
            "Cannot write {} because another run changed the folder at the same time. Wait for that run to finish, then run the command again.",
            shown_path(path)
        )
    }

    #[cfg(any(
        feature = "agent-hooks",
        feature = "completion",
        feature = "manpage",
        feature = "skills"
    ))]
    pub(super) const WAITING_FOR_ANOTHER: &str =
        "Waiting for another command to finish changing the same files.";

    #[cfg(any(
        feature = "agent-hooks",
        feature = "completion",
        feature = "manpage",
        feature = "skills"
    ))]
    pub(super) const CHANGED_BY_ANOTHER: &str = "Cannot change the installed files because another command is still changing them. Wait for that command to finish, then run the command again.";

    pub(super) fn json_file_changed(path: &std::path::Path) -> String {
        format!(
            "Cannot change {} because it changed while it was being read. Run the command again.",
            shown_path(path)
        )
    }
}
