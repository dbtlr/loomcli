//! The service plugin's declared views.
//!
//! `service install` sends a [`ServiceInstallResult`] through the declared view
//! [`service_install`], `@loomcli/plugins/service/install`. An application replaces its text while
//! `service()` stays installed with `override_view(service_install(), View::new(…))`; the
//! replacement receives the whole result, the author's members included, and owns its own
//! escaping, layout, and final newline. The `json` view is unchanged.
//!
//! ```
//! use loomcli_core::{Application, View, ViewContext, override_view};
//! use loomcli_plugins::service::service;
//! use loomcli_plugins::service::views::{
//!     ServiceActivation, ServiceInstallResult, service_install,
//! };
//!
//! let application = Application::new("notes")
//!     .plugins((service("com.acme.notes", ["serve"]),))
//!     .overrides([override_view(
//!         service_install(),
//!         View::new(|result: &ServiceInstallResult, context: &ViewContext| {
//!             let label = context.style.escape(&result.install.label);
//!             match result.install.activation {
//!                 ServiceActivation::Started => format!("{label} is running.\n"),
//!                 _ => format!("{label} starts when you log in.\n"),
//!             }
//!         }),
//!     )]);
//! # let _ = application;
//! ```

use loomcli_core::{DeclaredView, View, view};

use super::install::install_text;
use crate::PACKAGE_NAME;

pub use super::install::{ServiceActivation, ServiceInstall, ServiceInstallResult, ServiceManager};
pub use super::status::{ServiceLogs, ServiceSession};

/// The install view, `@loomcli/plugins/service/install`: a headline that says whether the service
/// started or starts at the next login, then the rows `unit`, `output`, `log`, `note`, each string,
/// number, or boolean member the `installed` callback added, and `next`.
pub fn service_install() -> DeclaredView<ServiceInstallResult> {
    view(
        &format!("{PACKAGE_NAME}/service/install"),
        View::new(install_text),
    )
}
