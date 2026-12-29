//! Piped view: a table at a terminal, and JSON Lines when output is piped.

use loomcli_core::{Application, Context, NoInputs, Outcome, RowViews, RowsResult};
use loomcli_plugins::format::format;
use loomcli_plugins::table::{Column, TableConfig, table};
use serde::Serialize;

/// One parcel and where it is.
#[derive(Serialize)]
struct Parcel {
    city: String,
    parcel: String,
    status: String,
}

async fn list(context: Context<NoInputs, RowsResult<Parcel>>) -> Outcome {
    let parcels = vec![
        Parcel {
            city: "Lisbon".to_owned(),
            parcel: "PX-104".to_owned(),
            status: "in transit".to_owned(),
        },
        Parcel {
            city: "Oslo".to_owned(),
            parcel: "PX-221".to_owned(),
            status: "delivered".to_owned(),
        },
    ];
    context.out.results(parcels).await
}

fn main() -> std::process::ExitCode {
    Application::new("parcels")
        .description("List parcels and where they are.")
        .plugins((format(),))
        .rows(
            RowViews::<Parcel>::new()
                .view(
                    "table",
                    table(TableConfig::new().columns(vec![
                        Column::new("parcel"),
                        Column::new("city"),
                        Column::new("status"),
                    ])),
                )
                // The table is for a person. A pipe or a file gets the view named here, which `format()` adds.
                .piped_view("jsonl"),
        )
        .action(list)
        .main()
}
