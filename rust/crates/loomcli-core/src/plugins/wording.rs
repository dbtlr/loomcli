//! Wording shared by sentences and Developer Diagnostics about plugins.

use crate::failures::wording::quoted;

/// How a sentence opens when it names one plugin.
pub(crate) fn plugin_sentence(identity: &str) -> String {
    format!("Plugin {}", quoted(identity))
}

/// How a sentence names one option. An option an edit renamed reads `option "stamp", renamed
/// "label"`, an aside that takes a comma before the sentence goes on.
#[derive(Clone, Debug)]
pub(crate) struct OptionPhrase {
    text: String,
    aside: bool,
}

impl OptionPhrase {
    /// `lead` and then the option's name: its declared name, and its public name where they differ.
    pub(crate) fn named(lead: &str, declared: &str, name: &str) -> Self {
        let own = format!("{lead} {}", quoted(declared));
        if declared == name {
            return Self::plain(own);
        }
        Self {
            text: format!("{own}, renamed {}", quoted(name)),
            aside: true,
        }
    }

    pub(crate) fn plain(text: String) -> Self {
        Self { text, aside: false }
    }

    /// The phrase, and then the place it speaks of.
    pub(crate) fn placed(self, place: &str) -> Self {
        Self::plain(format!("{} {place}", self.inside()))
    }

    /// The phrase where the sentence goes on after it.
    pub(crate) fn inside(&self) -> String {
        if self.aside {
            format!("{},", self.text)
        } else {
            self.text.clone()
        }
    }

    /// The phrase where the sentence ends.
    pub(crate) fn closing(&self) -> &str {
        &self.text
    }
}

/// What holds the name or the spelling a plugin's option wants.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Holder {
    /// An argument of the Command.
    Argument,
    /// A global option of the application.
    Global,
    /// A local option of the application's Command.
    Local,
    /// An option of another plugin.
    Plugin,
    /// Another option of the same plugin.
    Own,
}

impl Holder {
    /// The fix for a plugin's option whose name is taken. The edit that renames it comes first, and
    /// then what the author can change: their own declaration, and not another plugin's.
    pub(crate) fn rename_correction(self) -> &'static str {
        match self {
            Holder::Argument => "Rename the Command's argument or omit the plugin.",
            Holder::Global => {
                "Rename the option with with_options(), rename the global option, or omit the plugin."
            }
            Holder::Local => {
                "Rename the option with with_options(), rename the Command's option, or omit the plugin."
            }
            Holder::Plugin => {
                "Rename the option with with_options(), or install one of the two plugins."
            }
            Holder::Own => "Give each of the two options a name of its own with with_options().",
        }
    }

    /// The fix for a plugin's option one of whose spellings is taken, in the same order.
    pub(crate) fn respell_correction(self) -> &'static str {
        match self {
            Holder::Argument => "Rename the Command's argument or omit the plugin.",
            Holder::Global => {
                "Edit the option with with_options(), change the global option's spelling, or omit the plugin."
            }
            Holder::Local => {
                "Edit the option with with_options(), change the spelling of the Command's option, or omit the plugin."
            }
            Holder::Plugin => {
                "Edit the option with with_options(), or install one of the two plugins."
            }
            Holder::Own => "Edit one of the two options with with_options().",
        }
    }
}
