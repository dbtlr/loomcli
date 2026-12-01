//! The sentences of core's signal handling, as a log event reads them.

#[loomcli_core::messages(module = "signals")]
mod sentences {
    /// What a handler's panic reads as when it carried no message.
    pub(super) const HANDLER_PANICKED: &str = "The handler panicked.";
}
