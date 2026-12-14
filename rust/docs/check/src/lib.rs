//! Compiles the Rust examples of the documentation and of the Rust authoring skill.
//!
//! Each Markdown page below is included as the documentation of an item that exists only under
//! `cfg(doctest)`, so `cargo test --doc` compiles and runs every Rust block the page holds. The
//! README's application is also `examples/wordlen.rs`, which `tests/readme.rs` keeps identical to
//! the README's block.
#![forbid(unsafe_code)]

/// README.md.
#[cfg(doctest)]
#[doc = include_str!("../../../README.md")]
pub struct Readme;

/// docs/guide/application.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/application.md")]
pub struct GuideApplication;

/// docs/guide/plugins.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/plugins.md")]
pub struct GuidePlugins;

/// docs/guide/writing-a-plugin.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/writing-a-plugin.md")]
pub struct GuideWritingAPlugin;

/// docs/guide/agents.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/agents.md")]
pub struct GuideAgents;

/// docs/guide/shipping.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/shipping.md")]
pub struct GuideShipping;

/// docs/guide/from-typescript.md.
#[cfg(doctest)]
#[doc = include_str!("../../guide/from-typescript.md")]
pub struct GuideFromTypescript;

/// skills/loom-rust/SKILL.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/SKILL.md")]
pub struct SkillRust;

/// skills/loom-rust/references/structure.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/structure.md")]
pub struct SkillRustStructure;

/// skills/loom-rust/references/middleware-and-actions.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/middleware-and-actions.md")]
pub struct SkillRustMiddlewareAndActions;

/// skills/loom-rust/references/results-and-failures.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/results-and-failures.md")]
pub struct SkillRustResultsAndFailures;

/// skills/loom-rust/references/testing.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/testing.md")]
pub struct SkillRustTesting;

/// skills/loom-rust/references/toolchain.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/toolchain.md")]
pub struct SkillRustToolchain;

/// skills/loom-rust/references/shipping.md.
#[cfg(doctest)]
#[doc = include_str!("../../../skills/loom-rust/references/shipping.md")]
pub struct SkillRustShipping;
