//! An application that takes the names of a plugin's options for its own, and gives the plugin's
//! global options and the options of its Commands other names, letters, and aliases.

mod audit;

use loomcli_core::{Application, Command, Context, Inputs, Opt, WithOptions};
use loomcli_plugins::completion::completion;
use loomcli_plugins::format::format;
use loomcli_plugins::help::extension::{CommandExample, HELP_COMMAND, HelpCommandFacts};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::suggestions::suggestions;

use audit::audit;

#[derive(Inputs)]
#[inputs(requires("remote", "region"))]
struct Connect {
    /// Choose a connection profile.
    #[option(cli = false, env = "KIT_PROFILE")]
    profile: String,
    /// Use the remote service.
    #[option]
    remote: bool,
    /// Select the remote region.
    #[option(cli = false, env = "KIT_REGION")]
    region: Option<String>,
}

fn main() -> std::process::ExitCode {
    let pack = Command::new("pack")
        .description("Pack a kit.")
        .extend([HELP_COMMAND.value(
            HelpCommandFacts::new()
                .details("Packs every tool.")
                .examples(vec![CommandExample::new("pack -h attic")]),
        )])
        // The released `-h` of the help option is this application's own.
        .option(
            "host",
            Opt::string().description("Name the host.").short('h'),
        )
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
                .await?;
            let tally: u32 = ctx.option("tally")?;
            let tag: Vec<String> = ctx.option("tag")?;
            let style: Option<String> = ctx.option("style")?;
            let sign: bool = ctx.option("sign")?;
            let tag = (!tag.is_empty()).then(|| tag.join(","));
            ctx.out
                .print(&format!(
                    "pack: tally={tally} tag={} mode={} sign={sign}",
                    shown(tag),
                    shown(style)
                ))
                .await?;
            let host: Option<String> = ctx.option("host")?;
            if let Some(host) = host {
                ctx.out.print(&format!("pack: host={host}")).await?;
            }
            Ok(())
        });

    Application::new("kit")
        .version("1.0.0")
        .description("Pack and send kits.")
        .plugins((
            // The application takes `-h` for its own `--host`, so help takes other spellings.
            help().plugin().with_options(|edits| {
                edits.help.rename("usage").short('u');
            }),
            manifest(),
            completion(),
            suggestions(),
            format().with_options(|edits| {
                edits.named("format").rename("output");
                edits.named("fields").rename("select");
            }),
            audit().with_options(|edits| {
                edits.audit.rename("trace").short('r');
                edits
                    .tally
                    .short('y')
                    .aliases(Vec::<String>::new())
                    .visible_aliases(["passes"]);
                edits.tag.remove_short().aliases(["label"]);
                // `-t` is the letter `tally` releases in this same call.
                edits.mode.rename("style").short('t');
                edits
                    .sign
                    .visible_aliases(Vec::<String>::new())
                    .aliases(["approve"]);
                edits.level.rename("detail");
                edits.named("config").rename("layout");
            }),
        ))
        .global_option("audit", Opt::string().description("Name the auditor."))
        .global_option(
            "config",
            Opt::string()
                .description("Choose a build profile.")
                .short('a')
                .env(["KIT_CONFIG"]),
        )
        .command(
            Command::new("connect")
                .description("Show the selected profile.")
                .inputs::<Connect>()
                .action(|ctx: Context<Connect>| async move {
                    if ctx.inputs.remote
                        && let Some(region) = &ctx.inputs.region
                    {
                        return ctx
                            .out
                            .print(&format!("{} in {region}", ctx.inputs.profile))
                            .await;
                    }
                    ctx.out.print(&ctx.inputs.profile).await
                }),
        )
        .command(pack)
        .main()
}
