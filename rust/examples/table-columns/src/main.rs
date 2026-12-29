//! Table columns: choose the columns of a table, their order, and their alignment.

use loomcli_core::{Application, Context, NoInputs, Outcome, RowViews, RowsResult};
use loomcli_plugins::table::{Alignment, Column, TableConfig, table};
use serde::Serialize;

/// One hiking trail.
#[derive(Serialize)]
struct Trail {
    name: String,
    region: String,
    climb: u32,
    km: u32,
}

async fn list(context: Context<NoInputs, RowsResult<Trail>>) -> Outcome {
    let trails = vec![
        Trail {
            name: "Ridge Loop".to_owned(),
            region: "North".to_owned(),
            climb: 640,
            km: 12,
        },
        Trail {
            name: "Mill Path".to_owned(),
            region: "South".to_owned(),
            climb: 85,
            km: 4,
        },
    ];
    context.out.results(trails).await
}

fn main() -> std::process::ExitCode {
    Application::new("trails")
        .description("List hiking trails.")
        // The list picks the columns and their order. `region` is not listed, so it is not shown.
        .rows(RowViews::<Trail>::new().view(
            "table",
            table(TableConfig::new().columns(vec![
                Column::new("name"),
                Column::new("km").align(Alignment::Right),
                Column::new("climb").align(Alignment::Right),
            ])),
        ))
        .action(list)
        .main()
}
