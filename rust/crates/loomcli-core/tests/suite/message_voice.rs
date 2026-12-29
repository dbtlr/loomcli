//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, Plain, VoiceSinks, assert_crate};

const FAILURE_TEXT: &str =
    "A usage or input failure's sentence or a Developer Diagnostic, which core escapes whole.";
const OUTPUT_LINE: &str = "The sentence repeats the name of a declared Command and counts of rows.";

/// Core's sentences are plain text. The one `FatalError` core words, `terminal_unavailable`, and
/// the incomplete-output line repeat only names the author declares.
const PLAIN: &[Plain<'_>] = &[
    Plain::file("commands/messages.rs", FAILURE_TEXT),
    Plain::file("failures/messages.rs", FAILURE_TEXT),
    Plain::file("failures/wording.rs", FAILURE_TEXT),
    Plain::file("inputs/messages.rs", FAILURE_TEXT),
    Plain::file("inputs/wording.rs", FAILURE_TEXT),
    Plain::file("output/messages.rs", OUTPUT_LINE),
    Plain::file("plugins/messages.rs", FAILURE_TEXT),
    Plain::file("plugins/wording.rs", FAILURE_TEXT),
];

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::Escaping,
        "failures/messages.rs",
        "{sentence}",
        1,
        "Composes the existing, possibly translated missing-subcommand sentence with its extra guidance.",
    ),
    Pin::new(
        Check::Escaping,
        "failures/wording.rs",
        "{line}",
        1,
        "The report prefixes each line of the rendered failure. The failure owns its text.",
    ),
    Pin::new(
        Check::Escaping,
        "failures/wording.rs",
        "{message}",
        2,
        "The default report writes the rendered failure text intact, including authored line breaks.",
    ),
    Pin::new(
        Check::Escaping,
        "failures/wording.rs",
        "{text}",
        1,
        "Developer Diagnostics add punctuation to the already escaped reason supplied by reason_of.",
    ),
    Pin::new(
        Check::Escaping,
        "inputs/messages.rs",
        "{issue}",
        1,
        "A validator owns the issue's sentence. The stdin frame preserves its line breaks.",
    ),
    Pin::new(
        Check::Escaping,
        "inputs/wording.rs",
        "{issue}",
        1,
        "A validator owns the issue's sentence. The input frame preserves its line breaks.",
    ),
    Pin::new(
        Check::Escaping,
        "plugins/wording.rs",
        "{lead}",
        1,
        "A caller composes the lead from fixed words and names it already quoted.",
    ),
    Pin::new(
        Check::Escaping,
        "plugins/wording.rs",
        "{own}",
        1,
        "The phrase holds names already quoted when it was built.",
    ),
    Pin::new(
        Check::Escaping,
        "plugins/wording.rs",
        "{place}",
        1,
        "A caller composes the lead from fixed words and names it already quoted.",
    ),
    Pin::new(
        Check::Escaping,
        "plugins/wording.rs",
        "{} => self.inside()",
        1,
        "The phrase holds names already quoted when it was built.",
    ),
    Pin::new(
        Check::Escaping,
        "plugins/wording.rs",
        "{} => self.text",
        1,
        "The phrase holds names already quoted when it was built.",
    ),
    Pin::new(
        Check::OutsideText,
        "commands/declaration.rs",
        "fault.message()",
        1,
        "The declaration panic carries the complete Developer Diagnostic for the author.",
    ),
    Pin::new(
        Check::OutsideText,
        "diagnostics/defect.rs",
        "defect.cause()",
        1,
        "Follows the defect's cause to build the Developer Diagnostic detail tree.",
    ),
    Pin::new(
        Check::OutsideText,
        "diagnostics/defect.rs",
        "failure.cause()",
        1,
        "Walks the failure's cause chain for the Developer Diagnostic.",
    ),
    Pin::new(
        Check::OutsideText,
        "diagnostics/defect.rs",
        "foreign.source()",
        1,
        "Starts traversal of the foreign error's causes for the Developer Diagnostic.",
    ),
    Pin::new(
        Check::OutsideText,
        "diagnostics/defect.rs",
        "inner.source()",
        1,
        "Continues traversal of the foreign error's causes for the Developer Diagnostic.",
    ),
    Pin::new(
        Check::OutsideText,
        "diagnostics/developer.rs",
        "defect.cause()",
        1,
        "Chooses evidence from the cause for the Developer Diagnostic.",
    ),
    Pin::new(
        Check::OutsideText,
        "failures/builtin.rs",
        "base.message",
        1,
        "Keeps the failure's own sentence when constructing its Developer Diagnostic parts.",
    ),
    Pin::new(
        Check::OutsideText,
        "failures/builtin.rs",
        "self.base.message",
        1,
        "Moves the failure's own sentence into the new shape of the same failure.",
    ),
    Pin::new(
        Check::OutsideText,
        "failures/class.rs",
        "root.message",
        1,
        "Implements the failure accessor over its own stored English message.",
    ),
    Pin::new(
        Check::OutsideText,
        "failures/form.rs",
        "failure.message()",
        1,
        "Writes the failure's own English text in its machine-readable form.",
    ),
    Pin::new(
        Check::OutsideText,
        "failures/wording.rs",
        "failure.message()",
        2,
        "Renders a failure's own fallback text and copies its reason into Developer Diagnostics and log fields.",
    ),
    Pin::new(
        Check::OutsideText,
        "inputs/declared.rs",
        "issue.message",
        1,
        "Uses the validator's own issue in the Developer Diagnostic for a declared value.",
    ),
    Pin::new(
        Check::OutsideText,
        "inputs/pass.rs",
        "issue.message",
        1,
        "The ignored-fill log event carries the validator's English issue as a field.",
    ),
    Pin::new(
        Check::OutsideText,
        "inputs/validation.rs",
        "other.message",
        1,
        "Compares the English text of two issues to determine equality.",
    ),
    Pin::new(
        Check::OutsideText,
        "inputs/validation.rs",
        "self.message",
        3,
        "Compares an issue's English text and uses it as the fallback when its phrase no longer matches.",
    ),
    Pin::new(
        Check::OutsideText,
        "invocation/run.rs",
        "context.message",
        1,
        "Passes the failure view's rendered message into core's default renderer.",
    ),
    Pin::new(
        Check::OutsideText,
        "output/log.rs",
        "error.source()",
        1,
        "Serializes a foreign error's cause as structured log data.",
    ),
    Pin::new(
        Check::OutsideText,
        "output/log.rs",
        "failure.cause()",
        1,
        "Serializes a failure's cause as structured log data.",
    ),
    Pin::new(
        Check::OutsideText,
        "output/log.rs",
        "form.message",
        1,
        "Copies the failure form's English message into the log event.",
    ),
    Pin::new(
        Check::OutsideText,
        "output/log.rs",
        "parts.message",
        1,
        "Moves the supplied English event text into the log event.",
    ),
    Pin::new(
        Check::OutsideText,
        "output/log_line.rs",
        "event.message",
        1,
        "Renders the log event's English template when there is no localized one.",
    ),
    Pin::new(
        Check::OutsideText,
        "plugins/extension.rs",
        "issue.message",
        1,
        "Escapes the validator's issue for a Developer Diagnostic about an extension value.",
    ),
];

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        plain: PLAIN,
        calls: &["Issue::new", "Message::new"],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
