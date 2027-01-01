//! What lifecycle hooks receive at graph build, environment preparation, parsing and failure.

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::sync::Arc;

use crate::__private::AttachedState;
use crate::commands::OptionSet;
use crate::commands::declaration::{
    ArgumentInput, InputDeclaration, OptionInput, ResultCall, ResultCallKind, ViewEntry,
    input_extensions, local_site, option_extensions,
};
use crate::diagnostics::{DiagnosticParts, Finding, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::{command_sentence, command_subject, quoted};
use crate::host::Env;
use crate::inputs::option_edits::apply_edit;
use crate::inputs::table::{
    self, InputSite, OptionOrigin, ScopeOption, check_option_config, check_option_name,
};
use crate::inputs::{ArgumentDecl, InputProblem, OptionDecl, SuppliedValue};
use crate::inspection::build::result_node;
use crate::inspection::{CommandGraph, CommandNode, OptionGroupKind, OptionNode, ResultNode};
use crate::invocation::InvokedBy;
use crate::output::{Log, Out, ResultView};
use crate::style::ContextualStyle;
use crate::support::is_declared_name;

use super::extension::{ExtensionSite, ExtensionSubject, validate_layer, values_literal};
use super::own::{Contributor, Reader};
use super::{CommandTarget, ExtensionValue};

/// One otherwise unknown long spelling during the routed Command's local parse.
#[derive(Clone, Copy, Debug)]
#[non_exhaustive]
pub struct UnknownOption<'a> {
    /// The routed Command's canonical path, empty at the root.
    pub path: &'a [String],
    /// The exact spelling including `--`, without an attached value.
    pub spelling: &'a str,
    /// Whether the spelling was followed by `=`, even when the value is empty.
    pub attached: bool,
    /// The native text after the first `=`, or the next word if a string option could take it.
    pub value: Option<&'a OsStr>,
}

/// A plugin's claim on an otherwise unknown spelling. Core checks the value before remapping.
#[must_use]
pub struct OptionClaim {
    pub(crate) takes_value: bool,
    pub(crate) replacements: Vec<OsString>,
}

impl OptionClaim {
    /// Handle a flag. An attached value is an error and a following word stays untouched.
    pub fn flag() -> Self {
        Self {
            takes_value: false,
            replacements: Vec::new(),
        }
    }

    /// Handle a string option. Core requires one attached or separate value.
    pub fn string() -> Self {
        Self {
            takes_value: true,
            replacements: Vec::new(),
        }
    }

    /// Supply complete option words in place of this occurrence, with values attached.
    /// Each replacement is read against the Command's table without calling the hook again.
    pub fn remap(mut self, words: impl IntoIterator<Item = impl Into<OsString>>) -> Self {
        self.replacements.extend(words.into_iter().map(Into::into));
        self
    }
}

/// A Command as an `on_command_attach` hook receives it: its facts to read, and the dynamic builder
/// calls `argument`, `option`, `attach_options`, the option-group calls, `views`, and `extend`.
///
/// A hook receives `&mut AttachedCommand` and returns `Ok(())` to hand it back. Each call meets every
/// declaration rule at the call: a call that faults returns the `DeclarationError` and changes
/// nothing, so a hook either propagates it with `?`, which core reports as itself, a build fault,
/// or handles it and continues without the rejected declaration, as a reference hook that catches
/// the throw does. Core judges what a hook declared against every other declaration at graph build,
/// with the hook's plugin and the Command named. The authoring order the types enforce on an
/// author's own calls does not bind a hook.
///
/// An application can rename or remove an option the hook attaches, through
/// [`Plugin::with_options`](crate::Plugin::with_options). The hook keeps its own names: `option`
/// takes the declared name, and a group call finds the hook's own option by it. A hook declares and
/// groups a removed option as it does any other, and core leaves it out.
pub struct AttachedCommand {
    pub(crate) inner: Box<crate::__private::AttachedState>,
}

impl AttachedCommand {
    /// The canonical name, or `None` for the root.
    #[must_use]
    pub fn name(&self) -> Option<&str> {
        self.inner.command.name.as_deref()
    }

    /// The route from the root.
    #[must_use]
    pub fn path(&self) -> &[String] {
        &self.inner.path
    }

    /// The identity of another plugin whose `commands` list contributed this Command, or a Command
    /// above it. `None` for a Command of the application or of the hook's own plugin.
    #[must_use]
    pub fn other_plugin(&self) -> Option<&str> {
        self.inner
            .contributor
            .as_deref()
            .filter(|contributor| *contributor != self.inner.identity)
    }

    /// Whether the Command registered an action.
    #[must_use]
    pub fn has_action(&self) -> bool {
        self.inner.command.action.is_some()
    }

    /// The declared argument names, in order.
    #[must_use]
    pub fn arguments(&self) -> Vec<String> {
        self.inner
            .command
            .arguments()
            .map(|argument| argument.name.clone())
            .collect()
    }

    /// The local options' public names, in order, as `inspect()` publishes them. An application can
    /// rename the hook's own option, so its declared name in this list says nothing about a
    /// collision.
    #[must_use]
    pub fn options(&self) -> Vec<String> {
        self.inner
            .command
            .options()
            .map(|option| option.name.clone())
            .collect()
    }

    /// The declared result, as `inspect()` publishes it, with the names earlier calls added.
    #[must_use]
    pub fn result(&self) -> Option<ResultNode> {
        self.inner.result.clone()
    }

    /// The extension record `inspect()` would publish for the Command at this hook: the author's
    /// layers, then every value an earlier hook or this hook's earlier `extend` calls added. Read a
    /// value typed through [`read_extension`](crate::read_extension).
    #[must_use]
    pub fn extensions(&self) -> &serde_json::Map<String, serde_json::Value> {
        &self.inner.record
    }

    /// The subject an input this hook declares is named by in a fault about its extension values.
    fn input_subject(&self, kind: &str, name: &str) -> ExtensionSubject {
        let command = self.inner.command.name.as_deref();
        ExtensionSubject {
            phrase: format!("on {} {kind} {}", command_subject(command), quoted(name)),
            sentence: format!("{} {kind} {}", command_sentence(command), quoted(name)),
        }
    }

    /// The running plugin, as the contributor of an input it attaches.
    fn contributor(&self) -> Option<Contributor> {
        Some(Contributor {
            identity: Arc::from(self.inner.identity.as_str()),
            attached: true,
        })
    }

    /// Declares an argument.
    pub fn argument(
        &mut self,
        name: &str,
        argument: impl Into<ArgumentDecl>,
    ) -> Result<&mut Self, DeclarationError> {
        let decl = argument.into();
        let state = &self.inner;
        let command = state.command.name.as_deref();
        let site = local_site(command, &state.path, "argument", name, decl.literal());
        if !is_declared_name(name) {
            return Err(DeclarationError::new(
                rules::DECLARED_NAME,
                DiagnosticParts::new(format!(
                    "{} declares an argument named {}.",
                    command_sentence(command),
                    quoted(name)
                ))
                .finding(site.unread().named(None))
                .correction(table::DECLARED_NAME_CORRECTION),
            ));
        }
        if let Some((setter, reason)) = decl.config_conflict() {
            return Err(DeclarationError::new(
                rules::OPTION_CONFIG,
                DiagnosticParts::new(format!("Argument {} {reason}.", quoted(name)))
                    .finding(site.finding(&format!("1.{setter}")))
                    .correction("Remove the setter the argument kind or its other facts exclude."),
            ));
        }
        let mut registry = state.registry.clone();
        let extensions = input_extensions(
            decl.extensions(),
            &mut registry,
            &site,
            "1.extend.0",
            self.input_subject("argument", name),
        )?;
        let contributor = self.contributor();
        self.inner.registry = registry;
        self.inner
            .command
            .inputs
            .push(InputDeclaration::Argument(Box::new(ArgumentInput {
                name: name.to_owned(),
                decl,
                extensions,
                contributor,
            })));
        Ok(self)
    }

    /// Declares a local option. It is the hook's plugin's own option for `own_options`, but it
    /// activates nothing. `name` is the declared name, which an application's edit leaves as it is.
    pub fn option(
        &mut self,
        name: &str,
        option: impl Into<OptionDecl>,
    ) -> Result<&mut Self, DeclarationError> {
        self.attach_option(name, name, option.into(), OptionOrigin::Direct)?;
        Ok(self)
    }

    /// Declares each option of a set in its order, and then each of its groups, as
    /// [`Command::options`](crate::Command::options) does. The options are the plugin's own, as
    /// options from [`option`](Self::option) are. A call that faults adds none of the set.
    ///
    /// ```
    /// use loomcli_core::{Application, Command, Context, Opt, OptionSet, Plugin};
    ///
    /// fn stamp() -> Plugin {
    ///     let stamp_options = OptionSet::new().option("stamp", Opt::string());
    ///     Plugin::new("@acme/stamp").on_command_attach(move |command| {
    ///         if command.has_action() && command.other_plugin().is_none() {
    ///             command.attach_options(&stamp_options)?;
    ///         }
    ///         Ok(())
    ///     })
    /// }
    ///
    /// let app = Application::new("notes")
    ///     .plugins([stamp()])
    ///     .command(Command::new("list").action(|_: Context| async { Ok(()) }));
    /// let graph = app.inspect().unwrap();
    /// assert_eq!(graph.command(&["list"]).unwrap().options[0].name(), "stamp");
    /// ```
    pub fn attach_options(&mut self, set: &OptionSet) -> Result<&mut Self, DeclarationError> {
        let mut attached = Self {
            inner: self.inner.clone(),
        };
        // Two options an edit left with one name are the collision the build reports.
        let mut moved: Vec<(&str, String)> = Vec::new();
        for option in set.options() {
            let name = attached.attach_option(
                &option.declared,
                &option.name,
                option.decl.clone(),
                OptionOrigin::AttachedSet,
            )?;
            moved.push((&option.name, name));
        }
        let AttachedState {
            command, identity, ..
        } = &mut *attached.inner;
        command.adopt_set(
            set.declaration(),
            |member| {
                let (_, name) = moved.iter().find(|(name, _)| *name == member)?;
                Some(name)
            },
            Some(&Arc::from(identity.as_str())),
        );
        *self = attached;
        Ok(self)
    }

    /// Declares the plugin's option `declared`, which comes with `name`, under the name the
    /// application's edit gives it, and answers that public name. An option the edit removes is kept
    /// for the plugin's own code alone, under the key this answers.
    fn attach_option(
        &mut self,
        declared: &str,
        name: &str,
        mut decl: OptionDecl,
        origin: OptionOrigin,
    ) -> Result<String, DeclarationError> {
        let state = &self.inner;
        let site_of = |name: &str, decl: &OptionDecl| InputSite {
            origin,
            ..local_site(
                state.command.name.as_deref(),
                &state.path,
                "option",
                name,
                decl.literal(),
            )
        };
        check_option_name(name, &site_of(name, &decl))?;
        let given = name;
        let declared_decl = decl.clone();
        let edited = apply_edit(
            &state.edits,
            Some(&state.identity),
            declared,
            given,
            &mut decl,
        )?;
        let public = edited.name;
        let name = public.as_str();
        // The edit of a removed option leaves nothing to judge but the plugin's own declaration.
        let judged = if edited.removed {
            &declared_decl
        } else {
            &decl
        };
        let site = site_of(name, judged);
        check_option_config(&ScopeOption::new(name, judged, site.clone()), false)?;
        let mut registry = state.registry.clone();
        let extensions = option_extensions(
            &decl,
            &mut registry,
            &site,
            self.input_subject("option", name),
        )?;
        let contributor = self.contributor();
        self.inner.registry = registry;
        let mut option = OptionInput {
            origin,
            declared: declared.to_owned(),
            given: given.to_owned(),
            name: public,
            decl,
            extensions,
            contributor,
            parted: false,
            respelled: edited.respelled,
            taken: edited.taken,
            removed: None,
        };
        let AttachedState {
            command,
            identity,
            edits,
            ..
        } = &mut *self.inner;
        if edited.removed {
            option.remove(edits);
            let key = option.name.clone();
            command.removed.push(option);
            return Ok(key);
        }
        let public = option.name.clone();
        command
            .inputs
            .push(InputDeclaration::Option(Box::new(option)));
        command.part_last_own_name(identity);
        Ok(public)
    }

    /// Declares that at most one of these local options is supplied. The group meets the
    /// `option-group` rule at the call, as an author's `exclusive` does: it names two or more
    /// options, each once, each a local option the Command declares at this call, the author's
    /// and every hook's so far. A name means the plugin's own option declared under it, by the hook
    /// or by the plugin's Command, and else the
    /// local option with that public name. A call that faults returns its `DeclarationError` and adds no group.
    pub fn exclusive(&mut self, names: &[&str]) -> Result<&mut Self, DeclarationError> {
        self.group(OptionGroupKind::Exclusive, names)
    }

    /// Declares that at least one of these local options is supplied, under the rules
    /// [`exclusive`](Self::exclusive) states.
    pub fn one_required(&mut self, names: &[&str]) -> Result<&mut Self, DeclarationError> {
        self.group(OptionGroupKind::OneRequired, names)
    }

    /// Declares that these local options are supplied together or not at all, under the rules
    /// [`exclusive`](Self::exclusive) states.
    pub fn required_together(&mut self, names: &[&str]) -> Result<&mut Self, DeclarationError> {
        self.group(OptionGroupKind::RequiredTogether, names)
    }

    /// Requires each named local option when `option` is supplied, under the rules
    /// [`exclusive`](Self::exclusive) states.
    pub fn requires(
        &mut self,
        option: &str,
        needed: &[&str],
    ) -> Result<&mut Self, DeclarationError> {
        let names = crate::inputs::groups::requirement_members(option, needed);
        self.group(OptionGroupKind::Requires, &names)
    }

    /// One option group, judged against the Command as the hook holds it.
    fn group(
        &mut self,
        kind: OptionGroupKind,
        names: &[&str],
    ) -> Result<&mut Self, DeclarationError> {
        let AttachedState {
            command, identity, ..
        } = &mut *self.inner;
        command.declare_group_in(
            kind,
            names,
            |command, name| {
                command
                    .readable_options()
                    .find(|option| option.own_name() == name && option.owned_by(identity))
                    .map(|option| option.name.clone())
                    .or_else(|| command.public_member(name))
            },
            false,
        )?;
        Ok(self)
    }

    /// Adds or replaces result views by name; the record names the default, as an author's
    /// `views()` record does.
    pub fn views(&mut self, replacements: AttachedViews) -> Result<&mut Self, DeclarationError> {
        let entries = replacements
            .views
            .into_iter()
            .map(|(key, view)| ViewEntry {
                key,
                media_type: view.media_type(),
                view: Arc::new(view),
            })
            .collect();
        self.inner.command.results.push(ResultCall {
            kind: ResultCallKind::Views,
            entries,
            default: replacements.default,
            piped: replacements.piped,
        });
        self.inner.result = result_node(&self.inner.command);
        Ok(self)
    }

    /// Attaches extension values. A value its descriptor's rules reject returns its
    /// `invalid-extension-value` fault, and no value of the call is added.
    pub fn extend(
        &mut self,
        values: impl crate::IntoList<ExtensionValue<CommandTarget>>,
    ) -> Result<&mut Self, DeclarationError> {
        let values = values.into_list();
        let state = &self.inner;
        let command = state.command.name.as_deref();
        let site = ExtensionSite {
            call: Finding::new("extend", vec![values_literal(values.len())])
                .path(state.path.clone()),
            at: "0".to_owned(),
        };
        let subject = ExtensionSubject {
            phrase: format!("on {}", command_subject(command)),
            sentence: command_sentence(command),
        };
        let mut registry = state.registry.clone();
        let layer = validate_layer(&values, &mut registry, &site, &subject)?;
        self.inner.registry = registry;
        self.inner.command.extensions.extend(layer);
        let (record, owners) = self.inner.command.extensions.publish();
        self.inner.record = record;
        self.inner.owners = owners;
        Ok(self)
    }
}

/// The result views a hook adds to any Command's result, with their data type erased, and the
/// default and piped view: the hook's form of [`ResultViews`](crate::ResultViews).
#[derive(Clone, Default)]
#[must_use]
pub struct AttachedViews {
    pub(crate) views: Vec<(String, ResultView)>,
    pub(crate) default: Option<String>,
    pub(crate) piped: Option<String>,
}

impl AttachedViews {
    /// No views yet.
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a view under `name`: a whole view over the result's JSON data, or a row view over each
    /// row's. A name listed again replaces its view in place.
    pub fn view(self, name: &str, view: impl Into<ResultView>) -> Self {
        let mut views = self;
        let view = view.into();
        match views.views.iter_mut().find(|(known, _)| known == name) {
            Some(entry) => entry.1 = view,
            None => views.views.push((name.to_owned(), view)),
        }
        views
    }

    /// Names the default view.
    pub fn default_view(self, name: &str) -> Self {
        Self {
            default: Some(name.to_owned()),
            ..self
        }
    }

    /// Names the piped view, which core renders when nothing selects another view and stdout is
    /// not a terminal, as [`ResultViews::piped_view`](crate::ResultViews::piped_view) does.
    pub fn piped_view(self, name: &str) -> Self {
        Self {
            piped: Some(name.to_owned()),
            ..self
        }
    }
}

/// The hint lines an `on_failure` hook adds.
#[derive(Clone, Debug, Default)]
pub struct Hints(pub(crate) Vec<crate::MessageText>);

impl PartialEq for Hints {
    fn eq(&self, other: &Self) -> bool {
        self.0
            .iter()
            .map(crate::MessageText::english)
            .eq(other.0.iter().map(crate::MessageText::english))
    }
}

impl Eq for Hints {}

/// What an `on_failure` hook returns: text or phrases, nothing, or a `Result` whose `Err` is the
/// hook's failure. A failing hook ends the hooks for that failure. Core writes the failure's default
/// text through the plain fallback path and reports the hook's failure as a defect.
pub trait IntoHints {
    /// The hint lines, or the hook's failure.
    fn into_hints(self) -> Result<Hints, crate::Error>;
}

impl IntoHints for Hints {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        Ok(self)
    }
}

impl IntoHints for () {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        Ok(Hints(Vec::new()))
    }
}

impl IntoHints for Option<String> {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        self.into_iter().collect::<Vec<_>>().into_hints()
    }
}

impl<T: Into<crate::MessageText>> IntoHints for T {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        Ok(Hints(self.into().into_lines()))
    }
}

impl<T: Into<crate::MessageText>> IntoHints for Vec<T> {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        Ok(Hints(
            self.into_iter()
                .flat_map(|line| line.into().into_lines())
                .collect(),
        ))
    }
}

impl<H: IntoHints, E: Into<crate::Error>> IntoHints for Result<H, E> {
    fn into_hints(self) -> Result<Hints, crate::Error> {
        self.map_err(Into::into)?.into_hints()
    }
}

/// Shared reader used by failure hook contexts and their test builders.
pub type ReceivedReader = Arc<dyn Fn(&InputProblem) -> Option<SuppliedValue> + Send + Sync>;

/// What an `on_failure` hook reads beside the failure.
#[derive(Clone)]
#[non_exhaustive]
pub struct FailureHookContext {
    /// The application name.
    pub application: String,
    /// The run ID carried by this failure's log event.
    pub run: String,
    /// The routed path, or the partial path routing walked.
    pub path: Vec<String>,
    /// How the run received its inputs.
    pub invoked_by: InvokedBy,
    /// The view the result would have rendered through.
    pub view: Option<String>,
    /// That view's media type.
    pub media_type: Option<String>,
    /// The style for stderr.
    pub style: ContextualStyle,
    /// The built graph.
    pub graph: Arc<CommandGraph>,
    /// The routed node, or the deepest one routing reached.
    pub command: Arc<CommandNode>,
    /// The log, tagged with the hook's plugin.
    pub log: Log,
    pub(crate) read_received: Option<ReceivedReader>,
    /// Whose names the hook reads options by: its plugin's.
    pub(crate) reader: Reader,
}

impl FailureHookContext {
    /// The raw value of this failure's invalid problem, before validation. For a collected input
    /// this is the whole collection, and issue paths identify rejected elements.
    ///
    /// Returns `None` for other problems, copies, or problems with no recorded value. A received
    /// value can contain a secret, so only the hook context exposes it.
    #[must_use]
    pub fn received(&self, problem: &InputProblem) -> Option<SuppliedValue> {
        self.read_received.as_ref()?(problem)
    }

    /// The graph's node for one of the plugin's own options, by declared name: a global option, or
    /// an option it contributed to [`command`](Self::command). `None` when the plugin has no such
    /// option there or the application removed it. A hint spells the option through it, as the application does.
    #[must_use]
    pub fn own_option(&self, name: &str) -> Option<Arc<OptionNode>> {
        self.own_option_on(name, &self.command)
    }

    /// [`own_option`](Self::own_option) on another Command of [`graph`](Self::graph).
    #[must_use]
    pub fn own_option_on(&self, name: &str, command: &CommandNode) -> Option<Arc<OptionNode>> {
        self.reader.node(&self.graph, command, name)
    }
}

/// Variables an environment hook adds. Empty adds none.
pub type EnvironmentAdditions = BTreeMap<String, String>;

/// What an `on_environment` hook reads: the working directory, a snapshot of the environment with
/// earlier hooks' additions, warnings, and the log.
#[non_exhaustive]
pub struct EnvironmentContext {
    /// The working directory.
    pub cwd: std::path::PathBuf,
    /// The environment, with earlier hooks' additions. A value outside UTF-8 holds replacement
    /// characters here; [`env_os`](Self::env_os) answers its exact bytes.
    pub env: Env,
    pub(crate) native_env: crate::NativeEnv,
    /// The log, tagged with the hook's plugin. Events reach observers when preparation ends or is cancelled.
    pub log: Log,
    pub(crate) out: Out,
}

impl EnvironmentContext {
    /// The exact value of one variable, as [`Host::env_os`](crate::Host::env_os) answers it. An
    /// addition is text, so a hook that builds one from a variable checks `to_str` first: the
    /// replacement characters in `env` can name another file.
    #[must_use]
    pub fn env_os(&self, name: &str) -> Option<&std::ffi::OsStr> {
        crate::host::exact_value(&self.native_env, &self.env, name)
    }

    /// Writes a warning to stderr. Accepts a [`crate::Message`] with its own view or a
    /// [`crate::StreamedMessage`] drawn through the warning lane.
    pub fn warn<'a>(
        &'a self,
        message: impl Into<crate::MessageArguments<'a>>,
    ) -> impl std::future::Future<Output = Result<(), crate::Error>> + Send + 'a {
        self.out.warn(message)
    }
}
