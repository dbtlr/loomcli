use cookbook::trains::{Train, arrivals, table};
use loomcli_core::{
    Application, Command, Context, Inputs, RowViews, RowsResult, View, ViewContext,
};
use loomcli_plugins::format::format;
use loomcli_validators::integer;
use std::{env, process::ExitCode};

#[derive(Inputs)]
struct Query {
    /// How many trains to show.
    #[option(default="2",last_wins,validate=integer().min(1).max(2))]
    limit: i64,
}

fn main() -> ExitCode {
    match env::args_os()
        .nth(1)
        .as_deref()
        .and_then(|word| word.to_str())
    {
        Some("arrivals") => {
            let view =
                View::new(|rows: &[Train], ctx: &ViewContext| ctx.style.escape(&table(rows)));
            let command = Command::new("arrivals")
                .description("List arriving trains.")
                .inputs::<Query>()
                .rows(RowViews::new().view("table", view))
                .action(|ctx: Context<Query, RowsResult<Train>>| async move {
                    ctx.out.results(arrivals(ctx.inputs.limit as usize)).await
                });
            // main reads the original arguments, including the word arrivals.
            Application::new("rail")
                .plugins((format(),))
                .command(command)
                .main()
        }
        Some("stations") => {
            println!("Zurich\nGeneva");
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("rail: unknown command");
            ExitCode::from(2)
        }
    }
}
