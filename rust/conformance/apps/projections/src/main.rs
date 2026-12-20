//! One command graph that every projection reads: nested groups, an alias, hidden and deprecated
//! Commands, help sections, a plugin's Command and control option, and the first-party Commands.
#![forbid(unsafe_code)]

mod about;
mod commands;
mod entries;

use loomcli_core::{
    Application, Content, Context, Inputs, Opt, Outcome, RowViews, RowsResult, ThemeMapping,
};
use loomcli_plugins::color::color;
use loomcli_plugins::completion::completion;
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{
    CommandExample, HELP_COMMAND, HELP_INPUT, HelpCommandFacts, HelpInputFacts,
};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::manpage::manpage;
use loomcli_plugins::mcp::mcp;
use loomcli_plugins::records::{RecordsConfig, records};
use loomcli_plugins::suggestions::suggestions;
use loomcli_plugins::theme::loom_theme;
use loomcli_plugins::verbose::verbose;
use loomcli_plugins::version::version;

use crate::about::{ABOUT_COMMAND, AboutFacts, about};
use crate::entries::{ENTRIES, Entry};

/// What the root reads.
#[derive(Inputs)]
struct RootInputs {
    /// The text to read. Omit it to read piped text.
    #[option(builder = Opt::content()
        .description("The text to read. Omit it to read piped text.")
        .extend([HELP_INPUT.value(HelpInputFacts::placeholder("path"))])
        .short('s')
        .stdin())]
    source: Content,
}

/// Names how much the source holds on stderr and lists every entry as the result.
async fn list_entries(context: Context<RootInputs, RowsResult<Entry>>) -> Outcome {
    let Context { inputs, out, .. } = context;
    let text = inputs.source.text().await?;
    out.info(&format!("Read {} bytes.", text.len())).await?;
    out.results(ENTRIES.to_vec()).await
}

fn main() -> std::process::ExitCode {
    Application::new("projections")
        .plugins((
            help().command(true),
            suggestions(),
            version(),
            format().short('o'),
            manifest().short('M'),
            loom_theme(ThemeMapping::default()),
            about(),
            color(),
            verbose(),
            completion(),
            mcp(),
            manpage(),
        ))
        .description("Project one command graph onto every surface.")
        .version(env!("CARGO_PKG_VERSION"))
        .extend([
            HELP_COMMAND.value(
                HelpCommandFacts::new()
                    .command_sections(&[
                        &["Entry commands", "Read"],
                        &["Entry commands", "Change"],
                        &["Commands"],
                    ])
                    .details("With no subcommand, projections lists every entry as a record.")
                    .examples(vec![
                        CommandExample::new("-s notes.txt"),
                        CommandExample::new("show alpha"),
                    ]),
            ),
            ABOUT_COMMAND.value(AboutFacts {
                note: "The root lists the entries.".to_owned(),
            }),
        ])
        .inputs::<RootInputs>()
        .command(commands::show())
        .command(commands::list())
        .command(commands::pick())
        .command(commands::tree())
        .command(commands::read())
        .command(commands::peek())
        .rows(RowViews::<Entry>::new().view("records", records(RecordsConfig::new("name"))))
        .action(list_entries)
        .main()
}
