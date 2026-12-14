//! The plugin: it adds one Command, `hello`, to the application that installs it.

use loomcli_core::{Command, Context, Plugin};

/// A plugin that adds one Command, `hello`, to the application that installs it.
pub fn greeter() -> Plugin {
    Plugin::new("@loom/plugin-command").commands([Command::new("hello")
        .description("Print a greeting.")
        .action(|context: Context| async move { context.out.print("Hello from a plugin!").await })])
}
