//! The agents the plugin adds hooks to, in the order every child follows: each one's directory, the
//! variable that moves it, and the user-level file in it that holds the hooks.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use loomcli_core::{Error, FatalError, Host};

use super::types::AgentHookAgent;
use crate::installation::{InstallationError, absolute_variable, read_failure, required_home};

/// The plugin's lock in the installation record, which covers every agent's file.
pub(super) const LOCK_NAME: &str = "agent-hooks";

/// Every agent, `claude` first.
const AGENTS: [AgentHookAgent; 2] = [AgentHookAgent::Claude, AgentHookAgent::Codex];

/// The agents a child may act on: the one `--agent` names, or every agent.
pub(super) fn selected_agents(named: Option<AgentHookAgent>) -> Vec<AgentHookAgent> {
    named.map_or_else(|| AGENTS.to_vec(), |agent| vec![agent])
}

impl AgentHookAgent {
    /// The variable that names the agent's directory.
    pub(super) fn variable(self) -> &'static str {
        match self {
            Self::Claude => "CLAUDE_CONFIG_DIR",
            Self::Codex => "CODEX_HOME",
        }
    }

    /// The agent's directory under the home folder.
    fn folder(self) -> &'static str {
        match self {
            Self::Claude => ".claude",
            Self::Codex => ".codex",
        }
    }

    /// The file in the agent's directory that holds its hooks.
    fn file(self) -> &'static str {
        match self {
            Self::Claude => "settings.json",
            Self::Codex => "hooks.json",
        }
    }

    /// The plugin's file in the installation record for the agent, `agent-hooks.<agent>.json`.
    pub(super) fn record_name(self) -> String {
        format!("agent-hooks.{}", self.as_str())
    }

    /// The directory the agent keeps its settings in, by its exact bytes, or the refusal of a home
    /// the run cannot name.
    pub(super) fn directory(self, application: &str, host: &Host) -> Result<PathBuf, FatalError> {
        match absolute_variable(host, self.variable()) {
            Some(directory) => Ok(directory.to_path_buf()),
            None => Ok(joined(
                required_home(application, host)?,
                Path::new(self.folder()),
            )),
        }
    }
}

/// `path` joined to `base` with `.`, `..`, and repeated separators resolved by the words alone, as
/// the reference's join writes the paths both languages record.
fn joined(base: &Path, path: &Path) -> PathBuf {
    let mut resolved = PathBuf::new();
    for component in base.join(path).components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                resolved.pop();
            }
            other => resolved.push(other.as_os_str()),
        }
    }
    resolved
}

/// One agent as this run finds it: its directory, whether that exists, and its file's path.
pub(super) struct Agent {
    pub(super) name: AgentHookAgent,
    pub(super) directory: PathBuf,
    pub(super) found: bool,
    pub(super) file: PathBuf,
}

impl Agent {
    /// The agent in its directory.
    pub(super) fn at(name: AgentHookAgent, directory: PathBuf) -> Result<Self, Error> {
        let found = match fs::metadata(&directory) {
            Ok(metadata) => metadata.is_dir(),
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
                ) =>
            {
                false
            }
            Err(error) => {
                return Err(InstallationError::from(read_failure(&directory, error)).into());
            }
        };
        Ok(Self {
            name,
            found,
            file: joined(&directory, Path::new(name.file())),
            directory,
        })
    }
}
