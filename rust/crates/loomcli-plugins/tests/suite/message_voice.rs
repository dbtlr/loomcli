//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, Plain, VoiceSinks, assert_crate};

const INPUT_FAILURE: &str =
    "An InputError's sentence or issue, which core or the suggestions view escapes whole.";
const REFRESH_LINE: &str =
    "The refresh writes the line to stderr itself, so it never enters marked text.";
const DIAGNOSTIC: &str = "A Developer Diagnostic's sentence, which core escapes whole.";
const ERROR_TEXT: &str = "An error's own text, which an author's code or a diagnostic reads.";
const PAGE_LINE: &str = "The help page escapes the line whole, and the man page writes it as roff.";
const VIEW_ROW: &str = "The text view escapes the row whole.";
const NOTE: &str = "The JSON view prints the note as it is, and the text view escapes it whole.";

/// The pack's plain text. Every other sentence is a `FatalError`'s, a lane message, or a hint.
/// The service plugin's `missing_sentence` and `installed_as_system_note` are status notes too, and
/// repeat only names the author or Loom chose.
const PLAIN: &[Plain<'_>] = &[
    Plain::new(
        "agent_hooks/messages.rs",
        &[
            "missing_note",
            "modified_note",
            "stale_note",
            "unrecorded_note",
        ],
        NOTE,
    ),
    Plain::new("agent_hooks/wording.rs", &["plain_child_words"], NOTE),
    Plain::new(
        "completion/messages.rs",
        &["completion_not_refreshed"],
        REFRESH_LINE,
    ),
    Plain::new(
        "completion/messages.rs",
        &["shell_issue", "shell_unknown"],
        INPUT_FAILURE,
    ),
    Plain::new(
        "config/messages.rs",
        &[
            "exclusive_file_options",
            "named_file_failure",
            "named_file_issue",
            "rejected_value",
            "strict_broken_file",
            "strict_option_issue",
            "strict_unknown_key",
        ],
        INPUT_FAILURE,
    ),
    Plain::file(
        "config/wording.rs",
        "The label and the issue text are parts of an input failure, a diagnostic, or a log field.",
    ),
    Plain::new(
        "format/messages.rs",
        &[
            "fields_need_encoding",
            "fields_without_selector",
            "format_issue",
            "joined",
            "quoted",
        ],
        INPUT_FAILURE,
    ),
    Plain::new("help/messages.rs", &["stdin_example"], PAGE_LINE),
    Plain::new(
        "installation/messages.rs",
        &[
            "startup_file_changed",
            "startup_file_encoding",
            "startup_file_unreadable",
        ],
        ERROR_TEXT,
    ),
    Plain::new(
        "logging/messages.rs",
        &[
            "append",
            "create_directory",
            "rotate",
            "unresolved_directory",
        ],
        ERROR_TEXT,
    ),
    Plain::new(
        "manpage/messages.rs",
        &["man_pages_not_refreshed"],
        REFRESH_LINE,
    ),
    Plain::new(
        "mcp/messages.rs",
        &["arguments_not_object", "unknown_tool", "unlisted_argument"],
        "The text answers an MCP client's request, so it never enters marked text.",
    ),
    Plain::new("mcp/messages.rs", &["tool_needs_terminal"], DIAGNOSTIC),
    Plain::new(
        "messages.rs",
        &[
            "exclusive_group",
            "listed",
            "one_required_group",
            "required_together_group",
            "requires_group",
        ],
        PAGE_LINE,
    ),
    Plain::new(
        "service/messages.rs",
        &[
            "linger",
            "log_above_log",
            "log_beside_output",
            "log_group",
            "log_unwritable",
            "no_session",
            "root_program",
            "timed_out",
            "unreadable",
        ],
        NOTE,
    ),
    Plain::new(
        "service/messages.rs",
        &[
            "installed_at_login",
            "installed_next",
            "installed_started",
            "installed_unit_row",
            "log_file_row",
            "output_row",
        ],
        VIEW_ROW,
    ),
    Plain::new(
        "self_update/messages.rs",
        &[
            "channel_conflict",
            "channel_conflict_issue",
            "refresh_notice_conflict",
        ],
        INPUT_FAILURE,
    ),
    Plain::new(
        "skills/messages.rs",
        &[
            "directory_missing",
            "directory_needs_project_install",
            "leave_out_directory",
            "directory_without_project",
            "directory_without_project_issue",
            "unknown_skill",
            "unknown_skill_issue",
        ],
        INPUT_FAILURE,
    ),
    Plain::new(
        "skills/messages.rs",
        &[
            "global_skill_missing",
            "global_skill_modified",
            "global_skill_outdated",
            "global_skill_unmanaged",
            "project_skill_missing",
            "project_skill_outdated",
            "project_skill_unmanaged",
            "skill_available",
        ],
        NOTE,
    ),
    Plain::new(
        "skills/messages.rs",
        &["skills_not_refreshed"],
        REFRESH_LINE,
    ),
    Plain::file(
        "skills/wording.rs",
        "A Developer Diagnostic's sentence, a line of a command reference, or a part of a note.",
    ),
    Plain::file(
        "suggestions/messages.rs",
        "The plugin's failure view escapes its lines whole.",
    ),
];

const COMMAND_ESCAPE: &str = "The phrase receives the command as a value. The sentence escapes the whole command when it displays it.";

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::Escaping,
        "config/messages.rs",
        "{issue}",
        1,
        "The option frame composes the existing localized configuration-file issue and preserves its text.",
    ),
    Pin::new(
        Check::Escaping,
        "config/wording.rs",
        "{expected}",
        3,
        "The drop rule relays the schema library's issue as plain text, as the reference does. The deserializer preserves the expectation supplied by serde or the schema.",
    ),
    Pin::new(
        Check::Escaping,
        "config/wording.rs",
        "{field}",
        3,
        "The deserializer preserves the reported key's spelling in the stored issue. The strict configuration report escapes the completed issue.",
    ),
    Pin::new(
        Check::Escaping,
        "config/wording.rs",
        "{name}",
        1,
        "The deserializer preserves the schema's variant names in the stored issue. The strict configuration report escapes the completed issue.",
    ),
    Pin::new(
        Check::Escaping,
        "config/wording.rs",
        r#"{} => variants.join("|")"#,
        1,
        "Joins the quoted variant names as the deserializer stores them. The strict configuration report escapes the completed issue.",
    ),
    Pin::new(
        Check::Escaping,
        "help/messages.rs",
        "{command}",
        1,
        "The reference inserts the command after the view escapes and styles it, preserving its markup.",
    ),
    Pin::new(
        Check::Escaping,
        "help/messages.rs",
        "{value}",
        2,
        "The reference repeats the default or implied value as prepared by the view. That step escapes line terminators and preserves tabs.",
    ),
    Pin::new(
        Check::Escaping,
        "help/messages.rs",
        "{message}",
        1,
        "The reference repeats the author's deprecation note after the view turns line breaks into spaces. Tabs remain as written.",
    ),
    Pin::new(
        Check::Escaping,
        "help/messages.rs",
        "{noun}",
        1,
        "The reference repeats the previously rendered noun phrase as written.",
    ),
    Pin::new(
        Check::Escaping,
        "help/messages.rs",
        "{values}",
        1,
        "The reference repeats the already formatted closed-set list as written. Listing handles quoting, line terminators, and C0, DEL, and C1 controls.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/drop.rs",
        "error.message",
        2,
        "Carries the schema library's plain issue text through the drop result or removal, matching the reference's treatment of Zod issues.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/drop.rs",
        "self.message",
        1,
        "Implements Display for the stored issue, which can hold Loom's wording or a custom serde issue.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/mod.rs",
        r#"plugin
            .extensions([CONFIG_INPUT])
            .on_graph_built(move |graph| {
                links::judge_links(graph)?;
                settings.strict.judge_schema(graph)
            })
            .source(source)"#,
        1,
        "Registers the configuration source on the plugin builder.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/shared.rs",
        "removal.message",
        2,
        "Relays the schema library's plain issue text inside the configuration report.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/source.rs",
        "issue.message",
        1,
        "The ignored-option log event carries the validator's English issue as a field.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/strict.rs",
        "issue.message",
        1,
        "Preserves the validator's issue as plain text when it has no phrase.",
    ),
    Pin::new(
        Check::OutsideText,
        "logging/otel.rs",
        "defect.message",
        1,
        "Copies the defect's reason into the OpenTelemetry exception field.",
    ),
    Pin::new(
        Check::OutsideText,
        "logging/otel.rs",
        "event.message",
        1,
        "Copies the English event template into the OpenTelemetry body.",
    ),
    Pin::new(
        Check::OutsideText,
        "suggestions.rs",
        "context.message",
        1,
        "The failure view falls back to the rendered failure message.",
    ),
    Pin::new(
        Check::OutsideText,
        "suggestions.rs",
        "input.message()",
        2,
        "Uses the failure's original message as the lookup key for its recorded suggestion.",
    ),
    Pin::new(
        Check::OutsideText,
        "suggestions/values.rs",
        "issue.message",
        2,
        "Checks the issue's line shape and keeps its validator text when it has no phrase.",
    ),
    Pin::new(
        Check::Gathering,
        "self_update/request.rs",
        r#""Invalid URL: {error}""#,
        1,
        "Recreates the reference URL parser error as the foreign cause of an invalid redirect target.",
    ),
    Pin::new(
        Check::Gathering,
        "self_update/resolve.rs",
        r#""Invalid URL: {error}""#,
        1,
        "Recreates the reference URL parser error as the foreign cause of a malformed release URL.",
    ),
    Pin::new(
        Check::Escaping,
        "self_update/wording.rs",
        "{name}",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "self_update/wording.rs",
        "{formula}",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "self_update/wording.rs",
        "{package}",
        2,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "self_update/wording.rs",
        "{version}",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{name}",
        2,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{install}",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{skill}",
        2,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{agent}",
        1,
        "A fixed option spelling followed by one of the two fixed target names.",
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{} => target.as_str()",
        2,
        "One of the two fixed target names.",
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{} => agent.spelling",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{} => options.agent.spelling",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{} => options.force.spelling",
        1,
        COMMAND_ESCAPE,
    ),
    Pin::new(
        Check::Escaping,
        "skills/wording.rs",
        "{byte:03o}",
        1,
        "The shell argument encodes one native byte as three octal digits. The field can only emit digits 0 through 7.",
    ),
    Pin::new(
        Check::OutsideText,
        "config/settings.rs",
        "FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "dotenv.rs",
        "loomcli_core::FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "self_update/attestation/mod.rs",
        "FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "self_update.rs",
        "FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "service/settings.rs",
        "FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "skills/settings.rs",
        "FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "version.rs",
        "loomcli_core::FailureFacts::message(&fault)",
        1,
        "The panic carries the complete Developer Diagnostic for an invalid plugin declaration.",
    ),
];

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        plain: PLAIN,
        calls: &["directory_problem"],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
