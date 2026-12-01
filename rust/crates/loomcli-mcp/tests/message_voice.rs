//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, VoiceSinks, assert_crate};

const HTTP_PROTOCOL_TEXT: &str = "The HTTP transport supplies fixed protocol revisions, metadata keys, and header and body field names.";
const PROTOCOL_TEXT: &str =
    "The server supplies its fixed protocol revisions, metadata keys, and served method names.";

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::Escaping,
        "http/messages.rs",
        "{capabilities_key}",
        1,
        HTTP_PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "http/messages.rs",
        "{header}",
        2,
        HTTP_PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "http/messages.rs",
        "{revision}",
        2,
        HTTP_PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "http/messages.rs",
        "{source}",
        2,
        HTTP_PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "http/messages.rs",
        "{version_key}",
        1,
        HTTP_PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{capabilities_key}",
        1,
        PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{handshakes}",
        1,
        PROTOCOL_TEXT,
    ),
    Pin::new(Check::Escaping, "messages.rs", "{key}", 1, PROTOCOL_TEXT),
    Pin::new(Check::Escaping, "messages.rs", "{method}", 1, PROTOCOL_TEXT),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{revision}",
        3,
        PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{version_key}",
        1,
        PROTOCOL_TEXT,
    ),
    Pin::new(
        Check::OutsideText,
        "connection.rs",
        "update.message",
        1,
        "Copies the provided progress message into the notification payload.",
    ),
    Pin::new(
        Check::OutsideText,
        "json_rpc.rs",
        "error.message",
        1,
        "Serializes the ProtocolError's own sentence in the JSON-RPC error response.",
    ),
];

#[test]
fn message_voice() {
    let sinks = VoiceSinks {
        calls: &["refusal"],
        ..VoiceSinks::default()
    };
    assert_crate(env!("CARGO_MANIFEST_DIR"), &sinks, PINS);
}
