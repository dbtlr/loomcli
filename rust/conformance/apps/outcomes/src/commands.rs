//! The Commands below the root, each with the smallest action that shows its outcome.

use loomcli_core::{
    Command, Content, Context, GroupCommand, Inputs, Outcome, RowViews, RowsResult,
    escape_control_characters,
};
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_plugins::table::{Column, table};
use loomcli_validators::text;

use crate::layout::JsonLayout;
use crate::names::{Name, NameNotFoundError, NamesInputs, names_input, read_names};

/// What `show` and its former spelling `fetch` read.
#[derive(Inputs)]
pub struct ShowInputs {
    /// The list, from the shared source.
    #[option(builder = names_input())]
    pub file: Content,
    /// Shared JSON layout options.
    #[inputs(flatten)]
    pub layout: JsonLayout,
    /// The name to print.
    #[argument]
    pub name: String,
}

/// Prints the name and its position, or fails with `NameNotFoundError`.
async fn show_name(context: Context<ShowInputs>) -> Outcome {
    let Context {
        inputs,
        out,
        log,
        style,
        ..
    } = context;
    let names = read_names(&inputs.file, &log).await?;
    let Some(found) = names.iter().find(|entry| entry.name == inputs.name) else {
        return Err(NameNotFoundError::new(&inputs.name).into());
    };
    out.print(&style.escape(&inputs.layout.format(found)?))
        .await
}

/// Print one name and its position.
pub fn show() -> Command<ShowInputs> {
    Command::new("show")
        .description("Print one name and its position.")
        .inputs::<ShowInputs>()
        .action(show_name)
}

/// The former spelling of `show`: it still routes and runs the same action.
pub fn fetch() -> Command<ShowInputs> {
    Command::new("fetch")
        .deprecated("Use show instead.")
        .description("Print one name and its position.")
        .inputs::<ShowInputs>()
        .action(show_name)
}

/// What `list` reads.
#[derive(Inputs)]
pub struct ListInputs {
    /// The list, from the shared source.
    #[option(builder = names_input())]
    pub file: Content,
    /// Print only the names that start with it.
    #[argument]
    pub prefix: Option<String>,
}

/// Print the names, one per line. `ls` routes to it, and no projection advertises it.
pub fn list() -> Command<ListInputs> {
    Command::new("list")
        .description("Print the names, one per line.")
        .alias("ls")
        .inputs::<ListInputs>()
        .action(|context: Context<ListInputs>| async move {
            let Context {
                inputs,
                out,
                log,
                style,
                ..
            } = context;
            let prefix = inputs.prefix.as_deref().unwrap_or_default();
            for entry in read_names(&inputs.file, &log).await? {
                if entry.name.starts_with(prefix) {
                    out.print(&style.escape(&entry.name)).await?;
                }
            }
            Ok(())
        })
}

/// What `pick` reads.
#[derive(Inputs)]
pub struct PickInputs {
    /// The list, from the shared source.
    #[option(builder = names_input())]
    pub file: Content,
    /// A name to pick. Repeat it for several.
    #[option(short = 'n', required, validate = text())]
    pub name: Vec<String>,
    /// Shared JSON layout options.
    #[inputs(flatten)]
    pub layout: JsonLayout,
}

/// Print the named names as a JSON array, warning once for each name the list lacks.
pub fn pick() -> Command<PickInputs> {
    Command::new("pick")
        .description("Print the named names as a JSON array.")
        .inputs::<PickInputs>()
        .action(|context: Context<PickInputs>| async move {
            let Context {
                inputs,
                out,
                log,
                style,
                ..
            } = context;
            let names = read_names(&inputs.file, &log).await?;
            let mut picked = Vec::new();
            for name in &inputs.name {
                if names.iter().any(|entry| &entry.name == name) {
                    picked.push(name.as_str());
                } else {
                    out.warn(&format!(
                        "Name not found: \"{}\". Run outcomes to list the names.",
                        style.escape(&escape_control_characters(name))
                    ))
                    .await?;
                }
            }
            out.print(&style.escape(&inputs.layout.format(&picked)?))
                .await
        })
}

/// `stats length max` sits three levels below the root.
pub fn stats() -> GroupCommand {
    let max = Command::new("max")
        .description("Print the length of the longest name.")
        .inputs::<NamesInputs>()
        .action(|context: Context<NamesInputs>| async move {
            let Context {
                inputs, out, log, ..
            } = context;
            let names = read_names(&inputs.file, &log).await?;
            let longest = names
                .iter()
                .map(|entry| entry.name.chars().count())
                .max()
                .unwrap_or_default();
            out.print(&longest.to_string()).await
        });
    Command::new("stats")
        .description("Report facts about the names.")
        .command(
            Command::new("length")
                .description("Measure the names.")
                .command(max),
        )
}

/// What the hidden `dump` reads.
#[derive(Inputs)]
pub struct DumpInputs {
    /// The list, from the shared source.
    #[option(builder = names_input())]
    pub file: Content,
    /// Shared JSON layout options.
    #[inputs(flatten)]
    pub layout: JsonLayout,
}

/// A hidden Command routes and runs, and no listing shows it.
pub fn dump() -> Command<DumpInputs> {
    Command::new("dump")
        .description("Print the names as JSON.")
        .hidden()
        .inputs::<DumpInputs>()
        .action(|context: Context<DumpInputs>| async move {
            let Context {
                inputs,
                out,
                log,
                style,
                ..
            } = context;
            let names: Vec<String> = read_names(&inputs.file, &log)
                .await?
                .into_iter()
                .map(|entry| entry.name)
                .collect();
            out.print(&style.escape(&inputs.layout.format(&names)?))
                .await
        })
}

/// A person at a terminal reads the `list` records, and a pipe reads the `jsonl` view.
pub fn entries() -> Command<NamesInputs, RowsResult<Name>> {
    Command::new("entries")
        .description("Write each name as a row.")
        .inputs::<NamesInputs>()
        .rows(
            RowViews::new()
                .view("list", records(RecordsConfig::new("name")))
                .view(
                    "table",
                    table(vec![Column::from("name"), Column::from("position")]),
                )
                .piped_view("jsonl"),
        )
        .action(
            |context: Context<NamesInputs, RowsResult<Name>>| async move {
                let Context {
                    inputs, out, log, ..
                } = context;
                out.results(read_names(&inputs.file, &log).await?).await
            },
        )
}
