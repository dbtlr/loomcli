//! Check the operator sentences printed by the Cargo launcher.
use loomcli_voice::{Plain, VoiceSinks, assert_crate};

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        plain: &[Plain::file(
            "messages.rs",
            "Launcher errors go directly to stderr.",
        )],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, &[]);
}
