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

// The registry of the phrases `localization` says.
loomcli_core::message_registry!("localization-test", { notes => localization::messages });

mod content;
mod declarations;
mod diagnostics;
mod failures;
mod hooks;
mod inspect;
mod invoke;
mod localization;
mod message_voice;
mod middleware;
#[cfg(unix)]
mod native_env;
#[cfg(target_os = "linux")]
mod native_folders;
mod option_edits;
mod option_exposure;
mod option_removal;
mod option_spellings;
mod output;
mod own_names;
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
