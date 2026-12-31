//! The option groups shared by the help, man page, and manifest projections.

use loomcli_core::{CommandNode, OptionGroup, OptionNode};

/// What CLI listings can show, for both individual options and group members.
pub(crate) fn visible_option(option: &OptionNode) -> bool {
    option.cli() && !option.hidden()
}

/// A listing omits a group unless it can name every member.
pub(crate) fn visible_option_groups(command: &CommandNode) -> impl Iterator<Item = &OptionGroup> {
    command.option_groups.iter().filter(|group| {
        group.members().all(|name| {
            command
                .options
                .iter()
                .any(|option| option.name() == name && visible_option(option))
        })
    })
}
