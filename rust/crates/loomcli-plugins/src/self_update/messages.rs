//! The sentences of the self-update plugin.

use super::request::NOT_FOUND;
use crate::wording::{nowrap_value, shown};
use loomcli_core::escape_control_characters;

#[loomcli_core::messages(module = "self_update")]
mod sentences {
    pub(super) const STARTED_REFRESH: &str = "Started a refresh of the update check.";

    /// The sentence of a binary that was not built as a release binary.
    pub(super) fn not_built(name: &str) -> String {
        format!(
            "{} was not built as a release binary, so it cannot update itself. Update it the way you installed it.",
            shown(name)
        )
    }

    /// The cache refresh of a copy that Cargo did not install from crates.io needs a release group.
    pub(super) fn no_release_facts(name: &str) -> String {
        let name = shown(name);
        format!(
            "{name} has no release facts, so it cannot check for updates. Install a release build of {name}, then try again."
        )
    }

    /// The installation record's directory cannot be resolved because of `variable`.
    pub(super) fn record_unresolved(name: &str, variable: &str) -> String {
        let variable = shown(variable);
        format!(
            "{} cannot find its installation record because {variable} is not an absolute path. Set {variable} to an absolute path, then run self-update again.",
            shown(name)
        )
    }

    /// The cache directory cannot be resolved because of `variable`.
    pub(super) fn cache_unresolved(name: &str, variable: &str) -> String {
        let variable = shown(variable);
        format!(
            "{} cannot find its cache directory because {variable} is not an absolute path. Set {variable} to an absolute path.",
            shown(name)
        )
    }

    /// No installation, or one another installer owns.
    pub(super) fn other_installer(name: &str) -> String {
        format!(
            "{} was installed some other way, so self-update cannot replace it. Update it the way you installed it.",
            shown(name)
        )
    }

    /// A package manager owns replacement of the binary.
    pub(super) fn package_manager_refusal(
        name: &str,
        manager: &str,
        command: Option<&str>,
    ) -> String {
        let name = shown(name);
        let manager = shown(manager);
        let correction = match command {
            Some(command) => format!("Run {}.", shown(command)),
            None => format!("Update it with {manager}."),
        };
        format!(
            "{name} was installed with {manager}, so self-update cannot replace it. {correction}"
        )
    }

    /// Nothing at the recorded path, or something other than a regular file or a symbolic link.
    pub(super) fn missing(name: &str, path: &str) -> String {
        format!(
            "{} cannot find its binary at {}. Install it again with install.sh.",
            shown(name),
            nowrap_value(path)
        )
    }

    /// A symbolic link at the recorded path.
    pub(super) fn link(name: &str, path: &str) -> String {
        format!(
            "{} at {} is a symbolic link, so self-update will not replace what it points to. Install it again with install.sh.",
            shown(name),
            nowrap_value(path)
        )
    }

    /// A binary whose digest changed since it was recorded.
    pub(super) fn changed(name: &str, path: &str) -> String {
        format!(
            "{} at {} changed since it was installed, so self-update will not replace it. Install it again with install.sh.",
            shown(name),
            nowrap_value(path)
        )
    }

    /// A directory the process cannot write to.
    pub(super) fn unwritable(name: &str, directory: &str) -> String {
        format!(
            "{name} cannot write to {}. Run self-update as the user who installed {name}.",
            nowrap_value(directory),
            name = shown(name)
        )
    }

    /// The sentence for a request that failed, with the correction a named version's `404` reads,
    /// which names the release by its tag, `named`.
    pub(super) fn request_failed(
        name: &str,
        url: &str,
        status: Option<u16>,
        named: Option<&str>,
        insecure: bool,
        too_many_redirects: bool,
    ) -> String {
        let name = shown(name);
        let url = nowrap_value(url);
        if insecure {
            return format!(
                "{name} was redirected away from HTTPS while downloading {url}. Run self-update again later."
            );
        }
        if too_many_redirects {
            return format!(
                "{name} was redirected too many times while downloading {url}. Run self-update again later."
            );
        }
        let correction = match (named, status) {
            (Some(named), Some(NOT_FOUND)) => format!(
                "Check that release {} exists, then run self-update again.",
                shown(named)
            ),
            _ => "Run self-update again later.".to_owned(),
        };
        let status = status.map_or_else(|| "no response".to_owned(), |code: u16| code.to_string());
        format!("{name} could not download {url} ({status}). {correction}")
    }

    /// The cache could not be written.
    pub(super) fn cache_write(name: &str, directory: &str, refresh_notice: &str) -> String {
        format!(
            "{} could not write its update cache to {}. Free space there or check its permissions, then run self-update {} again.",
            shown(name),
            nowrap_value(directory),
            shown(refresh_notice)
        )
    }

    pub(super) fn cache_write_without_retry(name: &str, directory: &str) -> String {
        format!(
            "{} could not write its update cache to {}. Free space there or check its permissions.",
            shown(name),
            nowrap_value(directory)
        )
    }

    /// `SHA256SUMS` lists the asset twice with different digests.
    pub(super) fn conflict(asset: &str, tag: &str, repository: &str) -> String {
        format!(
            "Release {} of {} lists {} twice in its SHA256SUMS with different digests. Run self-update again once the release is fixed.",
            shown(tag),
            shown(repository),
            shown(asset)
        )
    }

    /// A download whose digest differs from the listed one.
    pub(super) fn mismatch(asset: &str, tag: &str, repository: &str) -> String {
        format!(
            "{} from {} of {} does not match its SHA256SUMS digest. Run self-update again later.",
            shown(asset),
            shown(tag),
            shown(repository)
        )
    }

    /// A channel with no release.
    pub(super) fn no_release(name: &str, channel: &str, repository: &str) -> String {
        format!(
            "{name} found no release on the {} channel of {}. Name a version to install, such as {name} self-update 1.4.0.",
            shown(channel),
            shown(repository),
            name = shown(name)
        )
    }

    /// `SHA256SUMS` lists no line for the asset.
    pub(super) fn not_listed(asset: &str, tag: &str, repository: &str) -> String {
        format!(
            "Release {} of {} has no {} in its SHA256SUMS. Install a release that lists it, or ask its maintainers to publish one.",
            shown(tag),
            shown(repository),
            shown(asset)
        )
    }

    /// The record could not be written after the binary was replaced.
    pub(super) fn record_write(name: &str, version: &str) -> String {
        format!(
            "{} was updated to {}, but its installation record could not be written. Install it again with install.sh.",
            shown(name),
            shown(version)
        )
    }

    /// The staging write or the rename failed.
    pub(super) fn binary_write(name: &str, directory: &str) -> String {
        format!(
            "{} could not write the new binary to {}. Free space there or check its permissions, then run self-update again.",
            shown(name),
            nowrap_value(directory)
        )
    }

    /// The line a run that named the running version prints, which replaces nothing.
    pub(super) fn installed_line(name: &str, running: &str) -> String {
        format!("{} {} is already installed.", shown(name), shown(running))
    }

    /// The line of a run whose version is the newest release on the channel.
    pub(super) fn newest_line(name: &str, running: &str, channel: &str) -> String {
        format!(
            "{} {} is the newest release on the {} channel.",
            shown(name),
            shown(running),
            shown(channel)
        )
    }

    /// The line of a run whose version is newer than the newest release on the channel.
    pub(super) fn newer_than_newest_line(
        name: &str,
        running: &str,
        found: &str,
        channel: &str,
    ) -> String {
        format!(
            "{name} {} is newer than the newest release on the {} channel, {}. Name that version to install it: {name} self-update {}.",
            shown(running),
            shown(channel),
            shown(found),
            shown(found),
            name = shown(name)
        )
    }

    /// The `--check` line for a named version, which would replace the running one.
    pub(super) fn can_install_line(name: &str, named: &str, running: &str) -> String {
        format!(
            "{} can install {} in place of {}.",
            shown(name),
            shown(named),
            shown(running)
        )
    }

    /// The `--check` line for a newer release on the channel.
    pub(super) fn can_update_line(name: &str, running: &str, found: &str, channel: &str) -> String {
        format!(
            "{} can update from {} to {} on the {} channel.",
            shown(name),
            shown(running),
            shown(found),
            shown(channel)
        )
    }

    /// The line before the download starts, naming the release by its tag.
    pub(super) fn downloading_line(asset: &str, tag: &str, repository: &str) -> String {
        format!(
            "Downloading {} from {} of {}.",
            shown(asset),
            shown(tag),
            shown(repository)
        )
    }

    /// The line after the binary was replaced.
    pub(super) fn updated_line(name: &str, from: &str, to: &str) -> String {
        format!(
            "Updated {} from {} to {}.",
            shown(name),
            shown(from),
            shown(to)
        )
    }

    /// The notice that a newer release is available.
    pub(super) fn notice_line(
        name: &str,
        newer: &str,
        channel: &str,
        running: &str,
        command: &str,
    ) -> String {
        format!(
            "{} {} is available on the {} channel. Run {} to update from {}.",
            shown(name),
            shown(newer),
            shown(channel),
            shown(command),
            shown(running)
        )
    }

    /// The cancellation's text when the run's signal cannot say it.
    pub(super) const RUN_CANCELLED: &str = "The run was cancelled.";

    pub(super) const VERSION_ISSUE: &str = "Supply a semantic version, such as 1.4.0.";

    pub(super) const CHANNEL_ISSUE: &str =
        "Supply stable or a prerelease identifier, such as next.";

    pub(super) fn refresh_notice_conflict(refresh_notice: &str) -> String {
        format!(
            "Option \"{}\" cannot be given with other inputs. Leave out the other inputs.",
            escape_control_characters(refresh_notice)
        )
    }

    pub(super) const REFRESH_NOTICE_CONFLICT_ISSUE: &str = "Leave out the other inputs.";

    pub(super) fn channel_conflict(channel: &str) -> String {
        let channel = escape_control_characters(channel);
        format!(
            "Option \"{channel}\" cannot be given with a version. Leave out {channel}, or the version."
        )
    }

    pub(super) fn channel_conflict_issue(channel: &str) -> String {
        format!(
            "Leave out {}, or the version.",
            escape_control_characters(channel)
        )
    }

    pub(super) const REQUESTED: &str = "Requested {url}.";

    pub(super) const RESOLVED: &str = "Resolved {tag} on the {channel} channel.";

    pub(super) const VERIFIED: &str = "Verified {asset} against SHA256SUMS.";

    pub(super) const SKIPPED_OPTED_OUT: &str = "Skipped the update check: {variable} is set.";

    pub(super) const SKIPPED_STDOUT: &str = "Skipped the update check: stdout is not a terminal.";

    pub(super) const SKIPPED_STDERR: &str = "Skipped the update check: stderr is not a terminal.";

    pub(super) const SKIPPED_CI: &str = "Skipped the update check: CI is set.";

    pub(super) const SKIPPED_SELF_UPDATE: &str =
        "Skipped the update check: self-update is running.";

    pub(super) const SKIPPED_NOT_RELEASE: &str =
        "Skipped the update check: {name} is not a release build.";

    pub(super) const SKIPPED_NOT_INSTALLED: &str = "Skipped the update check: {name} has no installation record and does not run from a Homebrew Cellar or a Cargo installation root.";

    pub(super) const SKIPPED_NO_COMMAND: &str = "Skipped the update check: {name} was installed by {method}, and its facts give no upgrade command.";

    pub(super) const SKIPPED_NOT_ABSOLUTE: &str =
        "Skipped the update check: {variable} is not an absolute path.";

    pub(super) const READ_UPDATE_CHECK: &str = "Read the update check from {path}.";

    pub(super) const IGNORED_UPDATE_CACHE: &str =
        "Ignored {path}: it is not an update cache this version reads.";
}
