//! The plugin builder.
//!
//! Every call judges the rules its own contribution carries and panics at the author's line with
//! the fault's Developer Diagnostic, as an authoring call does; the rules that pair two plugins, or
//! a plugin and the application, are judged where `Application::plugins` installs the list.

use std::future::Future;
use std::marker::PhantomData;
use std::sync::Arc;

use crate::commands::declaration::{CommandDeclaration, OptionInput, option_extensions, raise};
use crate::commands::{AnyCommand, OptionSet};
use crate::diagnostics::{DiagnosticParts, Finding, Literal, rules};
use crate::failures::wording::{mid_sentence, quoted};
use crate::failures::{DeclarationError, Failure, FailureEncoding, Translation};
use crate::inputs::option_edits::{EditOwner, merge_edits, read_edits};
use crate::inputs::table::{self, InputSite, ScopeOption, check_option_config, check_option_name};
use crate::inputs::{
    DeclarationCall, EditGlobals, EditOptions, GlobalInputs, GlobalOptionDecl, Inputs, NoInputs,
    OptionDecl, OptionEditor, OptionEdits, PluginEdits,
};
use crate::inspection::CommandGraph;
use crate::invocation::{IntoOutcome, Outcome};
use crate::output::{
    LiveRegionsHookContext, LiveRegionsState, LogDestination, LogEvent, LogHook, ViewContribution,
};
use crate::style::ThemeMapping;
use crate::support::{BoxFuture, IntoList};

use super::extension::{ExtensionSubject, admit_descriptor, values_literal};
use super::own::Contributor;
use super::wording::{OptionPhrase, plugin_sentence};
use super::{
    AnyExtension, AttachedCommand, ConfigurationSource, EnvironmentAdditions, EnvironmentContext,
    FailureHookContext, Hints, IntoHints, MiddlewareContext, Next, OptionClaim, UnknownOption,
};

/// The options of a plugin that declares none typed.
pub type NoOptions = NoInputs;

/// What activates a plugin's middleware. There is no default.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum Activation {
    /// Every invocation that reaches the chain.
    Always,
    /// An invocation in which any of these plugin options is present: supplied as a token or filled
    /// by an input source, whatever its value. A declared default activates nothing.
    Options(Vec<String>),
}

impl Activation {
    /// Activation by the plugin's own options, by declared name. A name the plugin has not declared
    /// by the `middleware` call is a fault at that call, under `plugin-option-name`.
    pub fn options(names: impl IntoIterator<Item = impl Into<String>>) -> Self {
        Activation::Options(names.into_iter().map(Into::into).collect())
    }
}

/// A plugin's middleware as installation stores it: what activates it, and its handler with the
/// plugin's options type erased, which reads the options back as that type for each call.
#[derive(Clone)]
pub(crate) struct StoredMiddleware {
    pub(crate) activation: Activation,
    pub(crate) handler: MiddlewareHandler,
}

/// A middleware with its plugin's options type erased: it builds the typed context from the call.
pub(crate) type MiddlewareHandler =
    Arc<dyn Fn(super::middleware::ChainCall, Next) -> BoxFuture<'static, Outcome> + Send + Sync>;

/// An `on_command_attach` hook.
pub(crate) type AttachHook =
    Arc<dyn Fn(&mut AttachedCommand) -> Result<(), crate::Error> + Send + Sync>;

/// An `on_unknown_option` hook, in installation order.
pub(crate) type UnknownOptionHook =
    Arc<dyn Fn(UnknownOption<'_>) -> Result<Option<OptionClaim>, crate::Error> + Send + Sync>;

/// An `on_graph_built` hook.
pub(crate) type GraphHook = Arc<dyn Fn(&CommandGraph) -> Result<(), crate::Error> + Send + Sync>;

/// An `on_failure` hook: its hint lines, or its failure.
pub(crate) type FailureHook =
    Arc<dyn Fn(&dyn Failure, &FailureHookContext) -> Result<Hints, crate::Error> + Send + Sync>;

/// An `on_environment` hook.
pub(crate) type EnvironmentHook = Arc<
    dyn Fn(EnvironmentContext) -> BoxFuture<'static, Result<EnvironmentAdditions, crate::Error>>
        + Send
        + Sync,
>;

/// A plugin: the contributions one crate makes to an Application, built from its identity.
///
/// `O` and `L` name the option types it declares, one or two of them, as [`PluginShape`] reads
/// them: its global options, which its middleware and source read typed, and its local option set,
/// which it attaches to Commands. [`Plugin::typed`] declares both from the type alone. Building the
/// value runs none of its code: hooks run at graph build or when the run reaches them, and the
/// middleware runs inside an invocation whose activation matched.
///
/// ```
/// use loomcli_core::{Activation, Application, Context, MiddlewareContext, NoOptions, Opt, Plugin};
///
/// fn timing() -> Plugin {
///     Plugin::new("@acme/timing")
///         .option("time", Opt::boolean())
///         .middleware(
///             Activation::options(["time"]),
///             |ctx: MiddlewareContext<NoOptions>, next| async move {
///                 next.run().await?;
///                 ctx.out.info("Timed.").await
///             },
///         )
/// }
///
/// let app = Application::new("app")
///     .plugins([timing()])
///     .action(|_: Context| async { Ok(()) });
/// assert_eq!(app.inspect().unwrap().globals[0].name(), "time");
/// ```
#[must_use]
pub struct Plugin<O = NoOptions, L = NoLocals> {
    pub(crate) inner: crate::__private::PluginState,
    pub(crate) _options: PhantomData<fn() -> (O, L)>,
}

/// The local option set of a plugin whose type names none.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoLocals;

/// What a plugin's type can name as its local option set: a struct marked
/// `#[inputs(option_set)]`, or [`NoLocals`].
pub trait LocalOptions: 'static {
    /// The set, or `None` for a plugin that names none.
    fn local_options() -> Option<OptionSet>;
}

impl LocalOptions for NoLocals {
    fn local_options() -> Option<OptionSet> {
        None
    }
}

impl<S: EditOptions> LocalOptions for S {
    fn local_options() -> Option<OptionSet> {
        Some(S::option_set())
    }
}

/// Reads the two type parameters of [`Plugin`] as its global options and its local option set.
///
/// | Type | `Globals` | `Local` |
/// | --- | --- | --- |
/// | `Plugin<O>`, `O` global options | `O` | [`NoLocals`] |
/// | `Plugin<S>`, `S` a typed option set | [`NoOptions`] | `S` |
/// | `Plugin<O, S>` | `O` | `S` |
///
/// Core implements it for every [`GlobalInputs`] type, and `#[derive(Inputs)]` for each struct
/// marked `#[inputs(option_set)]`.
#[diagnostic::on_unimplemented(
    message = "`Plugin<{Self}, {L}>` does not name global options, a typed option set, or both in that order",
    label = "`{Self}` is neither global options nor, on its own, a typed option set",
    note = "a function generic over the options of a plugin whose middleware or source it registers takes `O: GlobalInputs`"
)]
pub trait PluginShape<L>: Inputs {
    /// The global options, which the plugin's middleware and source read typed.
    type Globals: GlobalInputs;
    /// The local option set, which the plugin attaches to Commands.
    type Local: LocalOptions;
}

impl<G: GlobalInputs, L: LocalOptions> PluginShape<L> for G {
    type Globals = G;
    type Local = L;
}

/// What a [`Plugin::with_options`] closure edits, by the plugin's type.
///
/// | Plugin | `Editor` |
/// | --- | --- |
/// | `Plugin<O>`, `O` global options | one field per global option |
/// | `Plugin<S>`, `S` a typed option set | one field per option of the set |
/// | `Plugin<O, S>` | [`PluginEdits`], with both under `globals` and `locals` |
/// | `Plugin<NoOptions>` | [`OptionEdits`], with no fields |
///
/// Every editor has `named(declared_name)` too. Core implements it for every [`EditGlobals`] type,
/// and `#[derive(Inputs)]` for each struct marked `#[inputs(option_set)]`.
#[diagnostic::on_unimplemented(
    message = "`Plugin<{Self}, {L}>` has no editor for its options",
    note = "import loomcli_core::WithOptions to edit the plugin's options by declared name"
)]
pub trait EditablePlugin<L>: PluginShape<L> {
    /// The closure's argument.
    type Editor: OptionEditor;
}

impl<G: EditGlobals> EditablePlugin<NoLocals> for G {
    type Editor = G::Editor;
}

impl<G: EditGlobals, S: EditOptions> EditablePlugin<S> for G {
    type Editor = PluginEdits<G::Editor, S::Editor>;
}

/// The receiver every finding about a plugin's own calls prints: `Plugin::new("@acme/log")`.
pub(crate) fn plugin_receiver(identity: &str) -> String {
    format!("Plugin::new({})", Literal::from(identity))
}

/// Where one of a plugin's own global options was declared: its `option()` call on the plugin.
pub(crate) fn plugin_option_site(identity: &str, option: &OptionInput) -> InputSite {
    let lead = format!("{} option", plugin_sentence(identity));
    InputSite {
        subject: OptionPhrase::named(&lead, &option.declared, option.shown()).inside(),
        ..declared_site(identity, option.shown(), &option.decl)
    }
}

/// The site of the `option()` call that declares `name` on the plugin.
fn declared_site(identity: &str, name: &str, decl: &OptionDecl) -> InputSite {
    InputSite {
        call: "option",
        receiver: Some(plugin_receiver(identity)),
        path: Vec::new(),
        name: name.to_owned(),
        origin: Default::default(),
        config: decl.literal(),
        subject: format!("{} option {}", plugin_sentence(identity), quoted(name)),
    }
}

/// The plugin's options as one scope: two options of one plugin meet in the global table every
/// Command's table holds, so they share its rules: one key, one owner per spelling, and each
/// variable bound once.
fn check_own_options(identity: &str, options: &[OptionInput]) -> Result<(), DeclarationError> {
    let scope: Vec<ScopeOption<'_>> = options
        .iter()
        .map(|option| option.scoped(plugin_option_site(identity, option)))
        .collect();
    table::compile(&scope, &format!("plugin {}", quoted(identity)))?;
    let bound = table::bound_variables(&scope, |option| {
        option.phrase(&format!("plugin {}", quoted(identity)))
    });
    table::claim_variables(&[], bound)
}

/// The fix for two options of one plugin that share a declared name.
pub(crate) const OWN_NAME_CORRECTION: &str =
    "Declare one of the two options under another name in the plugin.";

/// A plugin reads its own options by declared name, so its local set and its global options share
/// none.
fn check_local_names(
    identity: &str,
    options: &[OptionInput],
    local: Option<&OptionSet>,
) -> Result<(), DeclarationError> {
    let shared = local
        .into_iter()
        .flat_map(OptionSet::options)
        .find_map(|local| {
            let global = options
                .iter()
                .find(|global| global.name == local.declared)?;
            Some((global, local))
        });
    let Some((global, local)) = shared else {
        return Ok(());
    };
    Err(DeclarationError::new(
        rules::OPTION_DECLARED_TWICE,
        DiagnosticParts::new(format!(
            "{} declares option {} both as a global option and in its local options.",
            plugin_sentence(identity),
            quoted(&local.declared)
        ))
        .finding(plugin_option_site(identity, global).named(Some("the global option")))
        .finding(local.site(None, &[]).named(Some("the local option")))
        .correction(OWN_NAME_CORRECTION),
    ))
}

/// The finding that marks entry `index` of a list one of the plugin's calls holds.
fn entry_finding(identity: &str, call: &str, count: usize, index: usize) -> Finding {
    Finding::new(
        format!("{}.{call}", plugin_receiver(identity)),
        vec![values_literal(count)],
    )
    .mark(format!("0.{index}"))
}

impl crate::__private::PluginState {
    fn new(identity: String) -> Self {
        Self {
            identity,
            options: Vec::new(),
            removed: Vec::new(),
            local: None,
            edits: Arc::default(),
            descriptors: Default::default(),
            middleware: None,
            on_command_attach: None,
            on_graph_built: None,
            on_unknown_option: None,
            on_failure: None,
            on_log: None,
            on_live_regions: None,
            on_environment: None,
            views: Vec::new(),
            translators: Vec::new(),
            failure_encoders: Vec::new(),
            phrasebooks: Default::default(),
            source: None,
            theme: None,
            commands: Vec::new(),
        }
    }

    /// One global option of the plugin: its name, its builder's own facts, its extension values,
    /// and the plugin's options as one scope with it.
    fn declare_option(&mut self, name: &str, decl: OptionDecl) -> Result<(), DeclarationError> {
        let site = declared_site(&self.identity, name, &decl);
        check_option_name(name, &site)?;
        check_option_config(&ScopeOption::new(name, &decl, site.clone()), true)?;
        let mut registry = self.descriptors.clone();
        let extensions = option_extensions(
            &decl,
            &mut registry,
            &site,
            ExtensionSubject {
                phrase: format!("on {}", mid_sentence(&site.subject)),
                sentence: site.subject.clone(),
            },
        )?;
        let mut options = self.options.clone();
        options.push(OptionInput {
            origin: Default::default(),
            declared: name.to_owned(),
            given: name.to_owned(),
            name: name.to_owned(),
            decl,
            extensions,
            contributor: Some(self.contributor()),
            parted: false,
            respelled: None,
            taken: Vec::new(),
            removed: None,
        });
        check_own_options(&self.identity, &options)?;
        check_local_names(&self.identity, &options, self.local.as_ref())?;
        self.descriptors = registry;
        self.options = options;
        Ok(())
    }

    /// This plugin as the contributor of what it declares itself.
    fn contributor(&self) -> Contributor {
        Contributor {
            identity: Arc::from(self.identity.as_str()),
            attached: false,
        }
    }

    /// Applies the application's edits to the options the plugin declares itself, as its
    /// installation does: its global options, and those of its own Commands at every depth. The
    /// options it attaches take theirs at graph build.
    pub(crate) fn apply_edits(&mut self) -> Result<(), DeclarationError> {
        let contributor = self.contributor();
        for option in &mut self.options {
            option.edit(&self.edits, &self.identity, true)?;
        }
        for command in &mut self.commands {
            let path: Vec<String> = command.name.iter().cloned().collect();
            command.contribute(&contributor, &self.edits, &path, &self.options)?;
        }
        let (removed, live) = std::mem::take(&mut self.options)
            .into_iter()
            .partition(|option| option.removed.is_some());
        self.options = live;
        self.removed = removed;
        // A hook can still attach a live option under a key that a set gave up, so only build can
        // judge that edit.
        if self.on_command_attach.is_none() {
            for command in &self.commands {
                self.check_set_removals(command)?;
            }
        }
        Ok(())
    }

    /// The global options the plugin's own code reads: the live ones, and the removed ones.
    pub(crate) fn readable_options(&self) -> impl Iterator<Item = &OptionInput> {
        self.options.iter().chain(&self.removed)
    }

    /// Rejects an edit, other than a removal, that names no option the plugin contributes, under
    /// `root` or anywhere else, but one an edit already took from a set the plugin applies there.
    pub(crate) fn check_set_removals(
        &self,
        root: &CommandDeclaration,
    ) -> Result<(), DeclarationError> {
        let stale = self.edits.iter().find(|edit| {
            !edit.removes()
                && self.lost_from_set(&edit.declared, root)
                && !self.contributes(&edit.declared, root)
                && !self
                    .commands
                    .iter()
                    .any(|command| self.contributes(&edit.declared, command))
        });
        stale.map_or(Ok(()), |edit| {
            Err(edit.already_removed(&EditOwner::plugin(&self.identity)))
        })
    }

    /// Whether an edit took the option `declared` from the plugin's local set, or from a set the
    /// plugin applies to a Command from `root` down.
    pub(crate) fn lost_from_set(&self, declared: &str, root: &CommandDeclaration) -> bool {
        self.local.as_ref().is_some_and(|set| set.removed(declared))
            || root.any_set_removal(&self.identity, declared)
    }

    /// Whether the plugin contributes an option under `declared`, live or removed by the
    /// application: as a global option, in its local option set, or on a Command from `root` down.
    pub(crate) fn contributes(&self, declared: &str, root: &CommandDeclaration) -> bool {
        self.declares_global(declared)
            || self.declares_local(declared)
            || root.any_option(&|option| {
                option.declared == declared && option.owned_by(&self.identity)
            })
    }

    /// Whether the plugin declares a global option under `declared`.
    pub(crate) fn declares_global(&self, declared: &str) -> bool {
        self.readable_options()
            .any(|option| option.declared == declared)
    }

    /// The local option set the plugin's type names.
    fn declare_local(&mut self, set: OptionSet) -> Result<(), DeclarationError> {
        check_local_names(&self.identity, &self.options, Some(&set))?;
        self.local = Some(set);
        Ok(())
    }

    /// Whether the plugin's local option set declares an option under `declared`.
    pub(crate) fn declares_local(&self, declared: &str) -> bool {
        self.local
            .as_ref()
            .is_some_and(|set| set.declares(declared))
    }

    /// The `plugin-option-name` fault of a call that takes the plugin's global options and names
    /// another. `local_correction` is what a call that names a local option should do instead.
    fn no_global_option(
        &self,
        finding: Finding,
        clause: &str,
        name: &str,
        local_correction: &str,
    ) -> DeclarationError {
        let (fact, correction) = if self.declares_local(name) {
            ("is a local option of the plugin", local_correction)
        } else {
            (
                "the plugin does not declare",
                "Declare the option on the plugin before the call that names it.",
            )
        };
        DeclarationError::new(
            rules::PLUGIN_OPTION_NAME,
            DiagnosticParts::new(format!(
                "{} {clause} option {}, which {fact}.",
                plugin_sentence(&self.identity),
                quoted(name)
            ))
            .finding(finding)
            .correction(correction),
        )
    }

    /// The edits of one `with_options` call. Each property they state replaces the one an earlier
    /// call gave the declared option. A name or an alias that is no declared name faults here, and
    /// collisions and fit wait until the plugin is installed.
    fn edit_options(&mut self, edits: OptionEdits) -> Result<(), DeclarationError> {
        let owner = EditOwner::plugin(&self.identity);
        let mut registry = self.descriptors.clone();
        let edits = read_edits(&owner, edits, &mut registry)?;
        merge_edits(&owner, Arc::make_mut(&mut self.edits), edits)?;
        self.descriptors = registry;
        Ok(())
    }

    /// One call of a `GlobalInputs` struct's declarations, applied as `option()`. A hand-written
    /// impl can still list an input no global option can be, which is `option-config` here.
    fn declare_call(&mut self, call: DeclarationCall) -> Result<(), DeclarationError> {
        let receiver = plugin_receiver(&self.identity);
        let (sentence, finding) = match call {
            DeclarationCall::Option(name, OptionDecl::Content(content)) => (
                format!(
                    "{} option {} is a content option, which stays local to its Command.",
                    plugin_sentence(&self.identity),
                    quoted(&name)
                ),
                Finding::new(
                    format!("{receiver}.option"),
                    vec![name.as_str().into(), OptionDecl::Content(content).literal()],
                )
                .mark("1"),
            ),
            DeclarationCall::Option(name, decl) => return self.declare_option(&name, decl),
            DeclarationCall::Argument(name, decl) => (
                format!(
                    "Plugin options declare argument {}, which only a Command takes.",
                    quoted(&name)
                ),
                Finding::new(
                    format!("{receiver}.argument"),
                    vec![name.as_str().into(), decl.literal()],
                )
                .mark("0"),
            ),
            DeclarationCall::Stdin(stdin) => (
                "Plugin options declare stdin, which only a Command reads.".to_owned(),
                Finding::new(format!("{receiver}.stdin"), vec![stdin.literal()]).mark("0"),
            ),
            DeclarationCall::Passthrough(mode) => (
                "Plugin options declare passthrough, which only a Command reads.".to_owned(),
                Finding::new(format!("{receiver}.passthrough"), vec![mode.literal()]).mark("0"),
            ),
            DeclarationCall::Options(_) => (
                "Plugin options declare an option set, which only a Command takes.".to_owned(),
                Finding::new(format!("{receiver}.options"), vec![Literal::Opaque]).mark("0"),
            ),
            DeclarationCall::Group(_, names) => (
                "Plugin options declare an option group, which only a Command declares.".to_owned(),
                Finding::new(format!("{receiver}.exclusive"), vec![Literal::from(names)]).mark("0"),
            ),
        };
        Err(DeclarationError::new(
            rules::OPTION_CONFIG,
            DiagnosticParts::new(sentence)
                .finding(finding)
                .correction("Declare it on the Command with inputs::<I>() instead."),
        ))
    }

    /// Adjusts the declaration of the plugin's option `name` with `adjust`, then judges it as the
    /// declaring call did.
    fn adjust_option(
        &mut self,
        name: &str,
        finding: Finding,
        clause: &str,
        adjust: impl FnOnce(&mut OptionDecl),
    ) -> Result<(), DeclarationError> {
        let Some(index) = self.options.iter().position(|option| option.name == name) else {
            return Err(self.no_global_option(
                finding,
                clause,
                name,
                "Give the option this setting where the local option set declares it.",
            ));
        };
        let mut options = self.options.clone();
        if let Some(option) = options.get_mut(index) {
            adjust(&mut option.decl);
            check_option_config(
                &ScopeOption::new(
                    name,
                    &option.decl,
                    declared_site(&self.identity, name, &option.decl),
                ),
                true,
            )?;
        }
        check_own_options(&self.identity, &options)?;
        self.options = options;
        Ok(())
    }

    /// The middleware's activation, whose names are the plugin's own options.
    /// The `handler-registered-twice` fault when `taken`: the plugin already holds the handler the
    /// `call` setter registers.
    fn check_vacant(&self, taken: bool, call: &str) -> Result<(), DeclarationError> {
        if !taken {
            return Ok(());
        }
        let finding = Finding::new(
            format!("{}.{call}", plugin_receiver(&self.identity)),
            vec![Literal::Opaque],
        )
        .mark("0");
        Err(DeclarationError::new(
            rules::HANDLER_REGISTERED_TWICE,
            DiagnosticParts::new(format!(
                "Plugin {} registers {call} twice.",
                quoted(&self.identity)
            ))
            .finding(finding)
            .correction("Register it once, and do every concern's work in that one handler."),
        ))
    }

    fn check_activation(&self, activation: &Activation) -> Result<(), DeclarationError> {
        let Activation::Options(names) = activation else {
            return Ok(());
        };
        for (index, name) in names.iter().enumerate() {
            if !self.options.iter().any(|option| &option.name == name) {
                let names: Vec<Literal> = names.iter().map(|name| name.as_str().into()).collect();
                let finding = Finding::new(
                    format!("{}.middleware", plugin_receiver(&self.identity)),
                    vec![
                        Literal::builder(format!("Activation::options({})", Literal::List(names))),
                        Literal::Opaque,
                    ],
                )
                .mark("0")
                .note(format!("entry {index} names {}", quoted(name)));
                return Err(self.no_global_option(
                    finding,
                    "activates its middleware on",
                    name,
                    "Use Activation::Always, and read the option inside the middleware.",
                ));
            }
        }
        Ok(())
    }

    /// The descriptors the plugin defines, each admitted against those it already holds.
    fn define_extensions(
        &mut self,
        descriptors: Vec<AnyExtension>,
    ) -> Result<(), DeclarationError> {
        let mut registry = self.descriptors.clone();
        let count = descriptors.len();
        for (index, descriptor) in descriptors.iter().enumerate() {
            let place = entry_finding(&self.identity, "extensions", count, index);
            admit_descriptor(&mut registry, descriptor, Some(place))?;
        }
        self.descriptors = registry;
        Ok(())
    }

    /// The views list: every identity names one declared view, core's included.
    fn add_views(&mut self, views: Vec<ViewContribution>) -> Result<(), DeclarationError> {
        let mut listed = self.views.clone();
        listed.extend(views);
        let count = listed.len();
        let identity = self.identity.clone();
        crate::output::registry::check_contributions(&[], &listed, |index| {
            entry_finding(&identity, "views", count, index)
        })?;
        self.views = listed;
        Ok(())
    }

    /// The failure encoders: one per media type.
    fn add_encoders(&mut self, encoders: Vec<FailureEncoding>) -> Result<(), DeclarationError> {
        let mut listed = self.failure_encoders.clone();
        listed.extend(encoders);
        let count = listed.len();
        for (index, encoding) in listed.iter().enumerate() {
            let Some(first) = listed[..index]
                .iter()
                .position(|earlier| earlier.media_type == encoding.media_type)
            else {
                continue;
            };
            return Err(DeclarationError::new(
                rules::FAILURE_ENCODER_TAKEN,
                DiagnosticParts::new(format!(
                    "{} registers two failure encoders for {}.",
                    plugin_sentence(&self.identity),
                    quoted(&encoding.media_type)
                ))
                .finding(
                    entry_finding(&self.identity, "failure_encoders", count, first)
                        .note("the first encoding"),
                )
                .finding(
                    entry_finding(&self.identity, "failure_encoders", count, index)
                        .note("the second encoding"),
                )
                .correction("Register one."),
            ));
        }
        self.failure_encoders = listed;
        Ok(())
    }

    /// The Commands the plugin attaches to the root, each judged by the attach the root applies,
    /// as a finished Command and against the plugin's own earlier Commands.
    fn add_commands(&mut self, commands: Vec<AnyCommand>) -> Result<(), DeclarationError> {
        let mut root = CommandDeclaration {
            children: self.commands.clone(),
            ..CommandDeclaration::default()
        };
        for command in commands {
            root.attach(command.declaration)?;
        }
        self.commands = root.children;
        Ok(())
    }
}

impl Plugin<NoOptions> {
    /// A plugin with this identity: the crate's package name, or `<package>/<plugin>` for a crate
    /// that ships several. Core compares identities by equality.
    pub fn new(identity: impl Into<String>) -> Self {
        Plugin {
            inner: crate::__private::PluginState::new(identity.into()),
            _options: PhantomData,
        }
    }

    /// Declares the plugin's global options from an inputs struct; its middleware and source read
    /// them typed. A struct that cannot be global options does not implement [`GlobalInputs`], a
    /// compile error at this call. The application's settings reach these declarations through
    /// [`Plugin::short`] and [`Plugin::env`].
    #[track_caller]
    pub fn options<P: GlobalInputs>(self) -> Plugin<P> {
        let mut inner = self.inner;
        for call in P::declare(crate::inputs::Declarations::new()).calls {
            raise(inner.declare_call(call));
        }
        Plugin {
            inner,
            _options: PhantomData,
        }
    }
}

impl<O: PluginShape<L>, L> Plugin<O, L> {
    /// A plugin that declares the option types its own type names, so a factory's signature is the
    /// whole declaration: a struct of global options as [`Plugin::options`] declares it, and a
    /// struct marked `#[inputs(option_set)]` as the plugin's local option set.
    ///
    /// Core attaches the local set to every Command that registers an action and that the
    /// application or this plugin contributed. An [`on_command_attach`](Plugin::on_command_attach)
    /// hook replaces that placement and attaches the set itself, through
    /// [`AttachedCommand::attach_options`].
    ///
    /// ```
    /// use loomcli_core::{Application, Command, Context, Inputs, Plugin};
    ///
    /// #[derive(Inputs)]
    /// #[inputs(option_set)]
    /// struct StampOptions {
    ///     /// Label this run.
    ///     #[option]
    ///     stamp: Option<String>,
    /// }
    ///
    /// fn stamp() -> Plugin<StampOptions> {
    ///     Plugin::typed("@acme/stamp")
    /// }
    ///
    /// let app = Application::new("notes")
    ///     .plugins((stamp().with_options(|edits| { edits.stamp.rename("label"); }),))
    ///     .command(Command::new("list").action(|_: Context| async { Ok(()) }));
    /// let graph = app.inspect().unwrap();
    /// assert_eq!(graph.command(&["list"]).unwrap().options[0].name(), "label");
    /// ```
    #[track_caller]
    pub fn typed(identity: impl Into<String>) -> Self {
        let mut inner = Plugin::new(identity).options::<O::Globals>().inner;
        if let Some(set) = O::Local::local_options() {
            raise(inner.declare_local(set));
        }
        Plugin {
            inner,
            _options: PhantomData,
        }
    }
}

impl<O: EditablePlugin<L>, L> Plugin<O, L> {
    /// Edits the options the plugin contributes, for this application: its global options, the ones
    /// it attaches to Commands, and the ones its own Commands declare. The closure's editor follows
    /// the plugin's type, as [`EditablePlugin`] states, and always has `named(declared_name)`.
    ///
    /// An edit changes an option’s name, CLI input, short spelling, aliases, or extension values, or
    /// [removes](crate::OptionEdit::disable) it, as
    /// [`OptionEdit`](crate::OptionEdit) states, and holds wherever the plugin contributes the
    /// option. A name or a letter it gives up is free there. The plugin's own code still reads the
    /// option by its declared name, and a removed one as omitted; everyone else reads the new name. An edit always names the
    /// declared name, and a later call replaces the properties it states. A factory's own settings,
    /// [`Plugin::short`] included, sit beneath every edit.
    ///
    /// An invalid name, alias, or extension value faults at this call, and so does any edit but
    /// another removal of an option an earlier edit removed. A name or a spelling that collides faults
    /// where the same ones declared so would, at [`Application::plugins`](crate::Application::plugins) or at graph
    /// build, and an edit that names no option the plugin contributes is the build fault
    /// `option-edit-unmatched`. Removing an option that is required, or that an option group still
    /// needs, is the `option-still-needed` fault, where the option's Command reaches the
    /// Application or, for an option a hook attached, at graph build.
    ///
    /// ```
    /// use loomcli_core::{Application, Context, Inputs, Plugin};
    ///
    /// #[derive(Inputs)]
    /// struct LogOptions {
    ///     /// Say more.
    ///     #[option]
    ///     verbose: bool,
    /// }
    ///
    /// fn log() -> Plugin<LogOptions> {
    ///     Plugin::typed("@acme/log")
    /// }
    ///
    /// let app = Application::new("notes")
    ///     .plugins([log().with_options(|edits| {
    ///         edits.verbose.rename("chatty");
    ///     })])
    ///     .action(|ctx: Context| async move {
    ///         let chatty: bool = ctx.option("chatty")?;
    ///         ctx.out.print(&chatty.to_string()).await
    ///     });
    /// assert_eq!(app.inspect().unwrap().globals[0].name(), "chatty");
    /// ```
    ///
    /// A misspelled field does not compile.
    ///
    /// ```compile_fail,E0609
    /// use loomcli_core::{Inputs, Plugin};
    ///
    /// #[derive(Inputs)]
    /// struct LogOptions {
    ///     #[option]
    ///     verbose: bool,
    /// }
    ///
    /// fn log() -> Plugin<LogOptions> {
    ///     Plugin::typed("@acme/log")
    /// }
    ///
    /// let _ = log().with_options(|edits| {
    ///     edits.verbos.rename("chatty");
    /// });
    /// ```
    #[track_caller]
    pub fn with_options(self, edit: impl FnOnce(&mut O::Editor)) -> Self {
        let mut plugin = self;
        let mut editor = O::Editor::default();
        edit(&mut editor);
        raise(plugin.inner.edit_options(editor.into_edits()));
        plugin
    }
}

impl<O: Inputs, L> Plugin<O, L> {
    /// Declares one global option by name.
    #[track_caller]
    pub fn option(self, name: &str, option: impl Into<GlobalOptionDecl>) -> Self {
        let mut plugin = self;
        raise(plugin.inner.declare_option(name, option.into().0));
        plugin
    }

    /// Gives the plugin's global option `name` the short spelling `letter`: how a factory applies the
    /// application's `short` setting to an option it declared, typed or by name. The adjusted
    /// declaration meets every rule the declaring call meets, and every option edit applies over it,
    /// whatever the order of the calls. A name that is
    /// no global option of the plugin is a fault at this call, under `plugin-option-name`.
    #[track_caller]
    pub fn short(self, name: &str, letter: char) -> Self {
        let mut plugin = self;
        let finding = Finding::new(
            format!("{}.short", plugin_receiver(&plugin.inner.identity)),
            vec![name.into(), letter.into()],
        )
        .mark("0");
        raise(
            plugin
                .inner
                .adjust_option(name, finding, "sets a short spelling on", |decl| {
                    decl.facts_mut().short = Some(letter);
                }),
        );
        plugin
    }

    /// Binds the plugin's global option `name` to these environment variables: how a factory applies the
    /// application's `env` setting. The rules are the declaring call's, and a name that
    /// is no global option of the plugin is a fault at this call, under `plugin-option-name`.
    #[track_caller]
    pub fn env(self, name: &str, variables: impl IntoIterator<Item = impl Into<String>>) -> Self {
        let mut plugin = self;
        let variables: Vec<String> = variables.into_iter().map(Into::into).collect();
        let finding = Finding::new(
            format!("{}.env", plugin_receiver(&plugin.inner.identity)),
            vec![
                name.into(),
                Literal::List(
                    variables
                        .iter()
                        .map(|variable| variable.as_str().into())
                        .collect(),
                ),
            ],
        )
        .mark("0");
        raise(plugin.inner.adjust_option(
            name,
            finding,
            "binds environment variables to",
            |decl| {
                decl.facts_mut().env = variables;
            },
        ));
        plugin
    }

    /// Registers the middleware and what activates it. A plugin holds one middleware, and one
    /// handler for each hook: a second registration of any of them panics at the call under
    /// `handler-registered-twice`.
    ///
    /// The handler reads the plugin's global options typed, as [`PluginShape::Globals`] names them,
    /// so a function generic over them takes `O: GlobalInputs`.
    #[track_caller]
    pub fn middleware<H, Fut>(self, activation: Activation, handler: H) -> Self
    where
        O: PluginShape<L>,
        H: Fn(MiddlewareContext<O::Globals>, Next) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Outcome> + Send + 'static,
    {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.middleware.is_some(), "middleware"),
        );
        raise(plugin.inner.check_activation(&activation));
        let handler: MiddlewareHandler = Arc::new(move |call, next| {
            Box::pin(handler(MiddlewareContext::<O::Globals>::of(call), next))
        });
        plugin.inner.middleware = Some(StoredMiddleware {
            activation,
            handler,
        });
        plugin
    }

    /// Registers the hook core calls once per Command, root first, depth first, at graph build.
    ///
    /// The hook edits the Command in place and returns `Ok(())`. An `Err` is a build fault: a
    /// `DeclarationError`, such as one a call returned, reports as itself, and any other error is
    /// `broken-attach-hook`, naming the plugin and the Command and keeping the error as its cause.
    /// Every build fault renders by build with exit 1, the generic message in a distributed build.
    #[track_caller]
    pub fn on_command_attach(
        self,
        hook: impl Fn(&mut AttachedCommand) -> Result<(), crate::Error> + Send + Sync + 'static,
    ) -> Self {
        let mut plugin = self;
        raise(plugin.inner.check_vacant(
            plugin.inner.on_command_attach.is_some(),
            "on_command_attach",
        ));
        plugin.inner.on_command_attach = Some(Arc::new(hook));
        plugin
    }

    /// Registers the hook that judges the built graph. It returns a `DeclarationError` to reject
    /// the graph, which reports as itself; any other error is `broken-graph-hook`, naming the plugin.
    #[track_caller]
    pub fn on_graph_built(
        self,
        hook: impl Fn(&CommandGraph) -> Result<(), crate::Error> + Send + Sync + 'static,
    ) -> Self {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.on_graph_built.is_some(), "on_graph_built"),
        );
        plugin.inner.on_graph_built = Some(Arc::new(hook));
        plugin
    }

    /// Offers otherwise unknown long spellings after routing, in installation order.
    ///
    /// Return `Ok(None)` to decline, `Ok(Some(claim))` to handle or remap the occurrence,
    /// or `Err(failure)` to hold that error. The first claim or failure ends the calls.
    /// Declared options, and options a visible Command below the routed one declares, keep their
    /// usual behavior. Partial reads, including completion, and invocations by name never call
    /// this hook.
    #[track_caller]
    pub fn on_unknown_option(
        mut self,
        hook: impl Fn(UnknownOption<'_>) -> Result<Option<OptionClaim>, crate::Error>
        + Send
        + Sync
        + 'static,
    ) -> Self {
        raise(
            self.inner
                .check_vacant(self.inner.on_unknown_option.is_some(), "on_unknown_option"),
        );
        self.inner.on_unknown_option = Some(Arc::new(hook));
        self
    }

    /// Registers the hook that adds hint lines below a failure's report.
    ///
    /// Core boxes each reported failure once and moves it no more until its report is written, so
    /// every hook and then the failure's view receive the same `&dyn Failure` at one address; a
    /// plugin that correlates the two, as suggestions does, keys on that address
    /// (`std::ptr::addr_of!(*failure)`) within one report.
    #[track_caller]
    pub fn on_failure<H: IntoHints>(
        self,
        hook: impl Fn(&dyn Failure, &FailureHookContext) -> H + Send + Sync + 'static,
    ) -> Self {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.on_failure.is_some(), "on_failure"),
        );
        plugin.inner.on_failure = Some(Arc::new(move |failure, context| {
            hook(failure, context).into_hints()
        }));
        plugin
    }

    /// Registers the hook that observes each log event of a run. It returns `()` or a
    /// `Result<(), E>`; a failing hook stays installed, and core reports the run's first such
    /// failure once, as a `foreign-throw` defect, after every other report except an
    /// `on_live_regions` hook's first failure and a broken destination's report.
    #[track_caller]
    pub fn on_log<T: IntoOutcome>(
        self,
        hook: impl Fn(&LogEvent, &LogDestination) -> T + Send + Sync + 'static,
    ) -> Self {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.on_log.is_some(), "on_log"),
        );
        let hook: LogHook =
            Arc::new(move |event, destination| hook(event, destination).into_outcome());
        plugin.inner.on_log = Some(hook);
        plugin
    }

    /// Observes the first frame or unfinished terminal row or line and the write that leaves
    /// none. Core calls the hooks in installation order with the same context for the whole run.
    ///
    /// The hook runs synchronously and returns `()` or `Result<(), E>`. An error leaves the hook
    /// installed and later hooks still run. Core reports the run's first such error once.
    ///
    /// A note the hook starts through `out` must write only whole lines, each chunk ending with a
    /// line break, because an unfinished streamed row opens a span of its own, as in the
    /// reference. At `Closed` that span closes with another `Closed` call, and the run never
    /// settles.
    #[track_caller]
    pub fn on_live_regions<T: IntoOutcome>(
        self,
        hook: impl Fn(LiveRegionsState, &Arc<LiveRegionsHookContext>) -> T + Send + Sync + 'static,
    ) -> Self {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.on_live_regions.is_some(), "on_live_regions"),
        );
        plugin.inner.on_live_regions = Some(Arc::new(move |state, context| {
            hook(state, context).into_outcome()
        }));
        plugin
    }

    /// Registers the hook that adds environment variables before any input validates, once per
    /// outer run, in installation order.
    #[track_caller]
    pub fn on_environment<H, Fut>(self, hook: H) -> Self
    where
        H: Fn(EnvironmentContext) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<EnvironmentAdditions, crate::Error>> + Send + 'static,
    {
        let mut plugin = self;
        raise(
            plugin
                .inner
                .check_vacant(plugin.inner.on_environment.is_some(), "on_environment"),
        );
        plugin.inner.on_environment = Some(Arc::new(move |context| Box::pin(hook(context))));
        plugin
    }

    /// Lists the extension descriptors the plugin defines.
    #[track_caller]
    pub fn extensions(self, descriptors: impl IntoList<AnyExtension>) -> Self {
        let mut plugin = self;
        raise(plugin.inner.define_extensions(descriptors.into_list()));
        plugin
    }

    /// Lists the views the plugin declares and the overrides it makes.
    #[track_caller]
    pub fn views(self, views: impl IntoList<ViewContribution>) -> Self {
        let mut plugin = self;
        raise(plugin.inner.add_views(views.into_list()));
        plugin
    }

    /// Lists the plugin's translators.
    #[track_caller]
    pub fn translators(self, translations: impl IntoList<Translation>) -> Self {
        let mut plugin = self;
        plugin.inner.translators.extend(translations.into_list());
        plugin
    }

    /// Appends one phrasebook or a list of phrasebooks for a canonical language subtag.
    /// The first installed phrasebook that supplies a sentence wins.
    ///
    /// `books` is one [`Phrasebook`](crate::localization::Phrasebook), an array or `Vec` of one
    /// package's phrasebooks, or a tuple, which may mix packages. The element type in the signature
    /// is internal: each phrasebook converts to it, so an author never names it.
    ///
    /// # Panics
    ///
    /// A noncanonical key raises the `@loomcli/core/phrasebook-language` declaration fault.
    #[track_caller]
    pub fn phrasebooks(
        mut self,
        language: &str,
        books: impl IntoList<crate::__private::InstalledPhrasebook>,
    ) -> Self {
        use crate::host::locale::{canonical_locale, is_language_shape};

        let canonical = canonical_locale(language);
        if !is_language_shape(language) || canonical.as_deref() != Some(language) {
            let suggested = canonical
                .as_deref()
                .map(crate::host::locale::language)
                .filter(|suggested| *suggested != language && is_language_shape(suggested));
            let sentence =
                super::messages::phrasebook_language(&self.inner.identity, language, suggested);
            raise::<()>(Err(DeclarationError::new(
                rules::PHRASEBOOK_LANGUAGE,
                DiagnosticParts::new(sentence.text())
                    .correction(super::messages::PHRASEBOOK_LANGUAGE_CORRECTION.text())
                    .finding(
                        Finding::new(
                            format!("{}.phrasebooks", plugin_receiver(&self.inner.identity)),
                            vec![language.into(), Literal::Opaque],
                        )
                        .mark("0"),
                    ),
            )));
        }
        self.inner
            .phrasebooks
            .entry(language.to_owned())
            .or_default()
            .extend(books.into_list());
        self
    }

    /// Lists the plugin's failure encoders, one per media type.
    #[track_caller]
    pub fn failure_encoders(self, encoders: impl IntoList<FailureEncoding>) -> Self {
        let mut plugin = self;
        raise(plugin.inner.add_encoders(encoders.into_list()));
        plugin
    }

    /// Claims the single configuration-source slot. Core admits the binding's descriptor itself,
    /// so a binding the plugin does not also list under `extensions` works the same. A second call
    /// replaces the first claim.
    #[track_caller]
    pub fn source(self, source: ConfigurationSource<O::Globals>) -> Self
    where
        O: PluginShape<L>,
    {
        let mut plugin = self;
        let place = Finding::new(
            format!("{}.source", plugin_receiver(&plugin.inner.identity)),
            vec![Literal::Opaque],
        )
        .mark("0");
        let mut registry = plugin.inner.descriptors.clone();
        raise(admit_descriptor(
            &mut registry,
            &source.binding,
            Some(place),
        ));
        plugin.inner.descriptors = registry;
        plugin.inner.source = Some(source.claim(&plugin.inner.identity));
        plugin
    }

    /// Claims the single theme slot. A mapping whose value is a chain that names a semantic token
    /// panics at this call with the style error, as the reference's `plugin()` throws it. A second
    /// call replaces the first claim.
    #[track_caller]
    pub fn theme(self, theme: ThemeMapping) -> Self {
        let mut plugin = self;
        match crate::style::Theme::build(&theme) {
            Ok(built) => plugin.inner.theme = Some(built),
            Err(error) => panic!("{error}"),
        }
        plugin
    }

    /// Lists the Commands the plugin attaches to the root, ahead of the application's own.
    #[track_caller]
    pub fn commands(self, commands: impl IntoList<AnyCommand>) -> Self {
        let mut plugin = self;
        raise(plugin.inner.add_commands(commands.into_list()));
        plugin
    }

    /// The plugin's identity.
    #[must_use]
    pub fn identity(&self) -> &str {
        &self.inner.identity
    }
}

/// A plugin with its options type erased, as an Application's `plugins` list holds it.
pub struct AnyPlugin {
    pub(crate) inner: crate::__private::PluginState,
}

impl<O, L> From<Plugin<O, L>> for AnyPlugin {
    fn from(plugin: Plugin<O, L>) -> Self {
        AnyPlugin {
            inner: plugin.inner,
        }
    }
}

/// [`Plugin::with_options`] for a value whose plugin type is erased or not built yet: every settings
/// builder that converts into [`AnyPlugin`], and `AnyPlugin` itself. Each edit names an option by
/// its declared name.
///
/// ```
/// use loomcli_core::{AnyPlugin, Application, Context, Opt, Plugin, WithOptions};
///
/// struct Tag;
///
/// impl From<Tag> for AnyPlugin {
///     fn from(_: Tag) -> Self {
///         Plugin::new("@acme/tag")
///             .on_command_attach(|command| {
///                 command.option("tag", Opt::string())?;
///                 Ok(())
///             })
///             .into()
///     }
/// }
///
/// let app = Application::new("notes")
///     .plugins((Tag.with_options(|edits| { edits.named("tag").rename("label"); }),))
///     .action(|_: Context| async { Ok(()) });
/// assert_eq!(app.inspect().unwrap().root.options[0].name(), "label");
/// ```
pub trait WithOptions: Into<AnyPlugin> {
    /// Edits the options the plugin contributes, under the rules of [`Plugin::with_options`].
    #[track_caller]
    fn with_options(self, edit: impl FnOnce(&mut OptionEdits)) -> AnyPlugin {
        let mut plugin: AnyPlugin = self.into();
        let mut edits = OptionEdits::default();
        edit(&mut edits);
        raise(plugin.inner.edit_options(edits));
        plugin
    }
}

impl<P: Into<AnyPlugin>> WithOptions for P {}
