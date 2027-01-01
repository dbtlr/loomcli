//! An application that removes options from its plugins and from a set, and takes one of the
//! released names for an option of its own.

mod stamps;

use loomcli_core::{
    Application, Arg, Command, Context, NoInputs, Opt, OptionSet, RowView, RowViews, RowsResult,
    ViewContext, WithOptions,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use serde::Serialize;

use stamps::stamps;

#[derive(Clone, Serialize)]
struct Note {
    id: u32,
    title: &'static str,
}

/// The notes, as a list view prints them.
fn notes() -> RowView<Note> {
    RowView::new(|note: &Note, _: usize, _: &ViewContext| format!("{} {}\n", note.id, note.title))
}

fn list() -> Command<NoInputs, RowsResult<Note>, impl loomcli_core::State> {
    Command::new("list")
        .description("List the notes.")
        // The formatter gave this name up, and never reads it.
        .option("fields", Opt::string().description("Search these fields."))
        .rows(RowViews::new().view("list", notes()))
        .action(|ctx: Context<NoInputs, RowsResult<Note>>| async move {
            let fields: Option<String> = ctx.option("fields")?;
            let mode: Option<String> = ctx.option("mode")?;
            let mode = mode.as_deref().unwrap_or("none");
            ctx.out.info(&format!("mode {mode}")).await?;
            let rows = [(1, "Groceries"), (2, "Ideas")]
                .map(|(id, title)| Note { id, title })
                .into_iter()
                .filter(|note| fields.as_ref().is_none_or(|text| note.title.contains(text)))
                .collect::<Vec<_>>();
            ctx.out.results(rows).await
        })
}

fn export() -> Command<NoInputs, loomcli_core::NoResult, impl loomcli_core::State> {
    let encodings = OptionSet::new()
        .option("json", Opt::boolean().description("Print JSON."))
        .option("yaml", Opt::boolean().description("Print YAML."))
        .one_required(&["json", "yaml"])
        .exclusive(&["json", "yaml"]);
    Command::new("export")
        .description("Export the notes.")
        .options(&encodings.with_options(|edits| edits.named("yaml").disable()))
        .action(|ctx: Context| async move { ctx.out.print("exported").await })
}

fn main() -> std::process::ExitCode {
    let open = Command::new("open")
        .description("Open a box.")
        .argument("name", Arg::string().required())
        .action(|ctx: Context| async move {
            let name: Option<String> = ctx.argument("name")?;
            ctx.out.print(&name.unwrap_or_default()).await
        });
    Application::new("removed")
        .version("1.0.0")
        .description("Show what removing an option leaves.")
        .plugins((
            help()
                .command(true)
                .with_options(|edits| edits.named("help").disable()),
            format().with_options(|edits| edits.named("fields").disable()),
            manifest(),
            stamps().with_options(|edits| {
                edits.globals.audit.disable();
                edits.globals.mode.disable();
                edits.globals.cache.disable();
                edits.globals.limit.disable();
                edits.locals.group.disable();
            }),
        ))
        .global_option(
            "mode",
            Opt::string()
                .description("Choose the application mode.")
                .env(["STAMPS_MODE"]),
        )
        .command(list())
        .command(export())
        .command(
            Command::new("box")
                .description("Keep notes in a box.")
                .command(open),
        )
        .main()
}
