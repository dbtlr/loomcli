//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, Plain, VoiceSinks, assert_crate};

const PLAIN: &[Plain<'_>] = &[Plain::file(
    "messages.rs",
    "An assertion's sentence is a panic message, which the test runner prints.",
)];

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::OutsideText,
        "contexts.rs",
        "failure.message()",
        1,
        "Copies the supplied failure's own message into a mock view context.",
    ),
    Pin::new(
        Check::OutsideText,
        "contexts.rs",
        "fault.message()",
        1,
        "The fixture panic carries the Developer Diagnostic if its default graph fails to build.",
    ),
    Pin::new(
        Check::OutsideText,
        "lib.rs",
        "fault.message()",
        1,
        "The assembly test reports the application's existing Developer Diagnostics.",
    ),
    Pin::new(
        Check::OutsideText,
        "skills.rs",
        "fault.message()",
        1,
        "The skills assertion panic carries the application's existing Developer Diagnostic.",
    ),
];

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        plain: PLAIN,
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
