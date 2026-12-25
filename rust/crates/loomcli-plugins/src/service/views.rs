//! The service plugin's declared views.
//!
//! `service install` sends a [`ServiceInstallResult`] through the declared view
//! [`service_install`], `@loomcli/plugins/service/install`. An application replaces its text while
//! `service()` stays installed with `override_view(service_install(), View::new(…))`; the
//! replacement receives the whole result, the author's members included, and owns its own
//! escaping, layout, and final newline. The `json` view is unchanged.
//!
//! A result's notes are English, so a replacement prints each through
//! [`localized_text`](loomcli_core::localized_text), with `result.install` or `result.status`.
//!
//! ```
//! use loomcli_core::{Application, Command, Context, View, ViewContext, override_view};
//! use loomcli_plugins::service::service;
//! use loomcli_plugins::service::views::{
//!     ServiceStart, ServiceInstallResult, service_install,
//! };
//!
//! let serve = Command::new("serve").action(|context: Context| async move {
//!     context.out.print("serving").await
//! });
//! let application = Application::new("notes")
//!     .plugins((service("com.acme.notes", ["serve"]),))
//!     .overrides([override_view(
//!         service_install(),
//!         View::new(|result: &ServiceInstallResult, context: &ViewContext| {
//!             let label = context.style.escape(&result.install.label);
//!             match result.install.start {
//!                 ServiceStart::Now => format!("{label} is running.\n"),
//!                 _ => format!("{label} starts when you log in.\n"),
//!             }
//!         }),
//!     )])
//!     .command(serve);
//! # let _ = application;
//! ```
//!
//! `service status` sends a [`ServiceStatusResult`] through the declared view [`service_status`],
//! `@loomcli/plugins/service/status`, which an application replaces the same way.

use loomcli_core::{DeclaredView, View, view};

use super::install::install_text;
use super::status::status_text;
use crate::PACKAGE_NAME;

pub use super::install::{ServiceInstall, ServiceInstallResult, ServiceManager, ServiceStart};
pub use super::status::{ServiceLogs, ServiceSession, ServiceStatus, ServiceStatusResult};

/// The install view, `@loomcli/plugins/service/install`: a headline that says whether the service
/// started or starts at the next login, then the rows `unit`, `account`, `output`, `log`, `note`,
/// each string, number, or boolean member the `installed` callback added, and `next`.
pub fn service_install() -> DeclaredView<ServiceInstallResult> {
    view(
        &format!("{PACKAGE_NAME}/service/install"),
        View::new(install_text),
    )
}

/// The status view, `@loomcli/plugins/service/status`: `<label>: <summary>`, then the rows `unit`,
/// `account`, `output`, `log`, `note`, and each string, number, or boolean member the `status`
/// callback added.
pub fn service_status() -> DeclaredView<ServiceStatusResult> {
    view(
        &format!("{PACKAGE_NAME}/service/status"),
        View::new(status_text),
    )
}
