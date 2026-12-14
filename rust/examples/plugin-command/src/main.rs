//! Add a command through a plugin: an application that installs a plugin to gain one Command.

mod plugin;

use loomcli_core::{Application, Context};

fn main() -> std::process::ExitCode {
    Application::new("notes")
        .description("Keep notes.")
        .plugins((plugin::greeter(),))
        .action(|context: Context| async move { context.out.print("No notes yet.").await })
        .main()
}
