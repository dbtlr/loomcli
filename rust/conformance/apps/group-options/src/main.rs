//! Options declared on groups and on some of their Commands.

use loomcli_core::{Application, Command, Context, Opt, StringOpt};
use loomcli_plugins::suggestions::suggestions;

fn vault() -> StringOpt {
    Opt::string().description("The vault to use.")
}

fn root() -> StringOpt {
    Opt::string().description("The folder to read.")
}

fn key() -> StringOpt {
    Opt::string().description("The key to use.")
}

fn tag() -> StringOpt {
    Opt::string().description("The tag to use.")
}

fn main() -> std::process::ExitCode {
    let list = Command::new("list")
        .description("List the vaults.")
        .option(
            "limit",
            Opt::string().description("How many vaults to list."),
        )
        .action(|ctx: Context| async move { ctx.out.print("list").await });
    let status = Command::new("status")
        .description("Show one vault.")
        .option("vault", vault())
        .option("root", root())
        .action(|ctx: Context| async move { ctx.out.print("status").await });
    let check = Command::new("check")
        .description("Check the vaults.")
        .option("root", root())
        .action(|ctx: Context| async move { ctx.out.print("check").await });
    // `repair` is hidden and `fix` is deprecated, so no sentence names either.
    let repair = Command::new("repair")
        .description("Repair one vault.")
        .hidden()
        .option("vault", vault())
        .option("key", key())
        .action(|ctx: Context| async move { ctx.out.print("repair").await });
    let fix = Command::new("fix")
        .description("Fix one vault.")
        .deprecated("Use check instead.")
        .option("vault", vault())
        .action(|ctx: Context| async move { ctx.out.print("fix").await });
    // The group hides the options it only carries to a child.
    let vaults = Command::new("vault")
        .description("Work with vaults.")
        .option("vault", vault().hidden())
        .option("root", root().hidden())
        .option("key", key().hidden())
        .command(list)
        .command(status)
        .command(check)
        .command(repair)
        .command(fix);

    let add = Command::new("add")
        .description("Add a note.")
        .option("tag", tag())
        .action(|ctx: Context| async move { ctx.out.print("add").await });
    let show = Command::new("show")
        .description("Show a note.")
        .action(|ctx: Context| async move { ctx.out.print("show").await });
    // `prune` hides `--trace`, so no sentence names it.
    let prune = Command::new("prune")
        .description("Remove old notes.")
        .option(
            "trace",
            Opt::boolean().description("Print each step.").hidden(),
        )
        .action(|ctx: Context| async move { ctx.out.print("prune").await });
    // `note` runs with its own `--tag` and has children.
    let note = Command::new("note")
        .description("Work with notes.")
        .option("tag", tag())
        .command(add)
        .command(show)
        .command(prune)
        .action(|ctx: Context| async move { ctx.out.print("note").await });

    Application::new("group-options")
        .description("Declare options on groups and on some of their commands.")
        .plugins([suggestions()])
        .command(vaults)
        .command(note)
        .main()
}
