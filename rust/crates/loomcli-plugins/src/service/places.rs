//! Where a system service lives on each platform. The service plugin always reads the real places; a
//! test gives the Command group others, so it needs no root and touches no system folder.

use std::path::PathBuf;

use super::backend::Backend;

/// The user ID of root.
pub(super) const ROOT: u32 = 0;

/// One platform's folders for a system service, and who may change them.
pub(super) struct SystemPlaces {
    /// The folder of the manager's own units.
    pub(super) units: PathBuf,
    /// The platform's log folder, which holds a folder for each application.
    pub(super) logs: PathBuf,
    /// The folder of every application's installation record for a system service.
    pub(super) records: PathBuf,
    /// The user ID whose files only root can change.
    pub(super) owner: u32,
    /// The folder a walk judges first; the folders above it are taken as they are.
    pub(super) start: PathBuf,
}

/// The places by the platform's manager.
pub(super) struct PlacesByManager {
    pub(super) launchd: SystemPlaces,
    pub(super) systemd: SystemPlaces,
}

impl PlacesByManager {
    pub(super) fn of(&self, backend: Backend) -> &SystemPlaces {
        match backend {
            Backend::Systemd => &self.systemd,
            Backend::Launchd => &self.launchd,
        }
    }
}

/// The folders the platforms themselves use.
pub(super) fn system_places() -> PlacesByManager {
    PlacesByManager {
        launchd: SystemPlaces {
            units: "/Library/LaunchDaemons".into(),
            logs: "/Library/Logs".into(),
            records: "/Library/Application Support/loomcli".into(),
            owner: ROOT,
            start: "/".into(),
        },
        systemd: SystemPlaces {
            units: "/etc/systemd/system".into(),
            logs: "/var/log".into(),
            records: "/var/lib/loomcli".into(),
            owner: ROOT,
            start: "/".into(),
        },
    }
}
