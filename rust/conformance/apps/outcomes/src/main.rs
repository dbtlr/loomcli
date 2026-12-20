//! A private conformance fixture: a list of names read through each usage, validation, result,
//! format and failure path an operator reaches.
#![forbid(unsafe_code)]

pub mod commands;
pub mod layout;
pub mod names;

use loomcli_core::{Application, Context, RowViews, RowsResult, ThemeMapping};
use loomcli_plugins::color::color;
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_plugins::suggestions::suggestions;
use loomcli_plugins::theme::loom_theme;
use loomcli_plugins::verbose::verbose;

use crate::commands::{dump, entries, fetch, list, pick, show, stats};
use crate::names::{Name, NamesInputs, invalid_json, read_names};

/// The root reads the same source its Commands read, so a `-f` before a Command name carries to it.
fn main() -> std::process::ExitCode {
    Application::new("outcomes")
        .plugins((
            help(),
            suggestions(),
            format().short('o'),
            manifest(),
            loom_theme(ThemeMapping::default()),
            color(),
            verbose(),
        ))
        .description("Read a list of names.")
        .translators([invalid_json()])
        .inputs::<NamesInputs>()
        .command(show())
        .command(list())
        .command(pick())
        .command(stats())
        .command(entries())
        .command(fetch())
        .command(dump())
        .rows(RowViews::<Name>::new().view("records", records(RecordsConfig::new("name"))))
        .action(
            |context: Context<NamesInputs, RowsResult<Name>>| async move {
                let Context {
                    inputs, out, log, ..
                } = context;
                let names = read_names(&inputs.file, &log).await?;
                let noun = if names.len() == 1 { "name" } else { "names" };
                out.info(&format!("{} {noun}", names.len())).await?;
                out.results(names).await
            },
        )
        .main()
}
