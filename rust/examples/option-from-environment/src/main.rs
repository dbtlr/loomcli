//! Supply an option from the environment: `HELLO_GREETING` supplies `--greeting`.

use loomcli_core::{Application, Context, Inputs, Outcome};

/// What the greeting reads.
#[derive(Inputs)]
struct GreetingInputs {
    /// The word to greet with.
    #[option(default = "Hello", env = "HELLO_GREETING")]
    greeting: String,
}

// The action reads one value, whichever source supplied it.
async fn greet(context: Context<GreetingInputs>) -> Outcome {
    let greeting = &context.inputs.greeting;
    context.out.print(&format!("{greeting}, world!")).await
}

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .inputs::<GreetingInputs>()
        .action(greet)
        .main()
}
