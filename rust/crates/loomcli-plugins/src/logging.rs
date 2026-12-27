//! Ordered logging destinations and the logging file fact.

#[cfg(feature = "logging")]
mod created;
mod directory;
mod error;
pub mod extension;
#[cfg(feature = "logging")]
mod file;
pub(crate) mod messages;
#[cfg(feature = "logging")]
mod otel;
mod place;
#[cfg(feature = "logging")]
mod plugin;
#[cfg(feature = "logging")]
mod record;
mod resolution;
mod system_service;

#[cfg(feature = "service")]
pub(crate) use self::directory::system_directory;
pub use self::error::{LoggingError, LoggingErrorKind};
#[cfg(feature = "logging")]
pub use self::extension::LogVariable;
#[cfg(feature = "logging")]
pub use self::otel::{OpenTelemetryDestination, OpenTelemetryLogRecord};
pub use self::place::{LogPlaceChoices, LogPlaceContext};
#[cfg(feature = "logging")]
pub use self::plugin::{
    ConsoleDestination, FailureHint, FileDestination, LogTarget, Logging, LoggingDestination,
    MultipleDestinations, SingleDestination, logging,
};
#[cfg(feature = "service")]
pub(crate) use self::resolution::resolve_files;
#[cfg(feature = "service")]
pub(crate) use self::system_service::{system_service_value, system_service_variable};
