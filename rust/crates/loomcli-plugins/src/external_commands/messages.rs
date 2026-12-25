//! Operator sentences and log templates for external commands.

use std::path::Path;

use crate::wording::{shown, shown_path};

#[loomcli_core::messages(module = "external_commands")]
mod sentences {
    pub(super) const UTF8_ARGUMENTS: &str = "Supply valid UTF-8 arguments to the external command.";

    pub(super) fn cannot_run(application: &str, program: &str, code: Option<&str>) -> String {
        let application = shown(application);
        let program = shown(program);
        let reason = match code {
            Some("EACCES") => "the system does not allow it to run. Check its permissions and the file system it is on, or remove it from PATH.".to_owned(),
            Some("ENOENT") => "the interpreter its first line names, or the file itself, is missing. Install the interpreter, or remove the file from PATH.".to_owned(),
            Some("ENOEXEC") => "this system cannot run it as a program. Replace it with a program for this system, or remove it from PATH.".to_owned(),
            Some(code) => {
                let code = shown(code);
                format!("the system refused to start it ({code}). Check that it is a program this system can run, or remove it from PATH.")
            }
            None => "the system refused to start it. Check that it is a program this system can run, or remove it from PATH.".to_owned(),
        };
        format!("{application} cannot run {program}, because {reason}")
    }

    pub(super) fn program_not_utf8(application: &str, program: &Path) -> String {
        format!(
            "{} cannot run {}, because that path is not UTF-8. Move the program to a folder whose path is UTF-8, or remove its folder from PATH.",
            shown(application),
            shown_path(program)
        )
    }

    pub(super) const RUNNING: &str = "Running {program}.";

    pub(super) const NOT_IN: &str = "No {program} in {folder}.";
}
