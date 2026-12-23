//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, Plain, VoiceSinks, assert_crate};

const PLAIN: &[Plain<'_>] = &[Plain::file(
    "messages.rs",
    "A catalog sentence is an issue's, which core or a question escapes whole.",
)];

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::OutsideText,
        "codes.rs",
        "params.message",
        2,
        "Uses the author's declared pattern issue verbatim and checks whether it is empty.",
    ),
    Pin::new(
        Check::OutsideText,
        "fault.rs",
        "fault.message()",
        1,
        "The panic carries the complete Developer Diagnostic for a faulty validator declaration.",
    ),
    Pin::new(
        Check::OutsideText,
        "issues.rs",
        "self.message",
        1,
        "Calls the issue code's message factory to create its issue.",
    ),
    Pin::new(
        Check::OutsideText,
        "text.rs",
        "rule.message",
        1,
        "Copies the author's declared pattern issue into the issue code parameters.",
    ),
];

#[test]
fn message_voice() {
    // These functions format only numeric facts, including their fixed unit labels.
    let sinks = VoiceSinks {
        plain: PLAIN,
        calls: &["Issue::new"],
        wording: &[
            "calendar::format_time_of_day",
            "js::js_number",
            "span::format_bytes",
            "span::format_duration",
        ],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
