//! The `skills` Command group and the plugin that attaches it.

use std::path::PathBuf;
use std::sync::Arc;

use loomcli_core::{
    Command, Context, Error, Inputs, Plugin, RowViews, RowsResult, ViewContribution,
};
use loomcli_validators::one_of;

use super::Declared;
use super::WritingVerb;
use super::choice::Choice;
use super::global::{ChildRun, InstallRequestFacts, Options, install_global, uninstall_global};
use super::project::{ProjectDirectory, ProjectRequest, directory_needs_project, install_project};
use super::status::{self, SkillStatus};
use super::targets::SkillTarget;
use super::wording::InstallSpellings;
use crate::PACKAGE_NAME;
use crate::format::views::json;
use crate::own_spelling::OwnSpelling;

/// The options of `skills install`.
#[derive(Inputs)]
struct InstallInputs {
    /// The skills to install. The default ones when left out.
    #[argument]
    skill: Vec<String>,
    /// The agents to install for: claude, or agents for Codex and others. Both when left out.
    #[option(validate = one_of(["claude", "agents"]))]
    agent: Option<String>,
    /// Install into the current repository instead of your home folder.
    #[option]
    project: bool,
    /// Find the repository from this directory instead of the current one.
    #[option(short = 'C', validate = ProjectDirectory)]
    directory: Option<PathBuf>,
    /// Replace skill files that something else wrote or that you changed.
    #[option]
    force: bool,
}

/// The names `skills update` takes.
#[derive(Inputs)]
struct UpdateInputs {
    /// The skills to update. Every installed one when left out.
    #[argument]
    skill: Vec<String>,
}

/// The options of `skills uninstall`.
#[derive(Inputs)]
struct UninstallInputs {
    /// The skills to remove. Every installed one when left out.
    #[argument]
    skill: Vec<String>,
    /// The agents to remove the skills from: claude or agents. Both when left out.
    #[option(validate = one_of(["claude", "agents"]))]
    agent: Option<String>,
}

/// The target `--agent` named; the validator already limited the value to the two names.
fn target_of(agent: Option<&str>) -> Option<SkillTarget> {
    agent.and_then(SkillTarget::named)
}

/// The run a child acts on, read from its action context.
fn child_run<'a, I, R>(context: &'a Context<I, R>, name: &'a str) -> ChildRun<'a, R> {
    ChildRun {
        name,
        graph: &context.graph,
        log: &context.log,
        host: &context.host,
        signal: &context.signal,
        out: &context.out,
        options: Options {
            install: InstallSpellings {
                agent: on(context, "install", "agent"),
                directory: on(context, "install", "directory"),
                force: on(context, "install", "force"),
                project: on(context, "install", "project"),
            },
            uninstall_agent: on(context, "uninstall", "agent"),
            directory: OwnSpelling::of(context.own_option("directory"), "directory"),
            project: OwnSpelling::of(context.own_option("project"), "project"),
        },
    }
}

/// One option of a `skills` child.
fn on<I, R>(context: &Context<I, R>, child: &str, declared: &str) -> OwnSpelling {
    OwnSpelling::on_command(context, &["skills", child], declared)
}

/// `install`: global folders recorded in the installation record, or `--project` copies at the
/// repository root.
fn install_command(declared: &Arc<Declared>) -> Command<InstallInputs> {
    let declared = Arc::clone(declared);
    Command::new("install")
        .description("Install the skills for your coding agents.")
        .inputs::<InstallInputs>()
        .action(move |context: Context<InstallInputs>| {
            let declared = Arc::clone(&declared);
            async move {
                let name = context.graph.name.clone();
                let run = child_run(&context, &name);
                let inputs = &context.inputs;
                let agent = target_of(inputs.agent.as_deref());
                let choice = Choice::without(&inputs.skill, &declared.optional);
                if inputs.project {
                    let request = ProjectRequest {
                        choice,
                        agent,
                        directory: inputs.directory.as_deref(),
                    };
                    return install_project(&run, &declared, &request).await;
                }
                if inputs.directory.is_some() {
                    return Err(Error::from(directory_needs_project(&run)));
                }
                let facts = InstallRequestFacts {
                    choice,
                    verb: WritingVerb::Install,
                    agent,
                    force: inputs.force,
                };
                install_global(&run, &declared, &facts).await
            }
        })
}

/// `update`: the skills of each target whose record lists folders, brought up to date.
fn update_command(declared: &Arc<Declared>) -> Command<UpdateInputs> {
    let declared = Arc::clone(declared);
    Command::new("update")
        .description("Bring installed skills up to date with this version.")
        .inputs::<UpdateInputs>()
        .action(move |context: Context<UpdateInputs>| {
            let declared = Arc::clone(&declared);
            async move {
                let name = context.graph.name.clone();
                let run = child_run(&context, &name);
                let facts = InstallRequestFacts {
                    choice: Choice::of(&context.inputs.skill),
                    verb: WritingVerb::Update,
                    agent: None,
                    force: false,
                };
                install_global(&run, &declared, &facts).await
            }
        })
}

/// `uninstall`: the recorded folders of the selected targets, or the named skills' alone, removed
/// whole. It calls no loader.
fn uninstall_command() -> Command<UninstallInputs> {
    Command::new("uninstall")
        .description("Remove the skills from your coding agents.")
        .inputs::<UninstallInputs>()
        .action(|context: Context<UninstallInputs>| async move {
            let name = context.graph.name.clone();
            let run = child_run(&context, &name);
            let choice = Choice::of(&context.inputs.skill);
            uninstall_global(&run, &choice, target_of(context.inputs.agent.as_deref())).await
        })
}

#[derive(Inputs)]
struct StatusInputs {
    /// The skills to report on. Every one when left out.
    #[argument]
    skill: Vec<String>,
    /// The agents to report on: claude or agents. Both when left out.
    #[option(validate = one_of(["claude", "agents"]))]
    agent: Option<String>,
    /// Report on the current repository's skills instead of your home folder's.
    #[option]
    project: bool,
    /// Find the repository from this directory instead of the current one.
    #[option(short = 'C', validate = ProjectDirectory)]
    directory: Option<PathBuf>,
}

fn status_command(declared: &Arc<Declared>) -> Command<StatusInputs, RowsResult<SkillStatus>> {
    let declared = Arc::clone(declared);
    Command::new("status")
        .description("Report whether each skill is installed and up to date.")
        .inputs::<StatusInputs>()
        .rows(
            RowViews::new()
                .view("text", super::views::skill_status())
                .view("json", json::<[SkillStatus]>()),
        )
        .action(
            move |context: Context<StatusInputs, RowsResult<SkillStatus>>| {
                let declared = Arc::clone(&declared);
                async move {
                    let run = child_run(&context, &context.graph.name);
                    let request = ProjectRequest {
                        choice: Choice::of(&context.inputs.skill),
                        agent: target_of(context.inputs.agent.as_deref()),
                        directory: context.inputs.directory.as_deref(),
                    };
                    let report =
                        status::report(&run, &declared, context.inputs.project, &request).await?;
                    context.out.results(report.rows).await?;
                    for notice in report.notices {
                        context.out.info(&notice).await?;
                    }
                    Ok(())
                }
            },
        )
}

/// The plugin: the `skills` group and its four children.
pub(super) fn plugin(declared: Declared) -> Plugin {
    let declared = Arc::new(declared);
    let selections = Arc::clone(&declared);
    Plugin::new(format!("{PACKAGE_NAME}/skills"))
        .extensions([super::extension::SKILL_COMMAND])
        .on_graph_built(move |graph| {
            for selection in &selections.selections {
                super::selection::selected_commands(
                    graph,
                    &selection.paths,
                    Some(&selection.skill),
                )?;
            }
            super::graphs::record(graph, &selections);
            Ok(())
        })
        .views([ViewContribution::from(super::views::skill_status())])
        .commands([Command::new("skills")
            .description("Install this application's agent skills.")
            .command(install_command(&declared))
            .command(update_command(&declared))
            .command(uninstall_command())
            .command(status_command(&declared))])
}
