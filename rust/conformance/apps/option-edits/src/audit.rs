//! `@acme/audit`, a third-party plugin written with no support for customization.

use loomcli_core::{
    Activation, Command, Context, Inputs, Issue, MiddlewareContext, NoInputs, Opt, Plugin,
    RowViews, RowsResult, ValidationContext, Validator, View,
};
use loomcli_validators::one_of;
use serde::Serialize;

#[derive(Inputs)]
pub struct AuditOptions {
    /// Record what the run did.
    #[option(short = 'a', env = "KIT_AUDIT")]
    audit: bool,
    /// Choose how much to record.
    #[option(default = "info", validate = one_of(["info", "debug"]))]
    level: String,
    /// Choose how to write the record.
    #[option(short = 'm', last_wins)]
    mode: Option<String>,
    /// Sign the record.
    #[option(polarity = "both", visible_aliases = ["seal"])]
    sign: bool,
    /// Tag the record.
    #[option(short = 'g')]
    tag: Vec<String>,
    /// Count the passes.
    #[option(count, short = 't', aliases = ["count"])]
    tally: u32,
}

#[derive(Inputs)]
struct ReportInputs {
    /// Read the report's layout from this file.
    #[option]
    config: Option<String>,
    /// Print even when nothing changed.
    #[option(short = 'f')]
    force: bool,
}

/// Accepts the name of a JSON file.
struct JsonFile;

impl Validator for JsonFile {
    type Output = String;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<String, Vec<Issue>> {
        if input.ends_with(".json") {
            Ok(input.to_owned())
        } else {
            Err(vec![Issue::new("Name a .json file.")])
        }
    }
}

fn shown(value: Option<&str>) -> &str {
    value.unwrap_or("none")
}

fn send() -> Command {
    Command::new("send")
        .description("Send the audit report.")
        .option(
            "config",
            Opt::string()
                .description("Read the address from this file.")
                .validate(JsonFile),
        )
        .action(|ctx: Context| async move {
            let config: Option<String> = ctx.option("config")?;
            ctx.out
                .print(&format!("send: config={}", shown(config.as_deref())))
                .await
        })
}

#[derive(Clone, Serialize)]
struct Entry {
    entry: &'static str,
    pass: u32,
}

fn list() -> Command<NoInputs, RowsResult<Entry>> {
    let entries = View::new(|rows: &[Entry], _| {
        rows.iter()
            .map(|row| format!("{}\n", row.entry))
            .collect::<String>()
    });
    Command::new("list")
        .description("List the audit entries.")
        .rows(RowViews::new().view("list", entries))
        .action(|ctx: Context<NoInputs, RowsResult<Entry>>| async move {
            ctx.out
                .results([Entry {
                    entry: "sealed",
                    pass: 1,
                }])
                .await
        })
}

pub fn audit() -> Plugin<AuditOptions> {
    let report = Command::new("report")
        .description("Print the audit report.")
        .inputs::<ReportInputs>()
        .command(send())
        .command(list())
        .action(|ctx: Context<ReportInputs>| async move {
            ctx.out
                .print(&format!(
                    "report: config={} force={}",
                    shown(ctx.inputs.config.as_deref()),
                    ctx.inputs.force
                ))
                .await
        });
    Plugin::new("@acme/audit")
        .options::<AuditOptions>()
        .commands([report])
        .middleware(
            Activation::options(["audit"]),
            |ctx: MiddlewareContext<AuditOptions>, next| async move {
                let level = if ctx.own_options.validated("level") {
                    ctx.own_options.option::<Option<String>>("level")?
                } else {
                    None
                };
                ctx.out
                    .info(&format!("audit: level={}", shown(level.as_deref())))
                    .await?;
                next.run().await?;
                Ok(())
            },
        )
}
