//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, VoiceSinks, assert_crate};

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
    assert_crate(env!("CARGO_MANIFEST_DIR"), &VoiceSinks::default(), PINS);
}
