//! Subcommands: an application that routes `hello` and `goodbye` as sibling Commands.

use loomcli_core::{Application, Command, Context, Inputs};

/// The input both Commands read.
#[derive(Inputs)]
struct Name {
    /// Who to address.
    #[argument(default = "world")]
    name: String,
}

fn main() -> std::process::ExitCode {
    let hello = Command::new("hello")
        .description("Greet someone.")
        .inputs::<Name>()
        .action(|context: Context<Name>| async move {
            context
                .out
                .print(&format!("Hello, {}!", context.inputs.name))
                .await
        });

    let goodbye = Command::new("goodbye")
        .description("Say goodbye to someone.")
        .inputs::<Name>()
        .action(|context: Context<Name>| async move {
            context
                .out
                .print(&format!("Goodbye, {}!", context.inputs.name))
                .await
        });

    // The root attaches each Command with `command()`. It declares no action, so it is a group.
    Application::new("greet")
        .description("Greet or say goodbye.")
        .command(hello)
        .command(goodbye)
        .main()
}
