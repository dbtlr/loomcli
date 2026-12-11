//! Consolidated integration test suite.

#![allow(
    dead_code,
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::type_complexity
)]

#[path = "../common/mod.rs"]
mod common;

mod message_voice;
mod policy;
mod style;
mod theme;
mod wrap;
