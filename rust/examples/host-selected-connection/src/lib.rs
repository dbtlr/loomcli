//! Let the host choose the connection: `DESK_CONNECTION` and `DESK_PROFILE` name a profile that no
//! command line can.

mod desk;
mod profiles;
mod service;

use loomcli_core::{
    Application, Command, Context, EditOptions, GroupApplication, Inputs, RowViews, RowsResult,
    View, ViewContext,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::table::{Column, TableConfig, table};

use crate::desk::desk;
use crate::profiles::profiles;
use crate::service::Ticket;

pub use crate::service::report_calls;

/// What `list` reads.
#[derive(Inputs)]
struct ListInputs {
    /// The connection profile to read with.
    // The host chooses: no command line can spell this option.
    #[option(cli = false, env = "DESK_CONNECTION")]
    connection: String,
}

/// A selector that several Commands could share.
#[derive(Inputs)]
#[inputs(option_set)]
struct Selector {
    /// The connection profile to read with.
    #[option(env = "DESK_CONNECTION")]
    connection: Option<String>,
}

// A table at a terminal, and tab-separated rows in a pipe.
fn views() -> RowViews<Ticket> {
    RowViews::new()
        .view(
            "table",
            table(TableConfig::new().columns(vec![Column::new("id"), Column::new("subject")])),
        )
        .view(
            "tsv",
            View::new(|rows: &[Ticket], context: &ViewContext| {
                rows.iter()
                    .map(|ticket| {
                        let row = format!("{}\t{}\n", ticket.id, ticket.subject);
                        context.style.escape(&row)
                    })
                    .collect::<String>()
            }),
        )
        .piped_view("tsv")
}

/// Builds the application without running it.
pub fn application() -> GroupApplication {
    let list = Command::new("list")
        .description("List the tickets.")
        .inputs::<ListInputs>()
        .uses([&desk()])
        .rows(views())
        .action(
            |context: Context<ListInputs, RowsResult<Ticket>>| async move {
                let connection = context
                    .provided(&desk())?
                    .open(Some(&context.inputs.connection))?;
                context.out.results(connection.read()?).await
            },
        );

    let inbox = Command::new("inbox")
        .description("List the tickets of the service's default connection.")
        // `disable()` removes the option, so neither a command line nor `DESK_CONNECTION` supplies it.
        .options(&Selector::with_options(|edits| {
            edits.connection.disable();
        }))
        .uses([&desk()])
        .rows(views())
        .action(|context: Context<_, RowsResult<Ticket>>| async move {
            let connection = context.provided(&desk())?.open(None)?;
            context.out.results(connection.read()?).await
        });

    Application::new("desk")
        .description("Read support tickets.")
        .version("1.0.0")
        .plugins((
            help(),
            manifest(),
            format(),
            // The same restriction on an option a plugin contributes.
            profiles().with_options(|edits| {
                edits.profile.cli(false);
            }),
        ))
        .command(list)
        .command(inbox)
}
