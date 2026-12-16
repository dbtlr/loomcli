//! jsonkit's view overrides.

use loomcli_core::{FailureView, FatalError};

/// Prints the localized fatal message alone. Core resolves the message's style frames for stderr.
pub fn fatal_error() -> FailureView<FatalError> {
    FailureView::new(|_, context| format!("{}\n", context.message))
}
