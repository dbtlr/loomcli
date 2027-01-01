//! The sentences of the files at the top of `src`, which several plugins share.

#[cfg(feature = "help-views")]
use loomcli_core::escape_control_characters;

#[loomcli_core::messages(module = "common")]
mod sentences {
    #[cfg(feature = "completion-extension")]
    pub(crate) const EXPECTED_TRUE: &str = "Expected true.";
    #[cfg(any(
        feature = "format-views",
        feature = "manifest",
        feature = "installation"
    ))]
    pub(crate) const INVALID_SERIALIZER_UTF8: &str = "the serializer wrote invalid UTF-8";
    /// The sentence both encode failures start with. The engine's reason differs between libraries and
    /// can hold data, so it stays on the error's source and out of the message.
    #[cfg(any(
        feature = "format-views",
        feature = "manifest",
        feature = "installation"
    ))]
    #[cfg_attr(not(feature = "format-views"), allow(dead_code))]
    pub(crate) const ENCODE_FAILURE: &str =
        "The value cannot be encoded as JSON. Emit plain JSON data from the action.";

    #[cfg(feature = "installation")]
    pub(crate) const FILE_WRITTEN: &str = "File written.";
    #[cfg(feature = "installation")]
    pub(crate) const FILE_REMOVED: &str = "File removed.";
    #[cfg(feature = "installation")]
    pub(crate) const PROGRAM_RUN: &str = "Program run.";
    #[cfg(all(feature = "installation", any(feature = "self-update", test)))]
    pub(crate) const BINARY_REPLACED: &str = "Binary replaced.";

    #[cfg(feature = "help-views")]
    fn listed(names: &[String]) -> String {
        match names {
            [only] => escape_control_characters(only),
            [first, second] => format!(
                "{} and {}",
                escape_control_characters(first),
                escape_control_characters(second)
            ),
            [rest @ .., last] => format!(
                "{}, and {}",
                escape_control_characters(&rest.join(", ")),
                escape_control_characters(last)
            ),
            [] => String::new(),
        }
    }

    #[cfg(feature = "help-views")]
    fn caveat(accepts_stdin: bool) -> &'static str {
        if accepts_stdin {
            " (piped stdin does not count)"
        } else {
            ""
        }
    }

    #[cfg(feature = "help-views")]
    pub(crate) fn exclusive_group(members: &[String], stdin: bool) -> String {
        format!("Use at most one of {}{}.", listed(members), caveat(stdin))
    }

    #[cfg(feature = "help-views")]
    pub(crate) fn one_required_group(members: &[String], stdin: bool) -> String {
        // A group that one of its members left can hold one option.
        let choice = if members.len() == 1 {
            ""
        } else {
            "at least one of "
        };
        format!("Supply {choice}{}{}.", listed(members), caveat(stdin))
    }

    #[cfg(feature = "help-views")]
    pub(crate) fn required_together_group(members: &[String], stdin: bool) -> String {
        format!("Use {} together{}.", listed(members), caveat(stdin))
    }

    #[cfg(feature = "help-views")]
    pub(crate) fn requires_group(option: &str, requires: &[String], stdin: bool) -> String {
        format!(
            "Use {} only with {}{}.",
            escape_control_characters(option),
            listed(requires),
            caveat(stdin)
        )
    }

    #[cfg(feature = "records")]
    pub(crate) fn record_count(count: usize) -> String {
        let noun = if count == 1 { "record" } else { "records" };
        format!("{count} {noun}")
    }
}
