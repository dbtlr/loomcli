//! Stream rows: print each step of a bread recipe as it becomes available.

use std::time::Duration;

use futures_util::{StreamExt, stream};
use loomcli_core::{Application, Context, NoInputs, Outcome, RowSource, RowViews, RowsResult};
use loomcli_plugins::format::jsonl_rows;
use serde::Serialize;

const PAUSE: Duration = Duration::from_millis(400);

/// One step of the recipe.
#[derive(Serialize)]
struct Row {
    step: &'static str,
    time: &'static str,
}

async fn list(context: Context<NoInputs, RowsResult<Row>>) -> Outcome {
    let rows = [
        Row {
            step: "mix",
            time: "10 min",
        },
        Row {
            step: "knead",
            time: "8 min",
        },
        Row {
            step: "proof",
            time: "60 min",
        },
        Row {
            step: "bake",
            time: "35 min",
        },
    ];
    // The wait stands in for work that finishes one row at a time.
    let recipe = stream::iter(rows).then(|row| async {
        tokio::time::sleep(PAUSE).await;
        Ok(row)
    });
    context.out.results(RowSource::stream(recipe)).await
}

fn main() -> std::process::ExitCode {
    Application::new("bread")
        .description("List the steps of a bread recipe.")
        // A row view writes each row as it arrives.
        .rows(RowViews::<Row>::new().view("jsonl", jsonl_rows()))
        .action(list)
        .main()
}
