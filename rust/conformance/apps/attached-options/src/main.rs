//! Options that plugins attach and the application renames.

use loomcli_core::{
    Activation, Application, Command, Context, Inputs, MiddlewareContext, NoInputs, NoOptions, Opt,
    Plugin, ResultViews, RowViews, RowsResult, ValueResult, View, WithOptions,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_validators::one_of;
use serde::Serialize;

#[derive(Inputs)]
#[inputs(option_set, requires("log-group", "stamp"))]
struct StampOptions {
    /// Group related runs.
    #[option(validate = one_of(["build", "deploy"]))]
    log_group: Option<String>,
    /// Label this run.
    #[option]
    stamp: Option<String>,
}

/// Attaches its set by default, and says what it read under its own names.
fn stamp() -> Plugin<StampOptions> {
    Plugin::typed("attached-options/stamp").middleware(
        Activation::Always,
        |ctx: MiddlewareContext<NoOptions>, next| async move {
            next.run().await?;
            if ctx.own_options.validated("stamp")
                && ctx.own_options.option::<Option<String>>("stamp")?.is_some()
            {
                ctx.out.info("Stamped this run.").await?;
            }
            Ok(())
        },
    )
}

/// Another plugin's Command, which the stamp plugin's default placement leaves alone.
fn doctor() -> Plugin {
    Plugin::new("attached-options/doctor").commands([Command::new("doctor")
        .description("Check the projectors.")
        .action(|ctx: Context| async move { ctx.out.print("ready").await })])
}

#[derive(Clone, Serialize)]
struct Screening {
    film: &'static str,
    screen: &'static str,
    start: &'static str,
}

const PROGRAMME: [Screening; 3] = [
    Screening {
        film: "35mm",
        screen: "02",
        start: "17:10",
    },
    Screening {
        film: "dcp",
        screen: "03",
        start: "18:00",
    },
    Screening {
        film: "35mm",
        screen: "01",
        start: "19:20",
    },
];

#[derive(Clone, Serialize)]
struct Halls {
    halls: u32,
}

fn main() -> std::process::ExitCode {
    let list = View::new(|rows: &[Screening], _| {
        rows.iter()
            .map(|row| format!("{} {}\n", row.start, row.film))
            .collect::<String>()
    });
    // `--format` is the film's format here, so the formatter's own option takes another name.
    let shows = Command::new("shows")
        .description("List the screenings.")
        .option(
            "format",
            Opt::string()
                .description("Keep one film format.")
                .multiple(),
        )
        .rows(RowViews::new().view("list", list))
        .action(|ctx: Context<NoInputs, RowsResult<Screening>>| async move {
            let films: Vec<String> = ctx.option("format")?;
            let rows: Vec<Screening> = PROGRAMME
                .into_iter()
                .filter(|row| films.is_empty() || films.iter().any(|film| film == row.film))
                .collect();
            ctx.out.results(rows).await
        });
    let halls = Command::new("halls")
        .description("Count the halls.")
        .result(ResultViews::new().view(
            "text",
            View::new(|value: &Halls, _| format!("{} halls\n", value.halls)),
        ))
        .action(|ctx: Context<NoInputs, ValueResult<Halls>>| async move {
            ctx.out.results(Halls { halls: 3 }).await
        });
    let days = Command::new("days").description("Work with days.").command(
        Command::new("list")
            .description("List the days.")
            .action(|ctx: Context| async move { ctx.out.print("sat").await }),
    );

    Application::new("attached-options")
        .description("Rename options that plugins attach.")
        .plugins((
            help(),
            manifest(),
            format().with_options(|edits| {
                edits.named("format").rename("output");
            }),
            stamp().with_options(|edits| {
                edits.stamp.rename("label");
            }),
            doctor(),
        ))
        .command(shows)
        .command(halls)
        .command(days)
        .main()
}
