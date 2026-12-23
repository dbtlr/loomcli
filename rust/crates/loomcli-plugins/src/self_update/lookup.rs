//! Where the update notices look for a newer version: the notice and its refresh both ask here, so
//! the cache one writes is the cache the other reads.

use loomcli_core::{Host, Installation};

use super::upgrade::crates_io_package;
use super::version::{channel_of, parse_version};

/// The place a lookup reads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Origin {
    /// The GitHub releases of a repository, under a tag prefix, empty for none.
    GitHub {
        repository: String,
        tag_prefix: String,
    },
    /// The crates.io index file of a crate.
    CratesIo { name: String },
}

/// The place a copy looks and the release channel it follows, which a cache answers for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Lookup {
    pub(crate) origin: Origin,
    pub(crate) channel: String,
}

/// The running copy's lookup and its version, or `None` for a copy with nowhere to look. A copy
/// Cargo installed from crates.io looks there, at the version Cargo recorded, whatever its build
/// baked. Any other copy looks on GitHub and needs a release group.
pub(super) fn lookup_of<'a>(
    host: &'a Host,
    installation: Option<&'a Installation>,
) -> Option<(Lookup, &'a str)> {
    if let Some(package) = installation.and_then(crates_io_package) {
        let version = parse_version(&package.version)?;
        let lookup = Lookup {
            origin: Origin::CratesIo {
                name: package.name.clone(),
            },
            channel: channel_of(&version).to_owned(),
        };
        return Some((lookup, &package.version));
    }
    let release = host.release.release.as_ref()?;
    let lookup = Lookup {
        origin: Origin::GitHub {
            repository: release.repository.clone(),
            tag_prefix: release.tag_prefix.clone().unwrap_or_default(),
        },
        channel: release.channel.clone(),
    };
    Some((lookup, &release.version))
}
