//! A private plugin that uses the public plugin contract as any third-party plugin would: it adds
//! one Command, one control option whose middleware takes the invocation over, one Command
//! extension that middleware reads, and one failure hint.

use loomcli_core::{
    Activation, Command, CommandTarget, Context, Extension, Failure, FailureHookContext, Inputs,
    InvokedBy, MiddlewareContext, Next, Outcome, Plugin, UnknownOptionError, read_extension,
};
use loomcli_plugins::boxed::{BoxConfig, boxed};
use loomcli_plugins::heading::{HeadingConfig, heading};
use loomcli_plugins::list::{ListConfig, list};
use loomcli_plugins::rule::rule;
use serde::{Deserialize, Serialize};

/// The plugin's package name: its identity, and the prefix of its extension.
const PACKAGE_NAME: &str = "@loom/projections-about";

/// A sentence a Command declares for `--about` to print after its description.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AboutFacts {
    /// The sentence.
    pub note: String,
}

/// `@loom/projections-about/command`.
pub const ABOUT_COMMAND: Extension<CommandTarget, AboutFacts> =
    Extension::new("@loom/projections-about/command");

/// The plugin's options.
#[derive(Inputs)]
pub struct AboutOptions {
    /// Describe the selected command and exit.
    #[option(short = 'a', control)]
    pub about: bool,
}

/// Prints the routed path, or the application's name for the root, then the description and the
/// declared note. It never runs `next`, so the routed action never runs.
async fn describe(context: MiddlewareContext<AboutOptions>, _next: Next) -> Outcome {
    let command = &context.command;
    let graph = &context.graph;
    let routed = !command.path.is_empty();
    let mut lines = vec![if routed {
        format!("{} {}", graph.name, command.path.join(" "))
    } else {
        graph.name.clone()
    }];
    lines.extend(if routed {
        command.description.clone()
    } else {
        graph.description.clone()
    });
    lines.extend(read_extension(command, &ABOUT_COMMAND)?.map(|facts| facts.note));
    for line in lines {
        context.out.print(&line).await?;
    }
    Ok(())
}

/// Points an unknown option at `--about` for the routed Command, from declared names only.
fn about_hint(failure: &dyn Failure, context: &FailureHookContext) -> Option<String> {
    if !failure.is::<UnknownOptionError>() || context.invoked_by != InvokedBy::Argv {
        return None;
    }
    let command: Vec<&str> = std::iter::once(context.application.as_str())
        .chain(context.path.iter().map(String::as_str))
        .chain(std::iter::once("--about"))
        .collect();
    Some(format!(
        "Run \"{}\" to describe this command.",
        command.join(" ")
    ))
}

/// Renders a short report through four pack views.
async fn answer(context: Context) -> Outcome {
    let out = context.out;
    out.render("Ping", &heading(HeadingConfig::new())).await?;
    out.render(
        &vec!["One reply".to_owned()],
        &list(ListConfig::<String>::new()),
    )
    .await?;
    out.render("", &rule()).await?;
    out.render("Pong.", &boxed(BoxConfig::new().title("Result")))
        .await
}

/// The about plugin.
pub fn about() -> Plugin<AboutOptions> {
    Plugin::new(PACKAGE_NAME)
        .commands([Command::new("ping")
            .description("Answer with a short report.")
            .action(answer)])
        .options::<AboutOptions>()
        .extensions([ABOUT_COMMAND])
        .middleware(Activation::options(["about"]), describe)
        .on_failure(about_hint)
}
