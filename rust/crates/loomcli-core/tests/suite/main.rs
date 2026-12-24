//! Consolidated integration test suite.

#![allow(
    dead_code,
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::type_complexity
)]

#[path = "../support/mod.rs"]
mod support;

mod content;
mod declarations;
mod diagnostics;
mod failures;
mod hooks;
mod inspect;
mod invoke;
mod message_voice;
mod middleware;
#[cfg(unix)]
mod native_env;
#[cfg(target_os = "linux")]
mod native_folders;
mod output;
mod parse;
mod plugins;
mod providers;
mod release_facts;
mod results;
mod routing;
mod shutdown;
mod spawn;
mod unknown_option;
mod validation;
