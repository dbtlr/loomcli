//! The voice rules for this crate's messages.

use loomcli_voice::{VoiceSinks, assert_crate};

#[test]
fn message_voice() {
    assert_crate(env!("CARGO_MANIFEST_DIR"), &VoiceSinks::default(), &[]);
}
