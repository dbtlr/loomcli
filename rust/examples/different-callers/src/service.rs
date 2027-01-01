//! A fake ticket service that lives in memory. It has no account, credential, network, or file.

use std::sync::atomic::{AtomicUsize, Ordering};

use loomcli_core::{Error, Failure, FatalError};

/// One support ticket.
#[derive(Clone, Copy)]
pub(crate) struct Ticket {
    /// The ticket id.
    pub(crate) id: &'static str,
    /// What the ticket is about.
    pub(crate) subject: &'static str,
    /// The workspace that holds the ticket.
    pub(crate) workspace: &'static str,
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

/// The service knows no workspace of the name it was asked to read.
#[derive(Debug, Failure)]
#[failure(code = "unknown-workspace")]
pub(crate) struct UnknownWorkspaceError {
    #[failure(base)]
    base: FatalError,
}

impl UnknownWorkspaceError {
    fn new() -> Self {
        Self {
            base: FatalError::new(
                "The desk service does not know that workspace. Use \"inbox\" or \"archive-2026\".",
            ),
        }
    }
}

static OPENS: AtomicUsize = AtomicUsize::new(0);
static READS: AtomicUsize = AtomicUsize::new(0);

const WORKSPACES: [&str; 2] = ["inbox", "archive-2026"];

/// What one profile reads. `None` is a profile the service refuses.
type Access = Option<&'static [Ticket]>;

// What each profile reads is the service's decision.
fn access(profile: &str) -> Result<Access, UnknownProfileError> {
    match profile {
        "support" => Ok(Some(&[
            Ticket {
                id: "T-14",
                subject: "Missing export",
                workspace: "inbox",
            },
            Ticket {
                id: "T-18",
                subject: "Change of address",
                workspace: "archive-2026",
            },
        ])),
        "billing" => Ok(Some(&[
            Ticket {
                id: "B-03",
                subject: "Refund for March",
                workspace: "inbox",
            },
            Ticket {
                id: "B-07",
                subject: "Two invoices",
                workspace: "archive-2026",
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
    /// Reads the tickets of `workspace`, or of every workspace, if the service lets this profile.
    pub(crate) fn read(&self, workspace: Option<&str>) -> Result<Vec<Ticket>, Error> {
        READS.fetch_add(1, Ordering::Relaxed);
        let tickets = self.access.ok_or_else(AccessDeniedError::new)?;
        if workspace.is_some_and(|name| !WORKSPACES.contains(&name)) {
            return Err(UnknownWorkspaceError::new().into());
        }
        Ok(tickets
            .iter()
            .filter(|ticket| workspace.is_none_or(|name| ticket.workspace == name))
            .copied()
            .collect())
    }
}

/// Opens a connection. With no profile named, the service applies its own default.
pub(crate) fn open(profile: Option<&str>) -> Result<Connection, UnknownProfileError> {
    OPENS.fetch_add(1, Ordering::Relaxed);
    let access = access(profile.unwrap_or("support"))?;
    Ok(Connection { access })
}

/// A teaching aid: with `DESK_TRACE=1`, says how often this process called the service.
pub(crate) fn report_calls() {
    if std::env::var_os("DESK_TRACE").is_some_and(|value| value == "1") {
        let opens = OPENS.load(Ordering::Relaxed);
        let reads = READS.load(Ordering::Relaxed);
        eprintln!("service: opens {opens}, reads {reads}");
    }
}
