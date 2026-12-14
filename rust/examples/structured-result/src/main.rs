//! Structured result: two fixed rows, rendered as a table, JSON, or JSON Lines.

use loomcli_core::{Application, Context, NoInputs, Outcome, RowViews, RowsResult};
use loomcli_plugins::format::format;
use loomcli_plugins::table::{Column, TableConfig, table};
use serde::Serialize;

/// One project and the language it is written in, named `stack`.
#[derive(Serialize)]
struct Row {
    project: String,
    stack: String,
}

async fn list(context: Context<NoInputs, RowsResult<Row>>) -> Outcome {
    let rows = vec![
        Row {
            project: "loom".to_owned(),
            stack: "TypeScript".to_owned(),
        },
        Row {
            project: "norn".to_owned(),
            stack: "Rust".to_owned(),
        },
    ];
    context.out.results(rows).await
}

fn main() -> std::process::ExitCode {
    Application::new("projects")
        .description("List projects and their languages.")
        .plugins((format(),))
        // The one declaration of the result: each row is a `Row`, and the table is its default view.
        .rows(RowViews::<Row>::new().view(
            "table",
            table(TableConfig::new().columns(vec![
                Column::new("project").header("project"),
                Column::new("stack").header("stack"),
            ])),
        ))
        .action(list)
        .main()
}
