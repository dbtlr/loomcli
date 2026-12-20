//! The Commands under the root.

use loomcli_core::{
    Command, Context, GroupCommand, Inputs, LogFields, NoInputs, Outcome, RowViews, RowsResult,
    escape_control_characters,
};
use loomcli_plugins::help::extension::{CommandExample, HELP_COMMAND, HelpCommandFacts};
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_plugins::table::{Column, table};
use loomcli_validators::text;
use serde_json::{Map, Value};

use crate::about::{ABOUT_COMMAND, AboutFacts};
use crate::entries::{ENTRIES, Entry, Layout, find_entry};

/// Help details that exercise every inline the help page renders from Markdown.
const SHOW_DETAILS: &str = "Show prints one entry as JSON.

- A **name** selects an entry, such as `alpha`.
- An unknown name fails, such as `zeta`.

Each entry is *JSON*; see [the format](https://www.json.org/json-en.html).";

/// The help section the reading Commands share.
fn read_section() -> HelpCommandFacts {
    HelpCommandFacts::new().section(&["Entry commands", "Read"])
}

/// What `show` and its former spelling `read` read.
#[derive(Inputs)]
pub struct ShowInputs {
    /// The shared layout options.
    #[inputs(flatten)]
    pub layout: Layout,
    /// The entry to print.
    #[argument]
    pub name: String,
}

/// The action `show` and `read` share.
async fn show_entry(context: Context<ShowInputs>) -> Outcome {
    let Context {
        inputs,
        out,
        log,
        style,
        ..
    } = context;
    log.debug(
        "Showing {name}.",
        LogFields::new().field("name", &inputs.name),
    );
    let Some(entry) = find_entry(&inputs.name) else {
        return Err(out.fatal(format!(
            "No entry is named \"{}\". Run projections list to list the entries.",
            style.escape(&escape_control_characters(&inputs.name))
        )));
    };
    let value = serde_json::to_value(entry)?;
    out.print(&style.escape(&inputs.layout.format(&value)))
        .await
}

/// Print one entry.
pub fn show() -> Command<ShowInputs> {
    Command::new("show")
        .description("Print one entry.")
        .extend([
            HELP_COMMAND.value(read_section().details(SHOW_DETAILS).examples(vec![
                CommandExample::new("show alpha"),
                CommandExample::new("show alpha --compact"),
            ])),
            ABOUT_COMMAND.value(AboutFacts {
                note: "An entry is named by its first word.".to_owned(),
            }),
        ])
        .inputs::<ShowInputs>()
        .action(show_entry)
}

/// `read` is the former spelling of `show`: it still routes and runs, and listings mark it.
pub fn read() -> Command<ShowInputs> {
    Command::new("read")
        .deprecated("Use show instead.")
        .description("Print one entry.")
        .extend([HELP_COMMAND.value(read_section())])
        .inputs::<ShowInputs>()
        .action(show_entry)
}

/// What `list` reads.
#[derive(Inputs)]
pub struct ListInputs {
    /// Keep the names that start with it.
    #[argument]
    pub prefix: Option<String>,
}

/// `ls` routes to `list`, and no projection advertises it.
pub fn list() -> Command<ListInputs> {
    Command::new("list")
        .description("List the entry names.")
        .extend([HELP_COMMAND.value(read_section())])
        .alias("ls")
        .inputs::<ListInputs>()
        .action(|context: Context<ListInputs>| async move {
            let prefix = context.inputs.prefix.as_deref().unwrap_or_default();
            for entry in ENTRIES
                .iter()
                .filter(|entry| entry.name.starts_with(prefix))
            {
                context.out.print(&context.style.escape(entry.name)).await?;
            }
            Ok(())
        })
}

/// What `pick` reads.
#[derive(Inputs)]
pub struct PickInputs {
    /// An entry to keep. Repeat it for several.
    #[option(short = 'F', required, validate = text())]
    pub field: Vec<String>,
    /// The shared layout options.
    #[inputs(flatten)]
    pub layout: Layout,
}

/// Print the named entries as one object.
pub fn pick() -> Command<PickInputs> {
    Command::new("pick")
        .description("Print the named entries as one object.")
        .extend(
            [HELP_COMMAND.value(HelpCommandFacts::new().section(&["Entry commands", "Change"]))],
        )
        .inputs::<PickInputs>()
        .action(|context: Context<PickInputs>| async move {
            let Context {
                inputs, out, style, ..
            } = context;
            let mut picked = Map::new();
            for field in &inputs.field {
                match find_entry(field) {
                    Some(entry) => {
                        picked.insert(entry.name.to_owned(), Value::from(entry.kind));
                    }
                    None => {
                        out.warn(&format!(
                            "Entry not found: \"{}\". Run projections list to list the entries.",
                            style.escape(&escape_control_characters(field))
                        ))
                        .await?;
                    }
                }
            }
            out.print(&style.escape(&inputs.layout.format(&Value::Object(picked))))
                .await
        })
}

/// What `tree branch leaf` reads.
#[derive(Inputs)]
pub struct LeafInputs {
    /// A name to print instead.
    #[argument]
    pub name: Option<String>,
}

/// `tree branch leaf` sits three levels below the root, under two groups.
pub fn tree() -> GroupCommand {
    let leaf = Command::new("leaf")
        .description("Print the leaf of the tree.")
        .extend([HELP_COMMAND.value(
            HelpCommandFacts::new().examples(vec![CommandExample::new("tree branch leaf alpha")]),
        )])
        .inputs::<LeafInputs>()
        .action(|context: Context<LeafInputs>| async move {
            let name = context.inputs.name.as_deref().unwrap_or("leaf");
            context.out.print(&context.style.escape(name)).await
        });
    let branch = Command::new("branch")
        .description("Hold the leaf.")
        .command(leaf);
    Command::new("tree")
        .description("Hold a branch.")
        .extend([HELP_COMMAND.value(read_section())])
        .command(branch)
}

/// `peek` is hidden: no listing or candidate names it, and it still routes and prints its own
/// page.
pub fn peek() -> Command<NoInputs, RowsResult<Entry>> {
    Command::new("peek")
        .description("List the entries as rows.")
        .hidden()
        .rows(
            RowViews::new()
                .view("list", records(RecordsConfig::new("name")))
                .view(
                    "table",
                    table(vec![Column::from("name"), Column::from("type")]),
                )
                .piped_view("jsonl"),
        )
        .action(|context: Context<NoInputs, RowsResult<Entry>>| async move {
            context.out.results(ENTRIES.to_vec()).await
        })
}
