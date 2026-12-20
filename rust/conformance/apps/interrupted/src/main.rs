//! A row source that fails after one row.

use loomcli_core::{
    Application, Command, Context, FatalError, NoInputs, RowSource, RowViews, RowsResult,
    ThemeMapping,
};
use loomcli_plugins::color::color;
use loomcli_plugins::format::format;
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_plugins::table::{Column, table};
use loomcli_plugins::theme::loom_theme;
use serde::Serialize;

#[derive(Clone, Serialize)]
struct Item {
    name: &'static str,
}

fn main() -> std::process::ExitCode {
    let read = Command::new("read")
        .description("Read rows until the source fails.")
        .rows(
            RowViews::new()
                .view("list", records(RecordsConfig::new("name")))
                .view("table", table(vec![Column::from("name")]))
                .piped_view("jsonl"),
        )
        .action(|ctx: Context<NoInputs, RowsResult<Item>>| async move {
            let rows = RowSource::try_iter([
                Ok(Item { name: "first" }),
                Err(FatalError::new("Cannot read the next row. Try again.").into()),
            ]);
            ctx.out.results(rows).await
        });

    Application::new("interrupted")
        .description("Fail after one row.")
        .plugins((format(), loom_theme(ThemeMapping::default()), color()))
        .command(read)
        .main()
}
