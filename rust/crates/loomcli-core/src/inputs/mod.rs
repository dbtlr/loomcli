//! Options, arguments, option groups, input sources, validation, and content inputs.
//!
//! The dynamic builders ([`Opt`], [`Arg`]) are the one runtime representation of an input.
//! `#[derive(Inputs)]` expands a struct to calls on them through [`Declarations`] and to a typed
//! extraction from [`InputValues`], so an action reads typed fields while plugins read by name.

mod arguments;
pub(crate) mod collisions;
pub(crate) mod content;
pub(crate) mod declared;
pub(crate) mod groups;
pub(crate) mod interaction;
pub(crate) mod messages;
pub(crate) mod option_edits;
mod options;
pub(crate) mod pass;
pub(crate) mod sources;
pub(crate) mod table;
mod typed;
mod validation;
mod wording;

pub(crate) use wording::CallerInput;
pub use wording::{GroupMembers, InputSubject, OptionFix};

pub use arguments::{Arg, ArgumentDecl, ContentArg, StringArg};
pub use content::{Content, ContentKind, Stdin};
pub use interaction::{
    ValueLink, missing_input_error, question_validation_context, validate_linked_value,
};
pub use option_edits::{
    EditGlobals, EditOptions, OptionEdit, OptionEditor, OptionEdits, PluginEdits,
};
pub use options::{
    BooleanOpt, ContentOpt, CountOpt, DefaultValue, GlobalOptionDecl, Opt, OptionDecl, Polarity,
    StringOpt,
};
pub(crate) use typed::DeclarationCall;
pub(crate) use typed::input_read;
pub use typed::{
    Declarations, FromInputValue, GlobalInputs, InputValues, Inputs, IntoInputValue, IsType,
    NoInputs, OptionSetInputs, Required, SuppliedInputs, SuppliedValue, assert_string_input,
    assert_validator_output,
};
pub use validation::{
    InputIdentity, InputKind, InputProblem, Issue, OmissionValidator, PathSegment,
    ValidationContext, ValidationFacts, ValidationPhase, Validator, issue_path, validation_context,
};

/// Formats an argument for a diagnostic, without surrounding quotes. Non-Unicode
/// bytes appear as `\xFF`. Use the original OS word for file system operations.
#[must_use]
pub fn display_word(word: &std::ffi::OsStr) -> String {
    use std::fmt::Write;

    let mut text = String::with_capacity(word.len());
    for chunk in word.as_encoded_bytes().utf8_chunks() {
        text.push_str(chunk.valid());
        for byte in chunk.invalid() {
            let _ = write!(text, "\\x{byte:02X}");
        }
    }
    text
}
