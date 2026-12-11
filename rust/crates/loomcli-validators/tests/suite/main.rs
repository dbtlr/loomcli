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

mod bytes;
mod custom_pipe;
mod date_time;
mod duration;
mod message_voice;
mod network;
mod numbers;
#[cfg(unix)]
mod path;
mod text;
mod url_uuid_date;
