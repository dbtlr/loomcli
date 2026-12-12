//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, VoiceSinks, assert_crate};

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
        calls: &["directory_problem"],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
