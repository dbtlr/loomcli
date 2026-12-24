//! Consolidated integration test suite.

#![allow(
    dead_code,
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::type_complexity
)]

mod assert_assembles;
#[cfg(feature = "skills")]
mod assert_skills_match;
mod message_voice;
mod mock_process;
mod mock_runs;
