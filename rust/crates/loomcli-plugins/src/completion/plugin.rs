use std::{future::Future, sync::Arc};

use loomcli_core::{
    AnyPlugin, Arg, Command, Context, Error, Issue, Plugin, ValidationContext, Validator, View,
    locate_os,
};

use super::answer::{SHELL_DEFAULT, answer_with};
use super::completer::{CompleterContext, CompletionValue};
use super::judge::check_completers;
use super::named::Completers;
use super::run::ChildRun;
use super::scripts::{bash_script, fish_script, nu_script, powershell_script, zsh_script};
use super::shells::{SHELL_NAMES, Shell};
use crate::PACKAGE_NAME;

use super::extension::{COMPLETION_ARGUMENT, COMPLETION_INPUT};
use super::{install, messages, run, shells, uninstall, update};

pub use crate::installation::RefreshContext;

/// The `afterReplace` refresh the self-update plugin runs: the new binary runs `completion update`,
/// because the replaced process holds the old version's scripts, and its output passes through. A
/// child that fails or cannot start adds a `warn` log event and returns, because the binary update
/// succeeded.
///
/// # Errors
///
/// None today: a refresh reports its failures as log events and the line it writes for the
/// operator. The result is for the self-update plugin's step, which accepts a failure.
pub async fn refresh_completion(context: RefreshContext<'_>) -> Result<(), Error> {
    crate::installation::refresh_by_running(context, &REFRESH).await;
    Ok(())
}

/// The words, warning, and sentence of this plugin's refresh.
const REFRESH: crate::installation::Refresh = crate::installation::Refresh {
    words: &["completion", "update"],
    warning: || messages::COMPLETION_REFRESH_FAILED.into(),
    not_started: |path, name| messages::completion_not_refreshed(path, name).into(),
    records: || shells::SHELLS.into_iter().map(run::record_name).collect(),
    skipped: || messages::COMPLETION_REFRESH_SKIPPED.into(),
};

/// The text as it is, with no markup resolved and no newline added, because another program reads
/// these bytes: a shell sources a completion script. It renders through `out`, so a reader that
/// closes stdout ends the run as it does any write.
fn exact_text() -> View<String> {
    View::new(|text: &String, context| context.style.escape(text))
}

/// The shell names `install` and `uninstall` accept.
struct ShellInput;

impl Validator for ShellInput {
    type Output = String;

    fn validate(&self, input: &str, _context: &ValidationContext) -> Result<String, Vec<Issue>> {
        if SHELL_NAMES.contains(&input) {
            return Ok(input.to_owned());
        }
        Err(vec![Issue::new(messages::shell_issue(&SHELL_NAMES)).code(
            "@loomcli/validators/one-of",
            serde_json::json!({ "values": SHELL_NAMES }),
        )])
    }

    fn input_schema(&self) -> loomcli_core::InputSchema {
        let mut schema = serde_json::Map::new();
        schema.insert("type".to_owned(), "string".into());
        schema.insert("enum".to_owned(), serde_json::json!(SHELL_NAMES));
        Some(loomcli_core::with_schema_dialect(schema))
    }
}

/// One child that prints the script its shell sources, for the application it is installed in.
fn shell_command(
    name: &str,
    shell: &str,
    script: fn(&str) -> String,
) -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done> {
    Command::new(name)
        .description(format!("Print the {shell} completion script."))
        .action(move |context: Context| async move {
            let text = script(&context.graph.name);
            context.out.render(&text, &exact_text()).await
        })
}

/// What every installing child reads from its action context.
fn child_run(context: &Context) -> ChildRun {
    ChildRun {
        name: context.graph.name.clone(),
        host: Arc::clone(&context.host),
        signal: context.signal.clone(),
        out: context.out.clone(),
        log: context.log.clone(),
    }
}

/// The shell an `install` or `uninstall` argument names, or none when it was left out.
fn shell_argument(context: &Context) -> Result<Option<Shell>, Error> {
    let name = context.argument::<Option<String>>("shell")?;
    Ok(name.as_deref().and_then(Shell::named))
}

/// The hidden Command the scripts call. The words arrive after a bare `--`, so the parser never
/// reads one of them as an option.
fn answer_command(
    completers: Arc<Completers>,
) -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done> {
    Command::new("__complete")
        .passthrough(loomcli_core::Passthrough::new().native())
        .description("Answer a completion script.")
        .hidden()
        .action(move |context: Context| {
            let completers = Arc::clone(&completers);
            async move {
                // The line protocol offers text. Let the shell complete an undecodable
                // prefix itself, but keep any earlier path words for the grammar.
                let (prefix, earlier) = context
                    .passthrough
                    .split_last()
                    .map_or((Some(""), &[][..]), |(last, earlier)| {
                        (last.to_str(), earlier)
                    });
                let text = match prefix {
                    Some(prefix) => {
                        let position = locate_os(&context.graph, earlier, prefix);
                        answer_with(&context, position, &completers).await?
                    }
                    None => format!(":{SHELL_DEFAULT}\n"),
                };
                context.out.render(&text, &exact_text()).await
            }
        })
}

/// `install`: the script and startup line of the shell its argument names, or the login shell.
fn install_command() -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done>
{
    Command::new("install")
        .description("Install completion for your shell.")
        .argument(
            "shell",
            Arg::string()
                .description(
                    "The shell: bash, zsh, fish, pwsh, or nu. Your login shell when left out.",
                )
                .validate(ShellInput),
        )
        .action(|context: Context| async move {
            let shell = shell_argument(&context)?;
            install::install_shell(&child_run(&context), shell).await
        })
}

/// `update`: every recorded shell's script and line brought up to this version.
fn update_command() -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done> {
    Command::new("update")
        .description("Bring installed completion up to date with this version.")
        .action(|context: Context| async move { update::update_shells(&child_run(&context)).await })
}

/// `uninstall`: the script and line of the shell its argument names, or of every installed shell.
fn uninstall_command() -> Command<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done>
{
    Command::new("uninstall")
        .description("Remove completion from your shell.")
        .argument(
            "shell",
            Arg::string()
                .description(
                    "The shell: bash, zsh, fish, pwsh, or nu. Every installed shell when left out.",
                )
                .validate(ShellInput),
        )
        .action(|context: Context| async move {
            let shell = shell_argument(&context)?;
            uninstall::uninstall_shells(&child_run(&context), shell).await
        })
}

/// The completion plugin's settings builder.
#[must_use]
pub struct Completion {
    completers: Completers,
}

/// The plugin that prints, installs, and answers shell completion scripts. Starts with no named
/// completers and registers both completion value-hint descriptors when installed.
pub fn completion() -> Completion {
    Completion {
        completers: Completers::new(),
    }
}

impl Completion {
    /// Registers the handler an input names with a `Values` hint. Registration replaces any
    /// handler already registered under this name.
    ///
    /// ```
    /// use loomcli_plugins::completion::completion;
    ///
    /// let _plugin = completion().completer("tasks", |ctx| async move {
    ///     let mut words = ctx.typed.options.get("project").cloned().unwrap_or_default();
    ///     words.extend(ctx.typed.arguments.get("ref").into_iter().flatten().cloned());
    ///     words.push(ctx.word.into());
    ///     Ok(words.into_iter().filter_map(|word| word.into_string().ok()).collect::<Vec<_>>())
    /// });
    /// ```
    ///
    /// ```compile_fail
    /// use loomcli_plugins::completion::completion;
    ///
    /// completion().completer("tasks", "task-1");
    /// ```
    ///
    /// ```compile_fail
    /// use loomcli_plugins::completion::completion;
    ///
    /// completion().completer("tasks", |_| async { Ok([1, 2]) });
    /// ```
    ///
    /// ```compile_fail
    /// use loomcli_plugins::completion::completion;
    ///
    /// struct TaskValue { text: &'static str }
    /// completion().completer("tasks", |_| async { Ok([TaskValue { text: "task-1" }]) });
    /// ```
    ///
    /// ```compile_fail
    /// use loomcli_plugins::completion::completion;
    ///
    /// completion().completer("tasks", |_| async { Ok("task-1") });
    /// ```
    ///
    /// ```compile_fail
    /// use loomcli_plugins::completion::completion;
    ///
    /// completion().completer("tasks", |word: String| async move { Ok([word]) });
    /// ```
    pub fn completer<F, Fut, I>(mut self, name: impl Into<String>, handler: F) -> Self
    where
        F: Fn(CompleterContext) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<I, Error>> + Send + 'static,
        I: IntoIterator,
        I::Item: Into<CompletionValue>,
    {
        self.completers.insert(
            name.into(),
            Box::new(move |context| {
                let answer = handler(context);
                Box::pin(async move { Ok(answer.await?.into_iter().map(Into::into).collect()) })
            }),
        );
        self
    }

    /// Builds the plugin with these settings.
    pub fn plugin(self) -> Plugin {
        let completers = Arc::new(self.completers);
        let group = Command::new("completion")
            .description("Print or install a shell completion script.")
            .command(shell_command("bash", "Bash", bash_script))
            .command(shell_command("zsh", "Zsh", zsh_script))
            .command(shell_command("fish", "Fish", fish_script))
            .command(shell_command("nu", "Nushell", nu_script))
            .command(shell_command("powershell", "PowerShell", powershell_script))
            .command(install_command())
            .command(update_command())
            .command(uninstall_command())
            .command(answer_command(Arc::clone(&completers)));
        Plugin::new(format!("{PACKAGE_NAME}/completion"))
            .commands([group])
            .extensions((COMPLETION_INPUT, COMPLETION_ARGUMENT))
            .on_graph_built(move |graph| check_completers(graph, &completers))
    }
}

impl From<Completion> for AnyPlugin {
    fn from(settings: Completion) -> Self {
        settings.plugin().into()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::expect_used)]

    use super::*;

    /// The published schema of the `shell` argument is the catalog `one_of`'s, `$schema` first.
    #[test]
    fn the_shell_argument_publishes_a_string_enum_of_the_supported_shells() {
        let schema = ShellInput.input_schema().expect("a schema");
        assert_eq!(
            serde_json::to_string(&schema).expect("JSON"),
            r#"{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"string","enum":["bash","zsh","fish","pwsh","nu"]}"#
        );
    }
}
