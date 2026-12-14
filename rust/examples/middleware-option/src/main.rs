//! Middleware option: `--explain` activates middleware that answers instead of the action.

use loomcli_core::{
    Activation, Application, Context, Inputs, MiddlewareContext, Next, Outcome, Plugin,
};

/// The plugin's options.
#[derive(Inputs)]
struct ExplainOptions {
    /// Explain the command instead of running it.
    #[option(control)]
    explain: bool,
}

// Core runs this middleware only when `--explain` is on the command line.
async fn explain_command(context: MiddlewareContext<ExplainOptions>, _next: Next) -> Outcome {
    let description = context.command.description.clone().unwrap_or_default();
    context
        .out
        .print(&format!("{}: {description}", context.graph.name))
        .await
    // The decision: this middleware drops `next`, so the run stops and the action never runs.
    // Calling `next.run().await` first would continue the run and the action would print its greeting.
}

fn explain() -> Plugin<ExplainOptions> {
    Plugin::new("@loom/middleware-option")
        .options::<ExplainOptions>()
        .middleware(Activation::options(["explain"]), explain_command)
}

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .plugins((explain(),))
        .action(|context: Context| async move { context.out.print("Hello, world!").await })
        .main()
}
