//! An application that takes the names of a plugin's options for its own, and gives the plugin's
//! global options and the options of its Commands others.

mod audit;

use loomcli_core::{Application, Command, Context, Opt};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;

use audit::audit;

fn main() -> std::process::ExitCode {
    let pack = Command::new("pack")
        .description("Pack a kit.")
        .action(|ctx: Context| async move {
            let audit: Option<String> = ctx.option("audit")?;
            let config: Option<String> = ctx.option("config")?;
            let trace: bool = ctx.option("trace")?;
            let detail: Option<String> = ctx.option("detail")?;
            let shown = |value: Option<String>| value.unwrap_or_else(|| "none".to_owned());
            ctx.out
                .print(&format!(
                    "pack: audit={} config={} trace={trace} detail={}",
                    shown(audit),
                    shown(config),
                    shown(detail)
                ))
                .await
        });

    Application::new("kit")
        .version("1.0.0")
        .description("Pack and send kits.")
        .plugins((
            help(),
            manifest(),
            audit().with_options(|edits| {
                edits.audit.rename("trace");
                edits.level.rename("detail");
                edits.named("config").rename("layout");
            }),
        ))
        .global_option("audit", Opt::string().description("Name the auditor."))
        .global_option(
            "config",
            Opt::string()
                .description("Choose a build profile.")
                .env(["KIT_CONFIG"]),
        )
        .command(pack)
        .main()
}
