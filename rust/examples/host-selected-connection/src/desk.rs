//! The provider `list` and `inbox` reach the service through.

use loomcli_core::{Error, Provider, ProviderContext};

use crate::service::{self, Connection, UnknownProfileError};

/// The way into the service.
pub(crate) struct Desk;

impl Desk {
    /// Opens a connection for `profile`, or for the service's default.
    pub(crate) fn open(&self, profile: Option<&str>) -> Result<Connection, UnknownProfileError> {
        service::open(profile)
    }
}

/// A Command that lists tickets reaches the service through this provider. Core builds a provider
/// only when an action is about to run, so help and rejected input never reach the service.
pub(crate) fn desk() -> Provider<Desk> {
    Provider::new("desk", |_: ProviderContext| async { Ok::<_, Error>(Desk) })
}
