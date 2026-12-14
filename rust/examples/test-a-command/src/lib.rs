//! Test a command in process: the application, declared where a test can build it.

use loomcli_core::{Application, Command, Context, GroupApplication, Inputs};

/// The input `hello` reads.
#[derive(Inputs)]
pub struct Name {
    /// Who to greet.
    #[argument(default = "world")]
    pub name: String,
}

/// Builds the application without running it, so a test can run it on a mock process.
pub fn application() -> GroupApplication {
    let hello = Command::new("hello")
        .description("Greet someone.")
        .inputs::<Name>()
        .action(|context: Context<Name>| async move {
            let Name { name } = &context.inputs;
            context.out.print(&format!("Hello, {name}!")).await
        });

    Application::new("greet")
        .description("Greet someone.")
        .command(hello)
}
