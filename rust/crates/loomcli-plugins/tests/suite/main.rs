//! Consolidated integration test suite.

#![allow(
    dead_code,
    missing_docs,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::type_complexity
)]

#[cfg(all(feature = "agent-hooks", feature = "format", feature = "verbose"))]
#[path = "../agent_hooks_support/mod.rs"]
mod agent_hooks_support;
#[cfg(feature = "completion")]
#[path = "../completion_support/mod.rs"]
mod completion_support;
#[cfg(feature = "config")]
#[path = "../config_support/mod.rs"]
mod config_support;
#[cfg(feature = "help")]
#[path = "../help_support/mod.rs"]
mod help_support;
#[cfg(feature = "logging")]
#[path = "../logging_support/mod.rs"]
mod logging_support;
#[cfg(feature = "manifest")]
#[path = "../manifest_support/mod.rs"]
mod manifest_support;
#[cfg(all(feature = "manpage", feature = "help"))]
#[path = "../manpage_support/mod.rs"]
mod manpage_support;
#[cfg(feature = "mcp")]
#[path = "../mcp_support/mod.rs"]
mod mcp_support;
#[cfg(target_os = "linux")]
mod native_pair;
#[cfg(any(feature = "box", feature = "records", feature = "table"))]
#[path = "../pack_support/mod.rs"]
mod pack_support;
#[cfg(all(feature = "self-update-attestation", feature = "verbose"))]
#[path = "../self_update_attestation_support/mod.rs"]
mod self_update_attestation_support;
#[cfg(any(feature = "self-update", feature = "self-update-attestation"))]
#[path = "../self_update_support/mod.rs"]
mod self_update_support;
#[cfg(feature = "service")]
#[path = "../service_support/mod.rs"]
mod service_support;
#[cfg(feature = "skills")]
#[path = "../skills_support/mod.rs"]
mod skills_support;

#[cfg(all(
    feature = "agent-hooks",
    feature = "completion",
    feature = "manpage",
    feature = "skills"
))]
#[path = "../turns_support/mod.rs"]
mod turns_support;

#[cfg(all(feature = "agent-hooks", feature = "format", feature = "verbose"))]
mod agent_hooks;
#[cfg(all(feature = "agent-hooks", feature = "format", feature = "verbose"))]
mod agent_hooks_text;
#[cfg(feature = "completion")]
mod completion_install;
#[cfg(feature = "completion")]
mod completion_protocol;
#[cfg(feature = "completion")]
mod completion_scripts;
#[cfg(all(feature = "config-toml", feature = "config-yaml"))]
mod config_formats;
#[cfg(feature = "config")]
mod config_lookup;
#[cfg(feature = "config")]
mod config_rename;
#[cfg(feature = "config")]
mod config_schema;
#[cfg(all(feature = "color", feature = "theme"))]
mod controls_color;
#[cfg(feature = "plain")]
mod controls_plain;
#[cfg(feature = "suggestions")]
mod controls_suggestions;
#[cfg(feature = "version")]
mod controls_version;
#[cfg(feature = "dotenv")]
mod dotenv_plugin;
#[cfg(all(
    feature = "external-commands",
    feature = "help",
    feature = "suggestions"
))]
mod external_commands;
#[cfg(feature = "format")]
mod format_beside_own_views;
#[cfg(feature = "format")]
mod format_fields;
#[cfg(feature = "format")]
mod format_plugin;
#[cfg(feature = "format")]
mod format_rename;
#[cfg(feature = "format-views")]
mod format_views;
#[cfg(feature = "help")]
mod help_command;
#[cfg(feature = "help")]
mod help_markdown;
#[cfg(feature = "help")]
mod help_page;
#[cfg(feature = "format")]
mod host_selected_options;
#[cfg(all(
    feature = "completion",
    feature = "manpage",
    feature = "skills",
    feature = "verbose"
))]
mod installation_events;
#[cfg(feature = "installation")]
mod installation_refresh;
#[cfg(all(
    feature = "skills",
    feature = "agent-hooks",
    feature = "format",
    feature = "verbose"
))]
mod installed_commands;
#[cfg(all(feature = "help", feature = "localization", feature = "suggestions"))]
mod installed_help;
#[cfg(feature = "skills")]
mod installed_skills;
#[cfg(feature = "localization")]
mod localization;
#[cfg(feature = "logging")]
mod logging_controls;
#[cfg(feature = "logging")]
mod logging_owner;
#[cfg(feature = "logging")]
mod logging_place;
#[cfg(feature = "logging")]
mod logging_records;
#[cfg(feature = "manifest")]
mod manifest_document;
#[cfg(all(feature = "manpage", feature = "help"))]
mod manpage_generate;
#[cfg(all(feature = "manpage", feature = "help"))]
mod manpage_install;
#[cfg(all(feature = "mcp", feature = "help", feature = "format"))]
mod mcp_caller_routes;
#[cfg(feature = "mcp")]
mod mcp_calls;
#[cfg(all(feature = "mcp", feature = "help", feature = "format"))]
mod mcp_exposure;
#[cfg(all(feature = "mcp", feature = "verbose"))]
mod mcp_http;
#[cfg(feature = "mcp")]
mod mcp_listing;
mod message_voice;
#[cfg(feature = "box")]
mod pack_box;
#[cfg(feature = "records")]
mod pack_records;
#[cfg(feature = "table")]
mod pack_table;
#[cfg(all(
    feature = "format",
    feature = "help",
    feature = "manifest",
    feature = "completion",
    feature = "manpage",
    feature = "skills",
    feature = "plain"
))]
mod piped_views;
#[cfg(all(
    feature = "format",
    feature = "help",
    feature = "manifest",
    feature = "completion",
    feature = "manpage",
    feature = "skills",
    feature = "suggestions",
    feature = "config",
    feature = "agent-hooks",
    feature = "mcp",
    feature = "verbose",
    feature = "color",
    feature = "interaction",
    feature = "version",
    feature = "localization"
))]
mod removed_options;
#[cfg(all(feature = "self-update-attestation", feature = "verbose"))]
mod self_update_attestation;
#[cfg(all(feature = "self-update", feature = "verbose"))]
mod self_update_cargo_notice;
#[cfg(feature = "self-update")]
mod self_update_command;
#[cfg(all(feature = "self-update", feature = "verbose"))]
mod self_update_tag_prefix;
#[cfg(feature = "service")]
mod service_install;
#[cfg(feature = "service")]
mod service_session;
#[cfg(feature = "service")]
mod service_status;
#[cfg(feature = "service")]
mod service_waiting;
#[cfg(feature = "skills")]
mod skills_by_name;
#[cfg(feature = "skills")]
mod skills_loading;
#[cfg(feature = "skills")]
mod skills_project;
#[cfg(all(
    feature = "agent-hooks",
    feature = "completion",
    feature = "manpage",
    feature = "skills"
))]
mod taking_turns;
