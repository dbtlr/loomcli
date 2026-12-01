//! The sentences of core's run-wide machinery, as a log event reads them.

#[loomcli_core::messages(module = "common")]
mod sentences {
    pub(crate) const SHUTDOWN_HANDLER_FAILED: &str = "A shutdown handler failed.";

    pub(crate) const SUSPEND_HANDLER_FAILED: &str = "A suspend handler failed.";

    pub(crate) const RESUME_HANDLER_FAILED: &str = "A resume handler failed.";
}
