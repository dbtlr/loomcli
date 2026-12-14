//! Arguments and options: a greeting that takes a name and an `--uppercase` option.

use loomcli_core::{Application, Context, Inputs, Outcome};

/// What the greeting reads.
#[derive(Inputs)]
struct GreetingInputs {
    /// The name to greet.
    #[argument(default = "world")]
    name: String,
    /// Print the greeting in capitals.
    #[option]
    uppercase: bool,
}

async fn greet(context: Context<GreetingInputs>) -> Outcome {
    let GreetingInputs { name, uppercase } = &context.inputs;
    let greeting = format!("Hello, {name}!");
    let greeting = if *uppercase {
        greeting.to_uppercase()
    } else {
        greeting
    };
    context.out.print(&greeting).await
}

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .inputs::<GreetingInputs>()
        .action(greet)
        .main()
}
