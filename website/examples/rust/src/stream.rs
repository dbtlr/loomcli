use crate::items::Item;
use loomcli_core::{Application, Context, Error, NoInputs, RowSource, RowViews, RowsResult};
use loomcli_plugins::format::format;
use loomcli_plugins::table::{Column, TableConfig, table};

pub fn rows() -> impl Iterator<Item = Result<Item, Error>> {
    [("A3", "open"), ("B8", "ready")]
        .into_iter()
        .map(|(id, status)| Ok(Item { id, status }))
}

// The caller supplies a fresh, fallible iterator for each run.
pub fn stream<I>(
    read: impl Fn() -> I + Send + Sync + 'static,
) -> Application<NoInputs, RowsResult<Item>>
where
    I: Iterator<Item = Result<Item, Error>> + Send + 'static,
{
    Application::new("items")
        .plugins((format(),))
        .rows(RowViews::new().view(
            "table",
            table(TableConfig::new().columns(vec![Column::new("id"), Column::new("status")])),
        ))
        .action(move |context: Context<NoInputs, RowsResult<Item>>| {
            let source = RowSource::try_iter(read());
            async move { context.out.results(source).await }
        })
}
