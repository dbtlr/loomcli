use loomcli_core::{Application, Context, NoInputs, Outcome, RowViews, RowsResult};
use loomcli_plugins::format::format;
use loomcli_plugins::table::{Column, TableConfig, table};
use serde::Serialize;

#[derive(Serialize)]
pub struct Item {
    pub id: &'static str,
    pub status: &'static str,
}

fn views() -> RowViews<Item> {
    RowViews::new().view(
        "table",
        table(TableConfig::new().columns(vec![Column::new("id"), Column::new("status")])),
    )
}

async fn list(context: Context<NoInputs, RowsResult<Item>>) -> Outcome {
    context
        .out
        .results([
            Item {
                id: "A3",
                status: "open",
            },
            Item {
                id: "B8",
                status: "ready",
            },
        ])
        .await
}

pub fn before() -> Application<NoInputs, RowsResult<Item>> {
    Application::new("items").rows(views()).action(list)
}

// A caller can request JSON. The original table remains the default.
pub fn items() -> Application<NoInputs, RowsResult<Item>> {
    Application::new("items")
        .plugins((format(),))
        .rows(views())
        .action(list)
}

// Use this alternative only when scripts should get JSON by default.
pub fn piped() -> Application<NoInputs, RowsResult<Item>> {
    Application::new("items")
        .plugins((format(),))
        .rows(views().piped_view("json"))
        .action(list)
}
