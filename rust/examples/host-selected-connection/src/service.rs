//! A fake ticket service that lives in memory. It has no account, credential, network, or file.

use std::sync::atomic::{AtomicUsize, Ordering};

use loomcli_core::{Failure, FatalError};
use serde::Serialize;

/// One support ticket.
#[derive(Clone, Copy, Serialize)]
pub(crate) struct Ticket {
    /// The ticket id.
    pub(crate) id: &'static str,
    /// What the ticket is about.
    pub(crate) subject: &'static str,
}

/// The service refuses a profile that may not read tickets.
#[derive(Debug, Failure)]
#[failure(code = "access-denied")]
pub(crate) struct AccessDeniedError {
    #[failure(base)]
    base: FatalError,
}

impl AccessDeniedError {
    fn new() -> Self {
        Self {
            base: FatalError::new(
                "The \"archive\" profile may not read tickets. Ask its owner for access.",
            ),
        }
    }
}

/// The service knows no profile of the name it was asked to open.
#[derive(Debug, Failure)]
#[failure(code = "unknown-profile")]
pub(crate) struct UnknownProfileError {
    #[failure(base)]
    base: FatalError,
}

impl UnknownProfileError {
    fn new() -> Self {
        Self {
            base: FatalError::new(
                "The desk service does not know that profile. Use \"support\" or \"billing\".",
            ),
        }
    }
}

static OPENS: AtomicUsize = AtomicUsize::new(0);
static READS: AtomicUsize = AtomicUsize::new(0);

/// What one profile reads. `None` is a profile the service refuses.
type Access = Option<&'static [Ticket]>;

// What each profile reads is the service's decision.
fn access(profile: &str) -> Result<Access, UnknownProfileError> {
    match profile {
        "support" => Ok(Some(&[
            Ticket {
                id: "T-14",
                subject: "Missing export",
            },
            Ticket {
                id: "T-18",
                subject: "Change of address",
            },
        ])),
        "billing" => Ok(Some(&[
            Ticket {
                id: "B-03",
                subject: "Refund for March",
            },
            Ticket {
                id: "B-07",
                subject: "Two invoices",
            },
        ])),
        "archive" => Ok(None),
        _ => Err(UnknownProfileError::new()),
    }
}

/// An open connection.
pub(crate) struct Connection {
    access: Access,
}

impl Connection {
    /// Reads the tickets, if the service lets this profile.
    pub(crate) fn read(&self) -> Result<Vec<Ticket>, AccessDeniedError> {
        READS.fetch_add(1, Ordering::Relaxed);
        self.access
            .map(<[Ticket]>::to_vec)
            .ok_or_else(AccessDeniedError::new)
    }
}

/// Opens a connection. With no profile named, the service applies its own default.
pub(crate) fn open(profile: Option<&str>) -> Result<Connection, UnknownProfileError> {
    OPENS.fetch_add(1, Ordering::Relaxed);
    let access = access(profile.unwrap_or("support"))?;
    Ok(Connection { access })
}

/// A teaching aid: with `DESK_TRACE=1`, says how often this process called the service.
pub fn report_calls() {
    if std::env::var_os("DESK_TRACE").is_some_and(|value| value == "1") {
        let opens = OPENS.load(Ordering::Relaxed);
        let reads = READS.load(Ordering::Relaxed);
        eprintln!("service: opens {opens}, reads {reads}");
    }
}
