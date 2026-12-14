//! Hello world: an application with one action that prints a greeting.

use loomcli_core::{Application, Context};

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .action(|context: Context| async move { context.out.print("Hello, world!").await })
        .main()
}
