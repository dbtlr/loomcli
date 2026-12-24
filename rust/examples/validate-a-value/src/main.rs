//! Validate a repeat count: a catalog validator turns `--repeat` into a number before the action runs.

use loomcli_core::{Application, Context, Inputs, Outcome};
use loomcli_validators::integer;

/// What the greeting reads.
#[derive(Inputs)]
struct GreetingInputs {
    /// How many times to print the greeting.
    #[option(validate = integer().min(1))]
    repeat: Option<i64>,
}

async fn greet(context: Context<GreetingInputs>) -> Outcome {
    for _ in 0..context.inputs.repeat.unwrap_or(1) {
        context.out.print("Hello, world!").await?;
    }
    Ok(())
}

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .inputs::<GreetingInputs>()
        .action(greet)
        .main()
}
