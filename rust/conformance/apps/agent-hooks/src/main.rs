//! An application that adds its own commands to the hooks Claude Code and Codex run.

use loomcli_core::{Application, Command, Context, Inputs};
use loomcli_plugins::agent_hooks::{
    AgentHook, AgentHookEvent, AgentHookFilteredEvent, agent_hooks,
};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;

#[derive(Inputs)]
struct Guide {
    /// Print the short form a session starts with.
    #[option]
    hook: bool,
}

fn main() -> std::process::ExitCode {
    let guide = Command::new("guide")
        .description("Print how to use the application.")
        .inputs::<Guide>()
        .action(|ctx: Context<Guide>| async move {
            ctx.out
                .print(if ctx.inputs.hook { "Short." } else { "Long." })
                .await
        });
    let save = Command::new("save")
        .description("Save the session.")
        .action(|ctx: Context| async move { ctx.out.print("Saved.").await });

    Application::new("agent-hooks")
        .description("Add its own commands to the hooks of a coding agent.")
        .plugins((
            help(),
            format(),
            agent_hooks([
                AgentHook::matching(
                    AgentHookFilteredEvent::SessionStart,
                    "startup",
                    ["guide", "--hook"],
                ),
                AgentHook::new(AgentHookEvent::Stop, ["save"]),
            ]),
        ))
        .command(guide)
        .command(save)
        .main()
}
