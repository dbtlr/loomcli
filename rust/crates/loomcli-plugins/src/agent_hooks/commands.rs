//! The `hooks` Command group and the plugin that attaches it.

use std::sync::Arc;

use loomcli_core::{
    Command, Context, Inputs, Plugin, RowView, RowViews, RowsResult, ViewContribution,
};
use loomcli_validators::one_of;

use super::change;
use super::hook::AgentHook;
use super::install::{install_hooks, say_after_install};
use super::status::hooks_status;
use super::survey::ChildRun;
use super::types::{AgentHookAgent, AgentHookChange, AgentHookStatus};
use super::uninstall::{say_after_uninstall, uninstall_hooks};
use crate::PACKAGE_NAME;
use crate::format::views::json;
use crate::own_spelling::OwnSpelling;

/// The options of `hooks install`.
#[derive(Inputs)]
struct InstallInputs {
    /// The agent to add them to: claude or codex. Every agent found when left out.
    #[option(validate = one_of(["claude", "codex"]))]
    agent: Option<String>,
}

/// The options of `hooks status`.
#[derive(Inputs)]
struct StatusInputs {
    /// The agent to report on: claude or codex. Every agent found when left out.
    #[option(validate = one_of(["claude", "codex"]))]
    agent: Option<String>,
}

/// The options of `hooks uninstall`.
#[derive(Inputs)]
struct UninstallInputs {
    /// The agent to remove them from: claude or codex. Every agent they were added to when left out.
    #[option(validate = one_of(["claude", "codex"]))]
    agent: Option<String>,
}

/// The agent `--agent` named; the validator already limited the value to the two names.
fn agent_of(agent: Option<&str>) -> Option<AgentHookAgent> {
    agent.and_then(AgentHookAgent::named)
}

/// The run a child acts on, read from its action context.
fn child_run<'a, I, Row>(
    context: &'a Context<I, RowsResult<Row>>,
    hooks: &'a [AgentHook],
) -> ChildRun<'a, Row> {
    ChildRun {
        name: &context.graph.name,
        host: &context.host,
        signal: &context.signal,
        log: &context.log,
        out: &context.out,
        hooks,
        agent_option: OwnSpelling::on_command(context, &["hooks", "install"], "agent"),
    }
}

/// The views of a row of `install` or `uninstall`.
fn change_views() -> RowViews<AgentHookChange> {
    RowViews::new()
        .view("text", RowView::new(change::text))
        .view("json", json::<[AgentHookChange]>())
}

/// Adds the application's hooks to each agent.
fn install_command(
    hooks: &Arc<[AgentHook]>,
) -> Command<InstallInputs, RowsResult<AgentHookChange>> {
    let hooks = Arc::clone(hooks);
    Command::new("install")
        .description("Add this application's hooks to your coding agents.")
        .inputs::<InstallInputs>()
        .rows(change_views())
        .action(
            move |context: Context<InstallInputs, RowsResult<AgentHookChange>>| {
                let hooks = Arc::clone(&hooks);
                async move {
                    let run = child_run(&context, &hooks);
                    let named = agent_of(context.inputs.agent.as_deref());
                    let rows = install_hooks(&run, named).await?;
                    context.out.results(rows.clone()).await?;
                    say_after_install(&run, &rows).await
                }
            },
        )
}

/// Reports each hook's state at each agent, and changes nothing.
fn status_command(hooks: &Arc<[AgentHook]>) -> Command<StatusInputs, RowsResult<AgentHookStatus>> {
    let hooks = Arc::clone(hooks);
    Command::new("status")
        .description("Report whether this application's hooks are in your coding agents' settings.")
        .inputs::<StatusInputs>()
        .rows(
            RowViews::new()
                .view("text", super::views::agent_hook_status())
                .view("json", json::<[AgentHookStatus]>()),
        )
        .action(
            move |context: Context<StatusInputs, RowsResult<AgentHookStatus>>| {
                let hooks = Arc::clone(&hooks);
                async move {
                    let run = child_run(&context, &hooks);
                    let named = agent_of(context.inputs.agent.as_deref());
                    let report = hooks_status(&run, named).await?;
                    context.out.results(report.rows).await?;
                    for notice in &report.notices {
                        context.out.info(notice).await?;
                    }
                    Ok(())
                }
            },
        )
}

/// Removes each hook an install added.
fn uninstall_command(
    hooks: &Arc<[AgentHook]>,
) -> Command<UninstallInputs, RowsResult<AgentHookChange>> {
    let hooks = Arc::clone(hooks);
    Command::new("uninstall")
        .description("Remove this application's hooks from your coding agents.")
        .inputs::<UninstallInputs>()
        .rows(change_views())
        .action(
            move |context: Context<UninstallInputs, RowsResult<AgentHookChange>>| {
                let hooks = Arc::clone(&hooks);
                async move {
                    let run = child_run(&context, &hooks);
                    let named = agent_of(context.inputs.agent.as_deref());
                    let rows = uninstall_hooks(&run, named).await?;
                    context.out.results(rows.clone()).await?;
                    say_after_uninstall(&run, &rows, named).await
                }
            },
        )
}

/// The plugin: the `hooks` group and its three children.
pub(super) fn plugin(hooks: Arc<[AgentHook]>) -> Plugin {
    Plugin::new(format!("{PACKAGE_NAME}/agent-hooks"))
        .views([ViewContribution::from(super::views::agent_hook_status())])
        .commands([Command::new("hooks")
            .description("Manage this application's hooks in your coding agents.")
            .command(install_command(&hooks))
            .command(status_command(&hooks))
            .command(uninstall_command(&hooks))])
}
