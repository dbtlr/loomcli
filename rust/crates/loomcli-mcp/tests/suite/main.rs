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
#[path = "../http_support/mod.rs"]
mod http_support;

mod framing;
mod handshake;
mod http;
mod message_voice;
mod tools;
mod wire;
