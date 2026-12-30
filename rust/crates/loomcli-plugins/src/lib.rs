//! Every first-party Loom CLI plugin and the pack views, one Cargo feature each.
//!
//! Depending on the crate installs nothing, and it has no default features: an application turns
//! on the features of the plugins it names and lists them in `Application::plugins`. A plugin that
//! defines extensions keeps their descriptors in its `extension` module behind its own feature
//! (`help-extension`, `manifest-extension`, ...), so a crate that supplies a value to a sibling's
//! extension compiles the descriptors without the sibling. A plugin that declares views keeps them
//! in its `views` module behind its `-views` feature.
#![forbid(unsafe_code)]

/// The package part of every identity the pack declares: `@loomcli/plugins/<plugin>`.
pub const PACKAGE_NAME: &str = "@loomcli/plugins";

#[cfg(feature = "agent-hooks")]
pub mod agent_hooks;
#[cfg(any(feature = "completion", feature = "help-views"))]
mod aliases;
// The labeled rows under a status headline.
#[cfg(any(feature = "agent-hooks", feature = "service", feature = "skills"))]
mod aligned_rows;
#[cfg(feature = "background")]
pub mod background;
#[cfg(feature = "box")]
pub mod boxed;
#[cfg(feature = "installation")]
mod change_events;
#[cfg(any(
    feature = "completion",
    feature = "help-views",
    feature = "suggestions"
))]
mod closed_set;
#[cfg(feature = "color")]
pub mod color;
#[cfg(any(feature = "completion", feature = "completion-extension"))]
pub mod completion;
#[cfg(any(feature = "config", feature = "config-extension"))]
pub mod config;
#[cfg(feature = "dotenv")]
pub mod dotenv;
#[cfg(feature = "external-commands")]
pub mod external_commands;
#[cfg(any(feature = "format", feature = "format-views"))]
pub mod format;
// The JSON text the formatter's views, the manifest, and the installation record write:
// `JSON.stringify`'s bytes. The last two write no failures, so a build without the format views
// leaves the failure type unread.
#[cfg(any(
    feature = "format-views",
    feature = "manifest",
    feature = "installation"
))]
#[cfg_attr(not(feature = "format-views"), allow(dead_code))]
mod encode;
#[cfg(feature = "heading")]
pub mod heading;
#[cfg(any(feature = "help", feature = "help-extension", feature = "help-views"))]
pub mod help;
#[cfg(feature = "installation")]
mod installation;
#[cfg(feature = "installation")]
#[doc(hidden)]
pub use installation::test_support as installation_test_support;
#[cfg(feature = "interaction")]
pub mod interaction;
// The configuration plugin reads JSON with comments, and the installation module strict JSON.
#[cfg(any(feature = "config", feature = "installation"))]
mod json_scan;
#[cfg(any(
    feature = "box",
    feature = "heading",
    feature = "list",
    feature = "prose",
    feature = "records",
    feature = "rule",
    feature = "step",
    feature = "table",
    feature = "version-views"
))]
// Each view reads the parts of the layout it draws with, so a build of fewer views leaves some unread.
#[cfg_attr(
    not(all(
        feature = "box",
        feature = "heading",
        feature = "list",
        feature = "prose",
        feature = "records",
        feature = "rule",
        feature = "table"
    )),
    allow(dead_code)
)]
mod layout;
#[cfg(feature = "list")]
pub mod list;
#[cfg(feature = "localization")]
pub mod localization;
#[cfg(any(feature = "logging", feature = "logging-extension"))]
pub mod logging;
#[cfg(any(feature = "manifest", feature = "manifest-extension"))]
pub mod manifest;
#[cfg(feature = "manpage")]
pub mod manpage;
#[cfg(feature = "markdown")]
// The help page and the man page each read a different part of the tree, and a build of the
// internal feature alone reads none of it.
#[cfg_attr(
    not(all(feature = "help-views", feature = "manpage")),
    allow(dead_code)
)]
mod markdown;
#[cfg(any(feature = "mcp", feature = "mcp-extension"))]
pub mod mcp;
#[cfg(any(
    feature = "completion-extension",
    feature = "format-views",
    feature = "manifest",
    feature = "installation",
    feature = "records",
    feature = "help-views"
))]
mod messages;
#[cfg(any(feature = "help-views", feature = "manifest"))]
mod option_groups;
#[cfg(any(
    feature = "agent-hooks",
    feature = "config",
    feature = "format",
    feature = "mcp",
    feature = "self-update",
    feature = "service",
    feature = "skills"
))]
mod own_spelling;
#[cfg(feature = "plain")]
pub mod plain;
#[cfg(any(feature = "agent-hooks", feature = "config"))]
mod position;
#[cfg(feature = "prose")]
pub mod prose;
#[cfg(feature = "records")]
pub mod records;
#[cfg(feature = "rule")]
pub mod rule;
#[cfg(feature = "self-update")]
pub mod self_update;
#[cfg(feature = "service")]
pub mod service;
#[cfg(any(
    feature = "agent-hooks",
    feature = "completion",
    feature = "manpage",
    feature = "service",
    feature = "skills"
))]
// The man page uses only `fish_quoted`, and the agent hooks, service and skills only `shell_word`; the other
// quoting forms serve the completion scripts.
#[cfg_attr(not(feature = "completion"), allow(dead_code))]
mod shell_quoting;
#[cfg(feature = "skills")]
pub mod skills;
#[cfg(all(feature = "skills-extension", not(feature = "skills")))]
pub mod skills {
    //! Command guidance declarations for generated skill references.

    pub mod extension;
}
#[cfg(feature = "step")]
pub mod step;
#[cfg(feature = "suggestions")]
pub mod suggestions;
#[cfg(feature = "table")]
pub mod table;
#[cfg(feature = "theme")]
pub mod theme;
#[cfg(feature = "verbose")]
pub mod verbose;
#[cfg(any(feature = "version", feature = "version-views"))]
pub mod version;
#[cfg(any(
    feature = "config",
    feature = "dotenv",
    feature = "external-commands",
    feature = "format",
    feature = "help",
    feature = "help-views",
    feature = "installation",
    feature = "logging"
))]
mod wording;

loomcli_core::message_registry!("loomcli-plugins", {
    #[cfg(any(feature = "completion-extension", feature = "format-views", feature = "manifest", feature = "installation", feature = "records", feature = "help-views"))]
    common => messages,
    #[cfg(feature = "agent-hooks")]
    agent_hooks => agent_hooks::messages,
    #[cfg(feature = "background")]
    background => background::messages,
    #[cfg(feature = "completion")]
    completion => completion::messages,
    #[cfg(feature = "config")]
    config => config::messages,
    #[cfg(feature = "dotenv")]
    dotenv => dotenv::messages,
    #[cfg(feature = "external-commands")]
    external_commands => external_commands::messages,
    #[cfg(feature = "format")]
    format => format::messages,
    #[cfg(feature = "help-views")]
    help => help::messages,
    #[cfg(feature = "installation")]
    installation => installation::messages,
    #[cfg(any(feature = "logging", feature = "logging-extension"))]
    logging => logging::messages,
    #[cfg(feature = "manpage")]
    manpage => manpage::messages,
    #[cfg(feature = "mcp")]
    mcp => mcp::messages,
    #[cfg(feature = "self-update")]
    self_update => self_update::messages,
    #[cfg(feature = "self-update-attestation")]
    attestation => self_update::attestation::messages,
    #[cfg(feature = "service")]
    service => service::messages,
    #[cfg(feature = "skills")]
    skills => skills::messages,
    #[cfg(feature = "suggestions")]
    suggestions => suggestions::messages,
    #[cfg(feature = "version-views")]
    version => version::messages,
});
