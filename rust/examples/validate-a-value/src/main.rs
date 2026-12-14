//! Validate a repeat count: a catalog validator turns `--repeat` into a number before the action runs.

use loomcli_core::{Application, Context, Opt};
use loomcli_validators::integer;

fn main() -> std::process::ExitCode {
    Application::new("hello")
        .description("Print a greeting.")
        .option(
            "repeat",
            Opt::string()
                .description("How many times to print the greeting.")
                .validate(integer().min(1)),
        )
        .action(|context: Context| async move {
            let repeat = context.option::<Option<i64>>("repeat")?.unwrap_or(1);
            for _ in 0..repeat {
                context.out.print("Hello, world!").await?;
            }
            Ok(())
        })
        .main()
}
