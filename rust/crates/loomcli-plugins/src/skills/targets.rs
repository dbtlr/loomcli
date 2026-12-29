//! Where each agent target keeps its skills: the global folders under the operator's home, and the
//! real paths two folders resolve to, so a link between them is seen.

use std::path::{Path, PathBuf};

use loomcli_core::{Error, Host};
use serde::Serialize;

use super::load::normalized;
use crate::installation::{InstallationError, absolute_variable, home_of, home_refusal, real_path};

/// An agent the plugin installs skills for.
// The order is the one every child follows.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum SkillTarget {
    /// Claude Code's own skills folder.
    Claude,
    /// The shared agents folder that Codex and others read.
    Agents,
}

/// Both targets, `claude` first.
pub(super) const TARGETS: [SkillTarget; 2] = [SkillTarget::Claude, SkillTarget::Agents];

impl SkillTarget {
    /// The target's name, as `--agent` spells it and as the record's file is named.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            SkillTarget::Claude => "claude",
            SkillTarget::Agents => "agents",
        }
    }

    /// The target `--agent` names.
    pub(super) fn named(name: &str) -> Option<Self> {
        TARGETS.into_iter().find(|target| target.as_str() == name)
    }
}

/// The targets a child acts on: the one `--agent` names, or both.
pub(super) fn selected_targets(agent: Option<SkillTarget>) -> Vec<SkillTarget> {
    agent.map_or_else(|| TARGETS.to_vec(), |target| vec![target])
}

/// The skills directory of a target under the operator's home, or none when no home names it. It is
/// normalized as the reference's join does, so a `..` after a folder an install would create names
/// the same folder before and after.
pub(super) fn skills_directory(target: SkillTarget, host: &Host) -> Option<PathBuf> {
    if target == SkillTarget::Claude
        && let Some(configured) = absolute_variable(host, "CLAUDE_CONFIG_DIR")
    {
        return Some(normalized(&configured.join("skills")));
    }
    home_of(&host.home)
        .map(|home| normalized(&home.join(format!(".{}", target.as_str())).join("skills")))
}

/// One target's global skills directory.
#[derive(Clone)]
pub(super) struct Place {
    pub(super) target: SkillTarget,
    pub(super) directory: PathBuf,
}

/// The global skills directory of each selected target, or the refusal of a home folder that is not
/// an absolute path when a selected target needs one.
pub(super) fn global_places(
    name: &str,
    host: &Host,
    selected: &[SkillTarget],
) -> Result<Vec<Place>, Error> {
    selected
        .iter()
        .map(|&target| {
            skills_directory(target, host)
                .map(|directory| Place { target, directory })
                .ok_or_else(|| home_refusal(name).into())
        })
        .collect()
}

/// The real path of a skill folder: its directory resolved through every link, and its own name
/// kept as it is, because installing replaces a link at the folder and never follows it.
pub(super) fn real_folder(folder: &Path) -> Result<PathBuf, Error> {
    let parent = folder.parent().unwrap_or(folder);
    let resolved = real_path(parent).map_err(InstallationError::from)?;
    Ok(folder
        .file_name()
        .map_or(resolved.clone(), |name| resolved.join(name)))
}
