//! How an operator types one of a plugin's own options, under the names the application installed.

use std::sync::Arc;

#[cfg(any(
    feature = "agent-hooks",
    feature = "mcp",
    feature = "service",
    feature = "skills"
))]
use loomcli_core::Context;
use loomcli_core::{OptionNode, reported_spelling};

/// One of a plugin's own options, as a sentence, a suggested command, or a problem names it.
#[derive(Clone, Debug)]
// Each plugin reads the part its sentences need.
#[cfg_attr(not(all(feature = "format", feature = "skills")), allow(dead_code))]
pub(crate) struct OwnSpelling {
    /// The public name, which an invocation by name types.
    pub(crate) name: String,
    /// Whether the option may appear in a suggested command line. It may not when the application
    /// removed it.
    pub(crate) cli: bool,
    /// Whether the option is still there: false once the application removed it.
    pub(crate) installed: bool,
    /// The reported spelling, which is the public name when the option has no CLI input.
    pub(crate) spelling: String,
}

impl OwnSpelling {
    /// Reads the node `own_option` answered for the option the plugin declares as `declared`, or
    /// none when the application removed the option.
    pub(crate) fn of(node: Option<Arc<OptionNode>>, declared: &str) -> Self {
        node.map_or_else(
            || Self {
                name: declared.to_owned(),
                cli: false,
                installed: false,
                spelling: format!("--{declared}"),
            },
            |node| Self {
                name: node.name().to_owned(),
                cli: node.cli(),
                installed: true,
                spelling: reported_spelling(&node),
            },
        )
    }

    /// The option of the plugin's Command at `path`, read from a plugin Command's action.
    #[cfg(any(
        feature = "agent-hooks",
        feature = "mcp",
        feature = "service",
        feature = "skills"
    ))]
    pub(crate) fn on_command<I, R>(context: &Context<I, R>, path: &[&str], declared: &str) -> Self {
        let node = context
            .graph
            .command(path)
            .and_then(|command| context.own_option_on(declared, command));
        Self::of(node, declared)
    }
}
