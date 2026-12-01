//! The voice rules for this crate's messages.

use loomcli_voice::{Check, Pin, VoiceSinks, assert_crate};

const FAILURE_DERIVE: &str =
    "The Rust compiler reports this diagnostic about an invalid derive(Failure) declaration.";
const INPUTS_DERIVE: &str =
    "The Rust compiler reports this diagnostic about an invalid derive(Inputs) declaration.";

const PINS: &[Pin<'_>] = &[
    Pin::new(
        Check::Escaping,
        "messages.rs",
        "{name}",
        1,
        "The Rust compiler reports this diagnostic at the sentence constant's identifier.",
    ),
    Pin::new(
        Check::Gathering,
        "failure.rs",
        r#""`base` marks the field that holds the parent class's value, not the struct""#,
        1,
        FAILURE_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "failure.rs",
        r#""`{key}` is declared twice""#,
        1,
        FAILURE_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "failure.rs",
        r#""a failure class has one `#[failure(base)]` field""#,
        1,
        FAILURE_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "failure.rs",
        r#""a field's failure attribute is `#[failure(base)]`, on the field that holds the parent class's value""#,
        1,
        FAILURE_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "failure.rs",
        r#""expected `code`, `exit_code`, or `abstract`""#,
        1,
        FAILURE_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""`{key}` is a flag: write it alone, with no value""#,
        1,
        INPUTS_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""`{key}` is declared twice""#,
        1,
        INPUTS_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""`{key}` takes a value: write `{key} = …`""#,
        1,
        INPUTS_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""expected #[inputs(flatten)] on a field""#,
        1,
        INPUTS_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""expected `option_set`, `exclusive`, `one_required`, `required_together`, or `requires`""#,
        1,
        INPUTS_DERIVE,
    ),
    Pin::new(
        Check::Gathering,
        "inputs.rs",
        r#""unknown input fact `{key}`; the facts are {}""#,
        1,
        INPUTS_DERIVE,
    ),
];

#[test]
fn message_voice() {
    assert_crate(env!("CARGO_MANIFEST_DIR"), &VoiceSinks::default(), PINS);
}
