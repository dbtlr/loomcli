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

mod choices;
mod editing;
mod editor;
mod line_questions;
mod lists;
mod localization;
mod message_voice;
mod progress;
mod questions;
