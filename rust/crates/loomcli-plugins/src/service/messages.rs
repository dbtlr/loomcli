//! The sentences of the service plugin.

use super::status::ServiceConsoleCapture;
use crate::shell_quoting::shell_word;
use crate::wording::{shown, shown_path};
use loomcli_core::escape_control_characters;
use loomcli_core::inputs::display_word;
use std::path::Path;

#[loomcli_core::messages(module = "service")]
mod sentences {
    pub(super) const CALL_ENDED_ABNORMALLY: &str = "the call did not end normally";
    pub(super) const RAN_CALL: &str = "Ran {call}.";

    /// A build that is not distributed cannot install a service that would outlive it.
    pub(super) fn build(name: &str, development: bool) -> String {
        let kind = if development {
            "a development build"
        } else {
            "a source build"
        };
        format!(
            "{name} is {kind}, so it cannot install a service that would outlive it. Build it with loom build, then run the built {name} service install.",
            name = shown(name)
        )
    }

    /// The file at the unit's path changed since the plugin recorded it.
    pub(super) fn changed(name: &str, path: &Path) -> String {
        format!(
            "{} changed since {name} service install wrote it, so install leaves it alone. Remove it, then run {name} service install again.",
            shown_path(path),
            name = shown(name)
        )
    }

    /// A path, description, or environment variable holds a control character the unit cannot store.
    pub(super) fn control_character(name: &str) -> String {
        format!(
            "{name} cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run {name} service install again.",
            name = shown(name)
        )
    }

    /// A variable `environment` copies whose value the unit cannot hold.
    pub(super) fn variable_not_utf8(name: &str, variable: &str) -> String {
        let variable = shown(variable);
        format!(
            "{name} cannot write the value of {variable} into its service unit, because the value is not UTF-8. Set {variable} to a UTF-8 value, then run {name} service install again.",
            name = shown(name)
        )
    }

    pub(super) fn output_folder_blocked(name: &str, folder: &Path) -> String {
        format!(
            "Cannot create the service output folder {} because a file sits where a folder is needed. Remove or rename the file, then run {} service install again.",
            shown_path(folder),
            shown(name)
        )
    }

    pub(super) fn output_folder_unwritable(name: &str, folder: &Path, read_only: bool) -> String {
        let folder = shown_path(folder);
        let name = shown(name);
        if read_only {
            format!(
                "Cannot create the service output folder {folder} because the file system is read-only. Make the location writable, then run {name} service install again."
            )
        } else {
            format!(
                "Cannot create the service output folder {folder} because you do not have permission to write or search there. Make the location writable and searchable, then run {name} service install again."
            )
        }
    }

    /// The home is not an absolute path, so the unit cannot be placed or run from it.
    pub(super) fn home(name: &str) -> String {
        format!(
            "{} cannot find its service unit because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.",
            shown(name)
        )
    }

    /// The file at the unit's path is a link, a directory, or another kind of file.
    pub(super) fn irregular(name: &str, path: &Path) -> String {
        format!(
            "{} is not a regular file, so install leaves it alone. Remove it, then run {name} service install again.",
            shown_path(path),
            name = shown(name)
        )
    }

    /// `start`, `stop`, and `restart` with no file at the unit's path.
    pub(super) fn not_installed(name: &str, label: &str) -> String {
        format!(
            "{} is not installed. Run {} service install first.",
            shown(label),
            shown(name)
        )
    }

    /// A platform with neither manager.
    pub(super) fn platform(name: &str, platform: &str) -> String {
        format!(
            "{} cannot run a service on {}. Run it on Linux with systemd or macOS with launchd.",
            shown(name),
            shown(platform)
        )
    }

    /// The plugin's file in the installation record cannot be read.
    pub(super) fn record(name: &str, record: &Path, child: &str) -> String {
        format!(
            "{} cannot be read, so {name} will not change the files it lists. Remove it and the files it lists, then run {name} service {child} again.",
            shown_path(record),
            name = shown(name),
            child = shown(child)
        )
    }

    /// Another account owns the unit file, so the run cannot set its mode.
    pub(super) fn unit_owned_by_another(name: &str, path: &Path) -> String {
        format!(
            "Cannot set the mode of {} because another account owns the file. Remove it or change its owner, then run {name} service install again.",
            shown_path(path),
            name = shown(name)
        )
    }

    /// A file the plugin did not record is at the unit's path, in the way of `install`.
    pub(super) fn unrecorded(name: &str, path: &Path) -> String {
        format!(
            "{} was not written by {name} service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run {name} service install again.",
            shown_path(path),
            name = shown(name)
        )
    }

    /// A file the plugin did not record is at the unit's path, in the way of `uninstall`.
    pub(super) fn unrecorded_uninstall(name: &str, path: &Path) -> String {
        format!(
            "{} was not written by {name} service install, so uninstall leaves it alone. Remove it with whatever installed it.",
            shown_path(path),
            name = shown(name)
        )
    }

    /*
     * A system service's form of each sentence above that names a Command. `command` is the whole
     * Command in the form that works, such as `sudo notes service install --system --account svc`.
     */

    pub(super) fn system_through_host(child: &str) -> String {
        format!("the system service {} through the host", shown(child))
    }

    pub(super) fn build_through_host(name: &str, development: bool) -> String {
        let kind = if development {
            "a development build"
        } else {
            "a source build"
        };
        format!(
            "{} is {kind}, so it cannot install a service that would outlive it. Build it with loom build, then use the built program to install the system service through the host.",
            shown(name)
        )
    }

    /// The build's own Command follows `the built`, so `sudo` closes the sentence.
    pub(super) fn system_build(name: &str, development: bool, command: &str) -> String {
        let kind = if development {
            "a development build"
        } else {
            "a source build"
        };
        format!(
            "{} is {kind}, so it cannot install a service that would outlive it. Build it with loom build, then run the built {} with sudo.",
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_changed(name: &str, path: &Path, command: &str) -> String {
        format!(
            "{} changed since {} service install wrote it, so install leaves it alone. Remove it, then run {} again.",
            shown_path(path),
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_control_character(name: &str, command: &str) -> String {
        format!(
            "{} cannot write its service unit because a path, the description, or an environment variable holds a control character the unit cannot store. Remove the character, then run {} again.",
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_variable_not_utf8(name: &str, variable: &str, command: &str) -> String {
        let variable = shown(variable);
        format!(
            "{} cannot write the value of {variable} into its service unit, because the value is not UTF-8. Set {variable} to a UTF-8 value, then run {} again.",
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_output_folder_blocked(folder: &Path, command: &str) -> String {
        format!(
            "Cannot create the service output folder {} because a file sits where a folder is needed. Remove or rename the file, then run {} again.",
            shown_path(folder),
            shown(command)
        )
    }

    pub(super) fn system_output_folder_unwritable(
        folder: &Path,
        read_only: bool,
        command: &str,
    ) -> String {
        let folder = shown_path(folder);
        let command = shown(command);
        if read_only {
            format!(
                "Cannot create the service output folder {folder} because the file system is read-only. Make the location writable, then run {command} again."
            )
        } else {
            format!(
                "Cannot create the service output folder {folder} because you do not have permission to write or search there. Make the location writable and searchable, then run {command} again."
            )
        }
    }

    pub(super) fn system_irregular(path: &Path, command: &str) -> String {
        format!(
            "{} is not a regular file, so install leaves it alone. Remove it, then run {} again.",
            shown_path(path),
            shown(command)
        )
    }

    pub(super) fn system_not_installed(label: &str, command: &str) -> String {
        format!(
            "{} is not installed as a system service. Run {} first.",
            shown(label),
            shown(command)
        )
    }

    pub(super) fn system_record(name: &str, record: &Path, command: &str) -> String {
        format!(
            "{} cannot be read, so {} will not change the files it lists. Remove it and the files it lists, then run {} again.",
            shown_path(record),
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_unit_owned_by_another(path: &Path, command: &str) -> String {
        format!(
            "Cannot set the mode of {} because another account owns the file. Remove it or change its owner, then run {} again.",
            shown_path(path),
            shown(command)
        )
    }

    pub(super) fn system_unrecorded(name: &str, path: &Path, command: &str) -> String {
        format!(
            "{} was not written by {} service install, so install leaves it alone. Remove it, or uninstall it with whatever installed it, then run {} again.",
            shown_path(path),
            shown(name),
            shown(command)
        )
    }

    pub(super) fn system_check_service_stopped(label: &str, state: &str, command: &str) -> String {
        format!(
            "{} is {}. Run {} to start it.",
            shown(label),
            shown(state),
            shown(command)
        )
    }

    pub(super) fn system_start_keeps_restarting(
        label: &str,
        manager: &str,
        report: &str,
        exit: Option<u64>,
        command: &str,
    ) -> String {
        let code = match exit {
            Some(code) => format!(" with {code}"),
            None => String::new(),
        };
        format!(
            "{} started, then exited{code}, and {} keeps restarting it. Run {} to see why, or {} to stop it.",
            shown(label),
            shown(manager),
            shown(report),
            shown(command)
        )
    }

    /// A child that changes a system service, run by another user than root.
    pub(super) fn system_needs_root(name: &str, child: &str) -> String {
        format!(
            "{} cannot {} a system service without root. Run the command again with sudo.",
            shown(name),
            shown(child)
        )
    }

    /// The issue of an `--account` value that names no account.
    pub(super) const ACCOUNT_NAME_ISSUE: &str =
        "Expected an account name with no \"/\" or space that does not start with \"-\".";

    /// A name the user database does not hold, or whose entry has no absolute home.
    pub(super) fn account_missing(account: &str, account_option: &str) -> String {
        format!(
            "There is no account {} that can run a service on this computer. Create the account, or name another one with {}.",
            shown(account),
            shown(account_option)
        )
    }

    pub(super) fn account_missing_through_host(account: &str) -> String {
        format!(
            "There is no account {} that can run a service on this computer. Create the account, or choose another account through the host.",
            shown(account)
        )
    }

    /// The first file of the program the account cannot execute, or cannot read.
    pub(super) fn account_cannot_run(name: &str, account: &str, path: &Path) -> String {
        format!(
            "{} cannot run {}. Install {} in a folder every account can open, such as /usr/local/bin, then run the command again.",
            shown(account),
            shown_path(path),
            shown(name)
        )
    }

    /// The working directory the author chose, which the account cannot open.
    pub(super) fn account_cannot_open(account: &str, label: &str, path: &Path) -> String {
        let account = shown(account);
        format!(
            "{account} cannot open {}, which {} runs from. Give {account} access to that folder, then run the command again.",
            shown_path(path),
            shown(label)
        )
    }

    /// The first folder on the way to the output that an account other than root can change.
    pub(super) fn output_folder_changeable(name: &str, folder: &Path) -> String {
        format!(
            "{} cannot keep its service output in {}, because an account other than root can change that folder. Give the folder to root and let only root write to it, then run the command again.",
            shown(name),
            shown_path(folder)
        )
    }

    /// Something at the output's path that is no regular file of the account's.
    pub(super) fn output_not_owned(account: &str, path: &Path) -> String {
        format!(
            "{} is not a file that {} owns. Remove it, then run the command again.",
            shown_path(path),
            shown(account)
        )
    }

    /// The output file the unit names, which is gone when `start` or `restart` runs.
    pub(super) fn output_missing(path: &Path, command: &str) -> String {
        format!(
            "{} is missing, and only install creates it. Run {}.",
            shown_path(path),
            shown(command)
        )
    }

    /// A child run without `--system` when the system service is the one installed.
    pub(super) fn installed_as_system(label: &str, command: &str) -> String {
        format!(
            "{} is installed as a system service. Run {}.",
            shown(label),
            shown(command)
        )
    }

    pub(super) fn system_service_only(label: &str) -> String {
        format!(
            "{} is installed as a system service. Use the system service manager to control it.",
            shown(label)
        )
    }

    /// The same for `status`, as its note, and as the failure of `--check`.
    pub(super) fn installed_as_system_note(label: &str, command: &str) -> String {
        format!(
            "{} is installed as a system service. Run {} to check on it.",
            shown(label),
            shown(command)
        )
    }

    /// An install of a user service by root in a home that is another user's, as under sudo on
    /// macOS.
    pub(super) fn root_in_another_home(name: &str, home: &Path) -> String {
        format!(
            "{} cannot install a user service as root in {}. Run the command again without sudo.",
            shown(name),
            shown_path(home)
        )
    }

    /// The same install when the author allows a system service, which the operator may have meant.
    pub(super) fn root_in_another_home_or_system(name: &str, home: &Path, command: &str) -> String {
        format!(
            "{} cannot install a user service as root in {}. Run the command again without sudo, or run {} for a system service.",
            shown(name),
            shown_path(home),
            shown(command)
        )
    }

    /// A program that is no service manager, such as the user database's reader, that cannot be
    /// started.
    pub(super) fn program_missing(name: &str, program: &str) -> String {
        format!(
            "{} cannot start {}. Check that it is installed and that root can run it, then run the command again.",
            shown(name),
            shown(program)
        )
    }

    /// A call of such a program that exits with a code the plugin does not expect.
    pub(super) fn program_exited(call: &str, code: i32) -> String {
        format!(
            "{} exited with {code}. Run it as root to see why.",
            shown(call)
        )
    }

    /// The package each manager program comes with.
    fn package_of(program: &str) -> &str {
        match program {
            "launchctl" => "launchd",
            "loginctl" | "systemctl" => "systemd",
            other => other,
        }
    }

    /// The sentence for a manager program that cannot be started.
    pub(super) fn missing_sentence(name: &str, program: &str) -> String {
        format!(
            "{} cannot find {}. Install {}, or run the command where it is available.",
            shown(name),
            shown(program),
            shown(package_of(program))
        )
    }

    /// A manager call that exits with a code the child does not name.
    pub(super) fn exited(call: &str, code: i32, report: &str) -> String {
        format!(
            "{} exited with {code}. Run {} to see why.",
            shown(call),
            shown(report)
        )
    }

    /// The line for a recorded file already gone.
    pub(super) fn gone(path: &Path) -> String {
        format!("{} was already gone.", shown_path(path))
    }

    /// The line for a recorded file kept because it changed.
    pub(super) fn kept(name: &str, path: &Path) -> String {
        format!(
            "Kept {} because it changed since {} service install wrote it. Remove it yourself when it is no longer needed.",
            shown_path(path),
            shown(name)
        )
    }

    /// The line `uninstall` prints when nothing is installed.
    pub(super) fn nothing_to_remove(label: &str) -> String {
        format!(
            "{} is not installed, so there is nothing to remove.",
            shown(label)
        )
    }

    /// The line for a removed file.
    pub(super) fn removed(path: &Path) -> String {
        format!("Removed {}.", shown_path(path))
    }

    /// The line `restart` prints.
    pub(super) fn restarted(label: &str) -> String {
        format!("Restarted {}.", shown(label))
    }

    /// The line `start` prints.
    pub(super) fn started(label: &str) -> String {
        format!("Started {}.", shown(label))
    }

    pub(super) fn started_with_pid(label: &str, pid: u64) -> String {
        format!("Started {} (pid {pid}).", shown(label))
    }

    pub(super) fn restarted_with_pid(label: &str, pid: u64) -> String {
        format!("Restarted {} (pid {pid}).", shown(label))
    }

    pub(super) fn replaced_during_check(label: &str, report: &str, exit: Option<u64>) -> String {
        let previous = match exit {
            Some(code) => format!("exited with {code} and "),
            None => String::new(),
        };
        format!(
            "{} {previous}restarted during the check. Run {} to see why.",
            shown(label),
            shown(report)
        )
    }

    pub(super) fn start_keeps_restarting(
        name: &str,
        label: &str,
        manager: &str,
        report: &str,
        exit: Option<u64>,
    ) -> String {
        let code = match exit {
            Some(code) => format!(" with {code}"),
            None => String::new(),
        };
        format!(
            "{} started, then exited{code}, and {} keeps restarting it. Run {} to see why, or {} service stop to stop it.",
            shown(label),
            shown(manager),
            shown(report),
            shown(name)
        )
    }

    pub(super) fn start_not_running(
        label: &str,
        state: &str,
        report: &str,
        exit: Option<u64>,
    ) -> String {
        let previous = match exit {
            Some(code) => format!("exited with {code} and is now"),
            None => "is".to_owned(),
        };
        format!(
            "{} {previous} {}. Run {} to see why.",
            shown(label),
            shown(state),
            shown(report)
        )
    }

    pub(super) fn check_service_stopped(name: &str, label: &str, state: &str) -> String {
        format!(
            "{} is {}. Run {} service start to start it.",
            shown(label),
            shown(state),
            shown(name)
        )
    }

    /// `start` or `restart` on launchd with no login session, where nothing can be loaded.
    pub(super) fn no_session_to_start(label: &str, verb: &str) -> String {
        format!(
            "{} cannot {} because there is no login session. Log in to start it.",
            shown(label),
            shown(verb)
        )
    }

    /// A status check of a launchd agent that is not loaded because there is no login session.
    pub(super) fn check_no_session(label: &str) -> String {
        format!(
            "{} is not loaded because there is no login session. Log in to start it.",
            shown(label)
        )
    }

    /// Status's summary of an installed launchd agent that waits for the next login.
    pub(super) const NOT_LOADED_AT_LOGIN: &str = "not loaded, starts at next login";

    /// The install view's headline for a unit the start window saw running.
    pub(super) fn installed_started(label: &str, pid: Option<u64>) -> String {
        match pid {
            Some(pid) => format!(
                "Installed {} and started it (pid {pid}).",
                escape_control_characters(label)
            ),
            None => format!(
                "Installed {} and started it.",
                escape_control_characters(label)
            ),
        }
    }

    /// The install view's headline for a launchd agent that starts at the next login.
    pub(super) fn installed_at_login(label: &str) -> String {
        format!(
            "Installed {}. It starts at the next login.",
            escape_control_characters(label)
        )
    }

    /// The install view's unit row: the path, and whether this run wrote it.
    pub(super) fn installed_unit_row(path: &str, written: bool) -> String {
        let how = if written { "(written)" } else { "(unchanged)" };
        format!("{} {how}", escape_control_characters(path))
    }

    /// The install view's last row: the command that reports on the service.
    pub(super) fn installed_next(command: &str, at_login: bool) -> String {
        let when = if at_login { " after logging in" } else { "" };
        format!(
            "Run {}{when} to check on it.",
            escape_control_characters(command)
        )
    }

    /// The row label of the install view's next step.
    pub(super) const NEXT_LABEL: &str = "next";

    pub(super) fn check_service_state(label: &str, state: &str, report: &str) -> String {
        format!(
            "The state of {} is {}. Run {} to see why.",
            shown(label),
            shown(state),
            shown(report)
        )
    }

    /// The line `stop` prints.
    pub(super) fn stopped(label: &str) -> String {
        format!("Stopped {}.", shown(label))
    }

    /// The line for a unit file that already holds the rendered text.
    pub(super) fn unchanged(path: &Path) -> String {
        format!("{} is unchanged.", shown_path(path))
    }

    /// The line for a unit file written.
    pub(super) fn wrote(path: &Path) -> String {
        format!("Wrote {}.", shown_path(path))
    }

    /// The note `Linger=no` adds.
    pub(super) fn linger(label: &str) -> String {
        let label = escape_control_characters(label);
        format!(
            "Lingering is off, so {label} stops when you log out. Run loginctl enable-linger to keep it running."
        )
    }

    /// The note a domain with no login session adds.
    pub(super) fn no_session(label: &str) -> String {
        let label = escape_control_characters(label);
        format!("There is no login session, so {label} starts when you log in.")
    }

    /// The note about a root service whose program an account other than root can change.
    pub(super) fn root_program(command: &str, label: &str, name: &str, path: &Path) -> String {
        format!(
            "An account other than root can change {}, so it can run a program of its own as root through {}. Install {} in a folder that root alone can change, such as /usr/local/bin, then run {} again.",
            escape_control_characters(&display_word(path.as_os_str())),
            escape_control_characters(label),
            escape_control_characters(name),
            escape_control_characters(command)
        )
    }

    /// The note about a log file the account cannot write.
    pub(super) fn log_unwritable(account: &str, label: &str, path: &Path, folder: &Path) -> String {
        let account = escape_control_characters(account);
        format!(
            "{account} cannot write to {}, so {} keeps no log there. Create the folder {} if it is missing, give {account} write access to it, and move away any file already at that path.",
            escape_control_characters(&display_word(path.as_os_str())),
            escape_control_characters(label),
            escape_control_characters(&display_word(folder.as_os_str()))
        )
    }

    /// The note about a log whose folder holds the service's output, or will once `install` creates
    /// it.
    pub(super) fn log_beside_output(
        label: &str,
        path: &Path,
        folder: &Path,
        output: &Path,
    ) -> String {
        format!(
            "{} keeps no log at {}, because only root can change {}, which holds its output, {}. Give the log a folder that does not hold the output.",
            escape_control_characters(label),
            escape_control_characters(&display_word(path.as_os_str())),
            escape_control_characters(&display_word(folder.as_os_str())),
            escape_control_characters(&display_word(output.as_os_str()))
        )
    }

    /// The note about a log whose folder holds the folder of another log.
    pub(super) fn log_above_log(label: &str, path: &Path, folder: &Path, below: &Path) -> String {
        format!(
            "{} keeps no log at {}, because only root can change {}, which holds the folder of another log, {}. Give each log a folder that does not hold another's.",
            escape_control_characters(label),
            escape_control_characters(&display_word(path.as_os_str())),
            escape_control_characters(&display_word(folder.as_os_str())),
            escape_control_characters(&display_word(below.as_os_str()))
        )
    }

    /// The note about a folder that gives new files another group than the author's. `inherits` is
    /// whether new files take the folder's group without the set-group-ID bit, as on macOS.
    pub(super) fn log_group(group: u32, path: &Path, folder: &Path, inherits: bool) -> String {
        let folder = display_word(folder.as_os_str());
        let word = escape_control_characters(&shell_word(&folder));
        let folder = escape_control_characters(&folder);
        let path = escape_control_characters(&display_word(path.as_os_str()));
        let step = if inherits {
            String::new()
        } else {
            format!(", then sudo chmod g+s {word}")
        };
        format!(
            "The group {group} cannot read the log at {path}, because new files in {folder} do not take that group. Run sudo chgrp {group} {word}{step}, then move away any file at {path}."
        )
    }

    /// The note of a state read that ran out.
    pub(super) fn timed_out(manager: &str, target: &str, report: &str, seconds: u64) -> String {
        format!(
            "{} did not report {} within {seconds} seconds, so status ended the call. Run {} to see why.",
            escape_control_characters(manager),
            escape_control_characters(target),
            escape_control_characters(report)
        )
    }

    pub(super) fn start_read_timed_out(
        manager: &str,
        target: &str,
        report: &str,
        seconds: u64,
        verb: &str,
    ) -> String {
        format!(
            "{} did not report {} within {seconds} seconds, so {} ended the call. Run {} to see why.",
            shown(manager),
            shown(target),
            shown(verb),
            shown(report)
        )
    }

    /// The note of a state read that exited with a code the reading does not name.
    pub(super) fn unreadable(manager: &str, target: &str, report: &str, code: i32) -> String {
        format!(
            "{} could not report {} (exit {code}). Run {} to see why.",
            escape_control_characters(manager),
            escape_control_characters(target),
            escape_control_characters(report)
        )
    }

    /// The redirected console file's path and its absence when it is missing.
    pub(super) fn output_row(path: &str, exists: bool) -> String {
        let absence = if exists { "" } else { " (file missing)" };
        format!("{}{absence}", escape_control_characters(path))
    }

    /// A log file's path and the note for a file with no records yet.
    pub(super) fn log_file_row(path: &str, exists: bool) -> String {
        let absence = if exists { "" } else { " (no records yet)" };
        format!("{}{absence}", escape_control_characters(path))
    }

    /// Where the manager sends the service's console output by default.
    pub(super) fn manager_log_row(capture: ServiceConsoleCapture) -> String {
        match capture {
            ServiceConsoleCapture::Journald => "Service console output goes to journald.",
            ServiceConsoleCapture::None => {
                "Service console output goes nowhere: launchd discards it."
            }
        }
        .to_owned()
    }

    pub(super) const UNIT_LABEL: &str = "unit";
    pub(super) const ACCOUNT_LABEL: &str = "account";
    pub(super) const OUTPUT_LABEL: &str = "output";
    pub(super) const LOG_LABEL: &str = "log";
    pub(super) const NOTE_LABEL: &str = "note";
}
