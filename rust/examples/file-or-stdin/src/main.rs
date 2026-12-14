//! Read a file or stdin: an application that prints a note from a path or from piped text.

use loomcli_core::{Application, Content, Context, Inputs, Outcome};

/// What `show` reads.
#[derive(Inputs)]
struct ShowInputs {
    /// The file to read. Pipe text to read stdin instead.
    #[argument(stdin)]
    note: Content,
}

async fn show(context: Context<ShowInputs>) -> Outcome {
    let note = &context.inputs.note;
    let text = note.text().await?;
    context
        .out
        .print(&format!("{}: {}", note.name, text.trim()))
        .await
}

fn main() -> std::process::ExitCode {
    Application::new("show")
        .description("Print a note from a file or from stdin.")
        .inputs::<ShowInputs>()
        .action(show)
        .main()
}
