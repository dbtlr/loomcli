//! The shells `completion install`, `update`, and `uninstall` act on: which shell the operator
//! means, where each one's script goes, what the script holds, and the startup line that loads it.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use loomcli_core::{Error, Host, InputError, InputIdentity, InputKind, InputProblem};

use super::messages;
use super::paths::{dirname, join_path};
use super::scripts::{
    bash_script, fish_script, nu_script, powershell_script, zsh_installed_script,
};
use crate::installation::{InstallationError, absolute_variable, exists, required_home};
use crate::shell_quoting::{identifier, posix_quoted, powershell_quoted};

/// The shells completion installs for on Linux and macOS, in the order `uninstall` with no shell
/// follows. `pwsh` is PowerShell 7, which runs the script `completion powershell` prints.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shell {
    /// Bash.
    Bash,
    /// Zsh.
    Zsh,
    /// Fish.
    Fish,
    /// PowerShell 7.
    Pwsh,
    /// Nushell.
    Nu,
}

/// The shells in `uninstall`'s order.
pub const SHELLS: [Shell; 5] = [Shell::Bash, Shell::Zsh, Shell::Fish, Shell::Pwsh, Shell::Nu];

/// The shell names `install` and `uninstall` accept.
pub const SHELL_NAMES: [&str; 5] = ["bash", "zsh", "fish", "pwsh", "nu"];

impl Shell {
    /// The shell's name as the operator types it.
    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Shell::Bash => "bash",
            Shell::Zsh => "zsh",
            Shell::Fish => "fish",
            Shell::Pwsh => "pwsh",
            Shell::Nu => "nu",
        }
    }

    /// The shell a name is, or none for any other name.
    #[must_use]
    pub fn named(name: &str) -> Option<Shell> {
        SHELLS.into_iter().find(|shell| shell.name() == name)
    }
}

/// The shell `SHELL` names by its last segment, none when it is unset or empty, or the operator's
/// usage error for any other value.
fn login_shell(name: &str, host: &Host) -> Result<Option<Shell>, Error> {
    let login = match host.env.get("SHELL") {
        Some(login) if !login.is_empty() => login,
        _ => return Ok(None),
    };
    let last = login.rsplit('/').next().unwrap_or_default();
    match Shell::named(last) {
        Some(shell) => Ok(Some(shell)),
        None => Err(unknown_shell(name, Some(login)).into()),
    }
}

/// The usage error of a login shell that names no supported shell: the `shell`
/// argument is missing.
fn unknown_shell(name: &str, login: Option<&str>) -> InputError {
    InputError::new(
        messages::shell_unknown(name, login),
        vec![InputProblem::Missing {
            input: InputIdentity::new(false, InputKind::Argument, "shell"),
            spelling: "shell".to_owned(),
        }],
    )
}

/// The shell `install` acts on: its argument, else the last segment of `SHELL` when supported.
/// An unset, empty, or unsupported `SHELL` is the operator's usage error.
pub(super) fn selected_shell(
    name: &str,
    host: &Host,
    argument: Option<Shell>,
) -> Result<Shell, Error> {
    let shell = match argument {
        Some(shell) => Some(shell),
        None => login_shell(name, host)?,
    };
    shell.ok_or_else(|| unknown_shell(name, None).into())
}

/// `segments` joined under `base` and normalized.
fn under(base: &Path, segments: &[&str]) -> PathBuf {
    let parts: Vec<&OsStr> = std::iter::once(base.as_os_str())
        .chain(segments.iter().map(OsStr::new))
        .collect();
    join_path(&parts)
}

/// The data folder: an absolute `XDG_DATA_HOME`, else `.local/share` under the home.
fn data_folder(name: &str, host: &Host) -> Result<PathBuf, Error> {
    match absolute_variable(host, "XDG_DATA_HOME") {
        Some(folder) => Ok(folder.to_path_buf()),
        None => Ok(under(required_home(name, host)?, &[".local", "share"])),
    }
}

/// Nushell uses the platform's data folder when `XDG_DATA_HOME` is absent or relative.
fn nu_data_folder(name: &str, host: &Host) -> Result<PathBuf, Error> {
    if host.platform != "darwin" {
        return data_folder(name, host);
    }
    match absolute_variable(host, "XDG_DATA_HOME") {
        Some(folder) => Ok(folder.to_path_buf()),
        None => Ok(under(
            required_home(name, host)?,
            &["Library", "Application Support"],
        )),
    }
}

/// The configuration folder: an absolute `XDG_CONFIG_HOME`, else `.config` under the home.
pub(super) fn config_folder(name: &str, host: &Host) -> Result<PathBuf, Error> {
    match absolute_variable(host, "XDG_CONFIG_HOME") {
        Some(folder) => Ok(folder.to_path_buf()),
        None => Ok(under(required_home(name, host)?, &[".config"])),
    }
}

/// The path of a shell's script, under the folders the host's environment names.
pub(super) fn script_path(shell: Shell, name: &str, host: &Host) -> Result<PathBuf, Error> {
    Ok(match shell {
        Shell::Bash => under(
            &data_folder(name, host)?,
            &[name, "completion", &format!("{name}.bash")],
        ),
        Shell::Zsh => under(
            &data_folder(name, host)?,
            &[
                name,
                "completion",
                "zsh",
                &format!("_loom_{}", identifier(name)),
            ],
        ),
        Shell::Fish => under(
            &config_folder(name, host)?,
            &["fish", "completions", &format!("{name}.fish")],
        ),
        Shell::Pwsh => under(
            &data_folder(name, host)?,
            &[name, "completion", &format!("{name}.pwsh.ps1")],
        ),
        Shell::Nu => under(
            &nu_data_folder(name, host)?,
            &["nushell", "vendor", "autoload", &format!("{name}.nu")],
        ),
    })
}

/// The script a shell's file holds.
pub(super) fn script_content(shell: Shell, name: &str) -> String {
    match shell {
        Shell::Bash => bash_script(name),
        Shell::Zsh => zsh_installed_script(name),
        Shell::Fish => fish_script(name),
        Shell::Pwsh => powershell_script(name),
        Shell::Nu => nu_script(name),
    }
}

/// The Bash startup file on `darwin`: the first login file that exists, else `.bash_profile`.
fn darwin_bash_startup(home: &Path) -> Result<PathBuf, Error> {
    for file in [".bash_profile", ".bash_login", ".profile"] {
        let candidate = under(home, &[file]);
        if exists(&candidate).map_err(InstallationError::from)? {
            return Ok(candidate);
        }
    }
    Ok(under(home, &[".bash_profile"]))
}

/// The startup file of Bash or Zsh, which the plugin computes. Fish and Nushell load their scripts
/// from their own folders. PowerShell reports its startup file through `profile.rs`.
pub(super) fn startup_path(shell: Shell, name: &str, host: &Host) -> Result<PathBuf, Error> {
    if shell == Shell::Zsh {
        let folder = match absolute_variable(host, "ZDOTDIR") {
            Some(folder) => folder,
            None => required_home(name, host)?,
        };
        return Ok(under(folder, &[".zshrc"]));
    }
    let home = required_home(name, host)?;
    if host.platform == "darwin" {
        return darwin_bash_startup(home);
    }
    Ok(under(home, &[".bashrc"]))
}

/// What every startup line ends with: a comment naming the install Command.
fn marker(name: &str) -> String {
    format!("# added by {name} completion install")
}

/// The line a shell's startup file holds to load the script at `script`. An empty string represents
/// a shell that loads the script from its own folder.
#[must_use]
pub fn startup_line(shell: Shell, name: &str, script: &Path) -> String {
    let script_text = script.to_string_lossy();
    match shell {
        Shell::Bash => {
            let quoted = posix_quoted(&script_text);
            format!(
                "if [ -n \"${{BASH_VERSION-}}\" ] && [ -f {quoted} ]; then . {quoted}; fi {}",
                marker(name)
            )
        }
        Shell::Zsh => {
            let quoted = posix_quoted(&script_text);
            format!(
                "fpath=({} $fpath); if [ -f {quoted} ]; then . {quoted}; fi {}",
                posix_quoted(&dirname(&script_text)),
                marker(name)
            )
        }
        Shell::Pwsh => {
            let quoted = powershell_quoted(&script_text);
            format!(
                "if (Test-Path -LiteralPath {quoted}) {{ . {quoted} }} {}",
                marker(name)
            )
        }
        Shell::Fish | Shell::Nu => String::new(),
    }
}
