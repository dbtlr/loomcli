//! The run's interaction decision, and what an action needs to ask the operator: the missing-input
//! failure, the question's validation context, and linked validation.

use std::sync::Arc;

use crate::commands::declaration::{CommandDeclaration, OptionInput};
use crate::diagnostics::{DiagnosticParts, rules};
use crate::failures::wording::quoted;
use crate::failures::{DeclarationError, Error, InputError};
use crate::host::{Env, Host};
use crate::inspection::{OptionNode, reported_spelling};
use crate::invocation::{Context, InvokedBy};
use crate::plugins::own::Reader;

use super::declared::Declared;
use super::messages;
use super::typed::input_read;
use super::{InputIdentity, InputKind, InputProblem, Issue, ValidationContext, ValidationPhase};

/// The input a question's answer is validated as: an option or an argument of the routed Command.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum ValueLink {
    /// An option, by the name the action reads it by.
    Option {
        /// The option.
        name: String,
        /// The question's message.
        message: String,
    },
    /// An argument, by declared name.
    Argument {
        /// The argument.
        name: String,
        /// The question's message.
        message: String,
    },
}

impl ValueLink {
    /// A link to the local option `name`, asked with `message`.
    pub fn option(name: impl Into<String>, message: impl Into<String>) -> Self {
        ValueLink::Option {
            name: name.into(),
            message: message.into(),
        }
    }

    /// A link to the argument `name`, asked with `message`.
    pub fn argument(name: impl Into<String>, message: impl Into<String>) -> Self {
        ValueLink::Argument {
            name: name.into(),
            message: message.into(),
        }
    }

    fn identity(&self) -> InputIdentity {
        let (kind, name) = match self {
            ValueLink::Option { name, .. } => (InputKind::Option, name),
            ValueLink::Argument { name, .. } => (InputKind::Argument, name),
        };
        InputIdentity {
            global: false,
            kind,
            name: name.clone(),
        }
    }
}

/// Whether the run is under CI: `CI` set, nonempty, and not `false`, as ci-info reads it.
pub(crate) fn under_ci(env: &Env) -> bool {
    env.get("CI")
        .is_some_and(|value| !value.is_empty() && value != "false")
}

/// The run's interaction decision: stdin and stderr are terminals, the run is not under CI, and
/// the marked option, when the Application declares one, does not read `false`.
pub(crate) fn interaction_decision(host: &Host, marked: Option<bool>) -> bool {
    host.terminal.stdin().is_tty
        && host.terminal.stderr().is_tty
        && !under_ci(&host.env)
        && marked != Some(false)
}

/// How a missing-input fault names the routed Command.
fn command_phrase(name: Option<&str>) -> String {
    name.map_or_else(
        || "the root Command".to_owned(),
        |name| format!("Command {}", quoted(name)),
    )
}

/// The `missing-input-name` fault for a link that names no input of the routed Command.
fn missing_input_name(kind: &str, name: &str, command: Option<&str>) -> Error {
    DeclarationError::new(
        rules::MISSING_INPUT_NAME,
        DiagnosticParts::new(format!(
            "missing_input_error() received {kind} {}, which {} does not declare.",
            quoted(name),
            command_phrase(command)
        ))
        .correction(format!(
            "Supply the name of {} of the routed Command.",
            if kind == "option" {
                "a local option"
            } else {
                "an argument"
            }
        )),
    )
    .into()
}

/// The error to return for a required input the run could not ask for: core's `InputError` with one
/// `missing` problem, in core's words, so the run exits 2. An option is named by its reported
/// spelling from argv and by its public name from an invocation by name. A link names an option as
/// the action reads it, so the action of a plugin's Command names its own by declared name. One that names no
/// local option, or no argument, of the routed Command is instead the `DeclarationError` of
/// `@loomcli/core/missing-input-name`.
pub fn missing_input_error<I, R>(context: &Context<I, R>, link: &ValueLink) -> Error {
    let command = &context.command;
    let named = context.values.invoked_by == InvokedBy::Name;
    let conditional = !context.interactive;
    match link {
        ValueLink::Option { name, .. } => {
            let Some((declaration, option)) = linked_option(context, name) else {
                return missing_input_name("option", name, command.name.as_deref());
            };
            let spelling = if named {
                option.name().to_owned()
            } else {
                reported_spelling(option)
            };
            let forms: Vec<&str> = match option {
                OptionNode::Boolean(boolean) => {
                    let mut forms: Vec<&str> =
                        [boolean.long.as_deref(), boolean.negative.as_deref()]
                            .into_iter()
                            .flatten()
                            .collect();
                    if forms.is_empty()
                        && let Some(short) = boolean.short.as_deref()
                    {
                        forms.push(short);
                    }
                    forms
                }
                _ => Vec::new(),
            };
            let collected = matches!(option, OptionNode::String(string) if string.multiple);
            let fix = if !option.cli() {
                let source = context.graph.link.application.source.as_ref();
                super::OptionFix::host(declaration, source.map(|source| source.binding))
            } else if !named && !forms.is_empty() {
                super::OptionFix::Spellings(forms.into_iter().map(str::to_owned).collect())
            } else {
                super::OptionFix::Value {
                    collected,
                    arity: option.arity(),
                }
            };
            InputError::new(
                messages::required_option(
                    &super::InputSubject::new(InputKind::Option, &spelling, None),
                    conditional,
                    &fix,
                ),
                vec![InputProblem::Missing {
                    input: InputIdentity::new(false, InputKind::Option, option.name()),
                    spelling,
                }],
            )
            .into()
        }
        ValueLink::Argument { name, .. } => {
            let Some(argument) = command
                .arguments
                .iter()
                .find(|argument| argument.name == *name)
            else {
                return missing_input_name("argument", name, command.name.as_deref());
            };
            InputError::new(
                messages::required_argument(name, argument.variadic, conditional),
                vec![InputProblem::Missing {
                    input: link.identity(),
                    spelling: name.clone(),
                }],
            )
            .into()
        }
    }
}

/// The routed Command's local option the action reads as `name`.
fn linked_option<'a, I, R>(
    context: &'a Context<I, R>,
    name: &str,
) -> Option<(&'a OptionInput, &'a OptionNode)> {
    let application = &context.graph.link.application;
    let option = context
        .reader
        .local(application, &context.command.path, name)?;
    context
        .command
        .options
        .iter()
        .find(|node| node.name() == option.name)
        .map(|node| (option, node.as_ref()))
}

/// The routed Command's declaration in the graph the context's run built.
fn routed_declaration<I, R>(context: &Context<I, R>) -> Option<&CommandDeclaration> {
    context
        .graph
        .link
        .application
        .root
        .at(&context.command.path)
}

/// Validates `value` as the linked input's validator judges one token, in the question phase, and
/// returns its typed output for one value: a multiple option's or a variadic argument's validator
/// judges one value per call, and an input with no validator answers the value itself as a
/// `String`. The outer `Err` is the `input-read` declaration fault: a `T` that is not the linked
/// input's output type for one value.
pub fn validate_linked_value<T: Clone + Send + Sync + 'static, I, R>(
    context: &Context<I, R>,
    link: &ValueLink,
    value: &str,
) -> Result<Result<T, Vec<Issue>>, Error> {
    let identity = link.identity();
    let command = routed_declaration(context);
    let declared = match identity.kind {
        InputKind::Option => context
            .reader
            .local(
                &context.graph.link.application,
                &context.command.path,
                &identity.name,
            )
            .map(Declared::Option),
        _ => command.and_then(|command| {
            command
                .arguments()
                .find(|argument| argument.name == identity.name)
                .map(Declared::Argument)
        }),
    };
    let output = match declared.and_then(|input| Some((input, input.validator()?))) {
        Some((declared, validator)) => {
            let message = match link {
                ValueLink::Option { message, .. } | ValueLink::Argument { message, .. } => message,
            };
            let own = linked_context(
                question_validation_context(context, Some(link), message),
                context,
                declared,
            );
            match validator.validate(value, &own) {
                Ok(output) => output,
                Err(issues) => return Ok(Err(super::declared::reported(issues))),
            }
        }
        None => super::declared::text(value),
    };
    output.downcast_ref::<T>().cloned().map(Ok).ok_or_else(|| {
        input_read(format!(
            "The question linked to {} {} reads another type than its validator produces.",
            match identity.kind {
                InputKind::Argument => "argument",
                _ => "option",
            },
            quoted(&identity.name)
        ))
    })
}

/// `question`, under the names the code that contributed the linked `input` uses.
fn linked_context<I, R>(
    question: ValidationContext,
    context: &Context<I, R>,
    input: Declared<'_>,
) -> ValidationContext {
    let locals = routed_declaration(context)
        .into_iter()
        .flat_map(CommandDeclaration::options);
    let options = locals.chain(&context.graph.link.application.globals);
    ValidationContext {
        input: input.own_identity(false),
        supplied: Some(
            Reader::validator_of(input.contributor())
                .supplied(context.values.supplied.clone(), options),
        ),
        ..question
    }
}

/// The validation context a question's own validator receives, in the question phase: the run's
/// host, the routed path, the passthrough words, and a copy of what the invocation supplied. A
/// linked question identifies its option or argument, and an unlinked one is the question named by
/// its message. The names are the ones the action reads, and `public_name` is the operator's.
pub fn question_validation_context<I, R>(
    context: &Context<I, R>,
    link: Option<&ValueLink>,
    message: &str,
) -> ValidationContext {
    ValidationContext {
        phase: ValidationPhase::Question,
        host: Arc::clone(&context.host),
        input: link.map_or_else(
            || InputIdentity {
                global: false,
                kind: InputKind::Question,
                name: message.to_owned(),
            },
            ValueLink::identity,
        ),
        public_name: match link {
            Some(ValueLink::Option { name, .. }) => linked_option(context, name)
                .map_or_else(|| name.clone(), |(_, option)| option.name().to_owned()),
            Some(ValueLink::Argument { name, .. }) => name.clone(),
            None => message.to_owned(),
        },
        command: Some(context.command.path.clone()),
        passthrough: Some(context.passthrough.clone()),
        supplied: Some(context.supplied.clone()),
    }
}

impl CommandDeclaration {
    /// The Command at `path` below this one, by canonical names.
    pub(crate) fn at(&self, path: &[String]) -> Option<&CommandDeclaration> {
        path.iter().try_fold(self, |command, name| {
            command
                .children
                .iter()
                .find(|child| child.name.as_deref() == Some(name.as_str()))
        })
    }
}
