//! The phases between parsing and the dispatch boundary: the input-source stage, the interaction
//! decision, and validation, which prepare one dispatch and hold whatever fault they find.
//!
//! This is the reference's `prepareDispatch`. The phases run in order: the structural fault parsing
//! held, a group's missing subcommand, the input-source stage, and validation. Either of the first
//! two outranks a configuration source's fault, and a source's fault takes the place of every
//! validation problem. A held unknown command skips these phases.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

use crate::__private::{RawValue, RunState};
use crate::application::declaration::ApplicationDeclaration;
use crate::commands::declaration::{CommandDeclaration, InputDeclaration, OptionInput};
use crate::failures::{Error, NonCallableCommandError, TerminalUnavailableError};
use crate::host::Host;
use crate::inputs::declared::DeclaredValues;
use crate::inputs::interaction::interaction_decision;
use crate::inputs::pass::{
    Invocation, Ledger, Provenance, ReceivedInputs, Validation, absent_boolean, scoped,
    supplied_inputs, validate_values,
};
use crate::inputs::sources::{SourceCall, StageFacts, StageScope, fill_inputs};
use crate::inputs::{CallerInput, Content, InputIdentity, InputKind, InputValues, OptionDecl};
use crate::inspection::{CommandGraph, OptionNode, reported_spelling};

use crate::plugins::own::Reader;
use crate::plugins::{Request, UnknownCommand};

use super::chain::{Dispatch, OwnValues};
use super::parse::{OptionValues, ParsedInvocation, RoutingFailure, RoutingInputs, candidates_of};
use super::{InvokedBy, RunInputs};

/// One prepared dispatch: what the dispatch boundary does, and what the chain ahead of it reads.
pub(crate) struct Prepared {
    pub(crate) boundary: Boundary,
    pub(crate) chain: ChainFacts,
    pub(crate) received: Option<ReceivedInputs>,
}

impl Prepared {
    /// The routing options stay separate so they neither activate middleware nor fill a request.
    pub(crate) fn unknown_command(held: RoutingFailure<'_>) -> Self {
        Self {
            boundary: Boundary::Held(held.error()),
            received: None,
            chain: ChainFacts {
                globals: OptionValues::default(),
                options: None,
                own: OwnValues::default(),
                request: None,
                unknown_command: Some(held.unknown),
            },
        }
    }
}

/// A run-local cache. Only supplied, well-formed occurrences have a cell. Each cell
/// also remembers rejection so even concurrent reads run the validator at most once.
pub(crate) struct RoutingOptions {
    options: OptionValues,
    path: Vec<String>,
    cache: BTreeMap<String, OnceLock<RawValue>>,
}

impl RoutingOptions {
    pub(crate) fn new(inputs: RoutingInputs, path: &[String]) -> Self {
        let RoutingInputs { options, faulted } = inputs;
        let cache = options
            .spellings
            .iter()
            .filter(|(name, _)| !faulted.contains(name))
            .map(|(name, _)| (name.clone(), OnceLock::new()))
            .collect();
        Self {
            options,
            path: path.to_vec(),
            cache,
        }
    }

    pub(crate) fn read(&self, plugin: &str, name: &str, run: &Run<'_>) -> Option<&RawValue> {
        let application = run.application;
        let local = application.root.at(&self.path)?;
        // A name of the plugin's own means that option alone, so a global option that reuses the
        // public name an application released never answers for it. A removed option has no cell.
        // Visibility is judged on every read, including an already cached local option.
        let contributor = application.plugin(plugin)?;
        let own = contributor
            .readable_options()
            .find(|option| option.declared == name);
        let (global, name) = if let Some(option) = own {
            (true, option.name.as_str())
        } else if contributor.declares_local(name)
            || application
                .root
                .any_option(&|option| option.own_name() == name && option.owned_by(plugin))
        {
            (false, local.own_option(plugin, name)?.name.as_str())
        } else {
            let other = application
                .globals
                .iter()
                .find(|option| option.name == name && !option.owned_by(plugin))?;
            (true, other.name.as_str())
        };
        let cell = self.cache.get(name)?;
        Some(cell.get_or_init(|| {
            let input = InputIdentity::new(global, InputKind::Option, name);
            self.validate(input, local, run)
        }))
    }

    fn validate(
        &self,
        input: InputIdentity,
        local: &CommandDeclaration,
        run: &Run<'_>,
    ) -> RawValue {
        let mut ledger = Ledger::default();
        // A rejection or validator error cannot replace the held failure or defeat a takeover.
        let _ = validate_values(
            &Invocation {
                application: run.application,
                locals: &local.inputs,
                removed: &local.removed,
                routed: Some(local),
                groups: &[],
                excluded: &[],
                stdin: None,
                interactive: false,
                command: &self.path,
                declared: run.declared,
                host: run.host,
                named: None,
                caller_input: run.caller_input,
                passthrough: &[],
                only: Some(std::slice::from_ref(&input)),
                sources: &Provenance::default(),
                args: &[],
                options: &self.options,
                spelling: &|name| {
                    option_node(run.graph, &self.path, name, input.global)
                        .map_or_else(|| format!("--{name}"), |node| reported_spelling(node))
                },
                cancelled: run.cancelled,
            },
            &mut ledger,
        );
        ledger.value(&input).cloned().unwrap_or(RawValue::Absent)
    }
}

/// What the dispatch boundary does: raise the fault the preparation held, or dispatch the action.
pub(crate) enum Boundary {
    Held(Error),
    Ready(Box<Dispatch>),
}

/// What the middleware chain reads of one preparation: the global options' values after the
/// input-source stage, less each fill validation dropped, which activation and the spellings read; every global option's validated
/// value unless a global option faulted or a source failed; the values each validation pass
/// settled, which a plugin's own record reads; and the routed request on a clean preparation.
pub(crate) struct ChainFacts {
    pub(crate) globals: OptionValues,
    pub(crate) options: Option<InputValues>,
    pub(crate) own: OwnValues,
    pub(crate) request: Option<Request>,
    pub(crate) unknown_command: Option<Arc<UnknownCommand>>,
}

/// What a clean preparation hands the dispatch boundary.
pub(crate) struct Ready {
    pub(crate) values: RunInputs,
    pub(crate) stdin: Option<Content>,
    pub(crate) interactive: bool,
}

/// What one preparation reads beside the parsed invocation.
pub(crate) struct Run<'a> {
    pub(crate) application: &'a ApplicationDeclaration,
    pub(crate) graph: &'a Arc<CommandGraph>,
    pub(crate) host: &'a Arc<Host>,
    pub(crate) state: &'a Arc<RunState>,
    pub(crate) declared: &'a DeclaredValues,
    pub(crate) invoked_by: InvokedBy,
    /// Who can supply an option this run reports as missing.
    pub(crate) caller_input: &'a CallerInput,
    pub(crate) cancelled: &'a (dyn Fn() -> bool + Sync),
}

/// The routed Command's node in the run's graph.
fn routed_node<'g>(
    graph: &'g CommandGraph,
    path: &[String],
) -> Option<&'g Arc<crate::inspection::CommandNode>> {
    let words: Vec<&str> = path.iter().map(String::as_str).collect();
    graph.command(&words)
}

/// The node of one option in the run's graph: a global option, or the routed Command's own.
fn option_node<'g>(
    graph: &'g CommandGraph,
    path: &[String],
    name: &str,
    global: bool,
) -> Option<&'g Arc<OptionNode>> {
    let options = if global {
        &graph.globals
    } else {
        &routed_node(graph, path)?.options
    };
    options.iter().find(|option| option.name() == name)
}

/// The value the interaction mark reads: the marked global option's final value, else none.
fn marked_value(globals: &[OptionInput], values: &OptionValues) -> Option<bool> {
    globals.iter().find_map(|option| match &option.decl {
        OptionDecl::Boolean(boolean) if boolean.interaction => Some(
            values
                .boolean(&option.name)
                .unwrap_or_else(|| absent_boolean(boolean.polarity)),
        ),
        _ => None,
    })
}

/// The table of one scope's validated values, keyed by declared name.
fn scope_values(
    values: &[(InputIdentity, RawValue)],
    global: bool,
    stdin: Option<Content>,
) -> InputValues {
    values
        .iter()
        .filter(|(identity, _)| identity.global == global)
        .fold(
            InputValues::new(),
            |table, (identity, value)| match identity.kind {
                InputKind::Argument => table.with_raw_argument(&identity.name, value.clone()),
                _ => table.with_raw_option(&identity.name, value.clone()),
            },
        )
        .with_stdin(stdin)
}

/// Prepares one dispatch: fills the inputs, decides interaction, and validates, holding whatever
/// fault it finds for the dispatch boundary.
pub(crate) async fn prepare_dispatch(run: &Run<'_>, mut parsed: ParsedInvocation<'_>) -> Prepared {
    let routed = parsed.command;
    let declaration: Option<&CommandDeclaration> = run.application.root.at(&parsed.path);
    // The held structural fault, then the callable check: a group holds its missing subcommand.
    let local_fault: Option<Error> = parsed.fault.take().or_else(|| {
        routed.action.is_none().then(|| {
            let failure = NonCallableCommandError::new(parsed.path.clone(), candidates_of(routed));
            match parsed.escapable.as_deref() {
                Some(word) => failure.argument(word).into(),
                None => failure.into(),
            }
        })
    });
    let local = declaration.filter(|_| local_fault.is_none());
    let excluded = &parsed.excluded;
    let in_scope = |option: &&OptionInput| !excluded.contains(&option.name);
    let mut globals = StageScope {
        global: true,
        options: run.application.globals.iter().filter(in_scope).collect(),
        values: parsed.values.globals.clone(),
    };
    let mut locals = local.map(|declaration| StageScope {
        global: false,
        options: declaration.options().filter(in_scope).collect(),
        values: parsed.values.locals.clone(),
    });
    let local_inputs: &[InputDeclaration] = local.map_or(&[], |declaration| &declaration.inputs);
    let removed: &[OptionInput] = local.map_or(&[], |declaration| &declaration.removed);
    let groups = local.map_or(&[][..], |declaration| &declaration.groups);
    let passthrough: &[std::ffi::OsString] = if local.is_some() {
        &parsed.passthrough
    } else {
        &[]
    };
    let args: &[(String, crate::inputs::SuppliedValue)] =
        if local.is_some() { &parsed.args } else { &[] };
    let spelling = |name: &str| {
        [true, false]
            .into_iter()
            .find_map(|global| option_node(run.graph, &parsed.path, name, global))
            .map_or_else(|| format!("--{name}"), |node| reported_spelling(node))
    };
    let named = (run.invoked_by == InvokedBy::Name).then_some(parsed.unlowered.as_slice());
    let mut ledger = Ledger::default();
    let request = |name: &str, global: bool| {
        option_node(run.graph, &parsed.path, name, global).map(|node| OptionNode::clone(node))
    };
    let reader = run
        .application
        .source
        .as_ref()
        .map_or(Reader::Application, |source| Reader::plugin(&source.plugin));
    let command = &routed.node;
    let call = |options: InputValues, requests: Vec<OptionNode>| SourceCall {
        options: reader.values(options, run.application.readable_globals()),
        reader: reader.clone(),
        command: Arc::clone(command),
        requests,
        host: Arc::clone(run.host),
        graph: Arc::clone(run.graph),
        invoked_by: run.invoked_by,
        run: Arc::clone(run.state),
    };
    let translations: Vec<crate::failures::Translation> =
        run.application.translations().cloned().collect();
    let facts = StageFacts {
        host: run.host,
        groups,
        source: run.application.source.as_ref(),
        request: &request,
        call: &call,
        cancelled: run.cancelled,
        translations: &translations,
    };
    let outcome = {
        let ledger = &mut ledger;
        let validate_own = |own: &[InputIdentity],
                            sources: &Provenance,
                            global_values: &OptionValues,
                            local_values: Option<&OptionValues>| {
            let options = OptionValues::merged(
                global_values,
                local_values.unwrap_or(&OptionValues::default()),
            );
            validate_values(
                &Invocation {
                    application: run.application,
                    locals: local_inputs,
                    removed,
                    routed: declaration,
                    groups,
                    excluded,
                    stdin: None,
                    // A plugin's own options are global, and a global option has no presence rule.
                    interactive: false,
                    command: &parsed.path,
                    declared: run.declared,
                    host: run.host,
                    named,
                    caller_input: run.caller_input,
                    passthrough,
                    only: Some(own),
                    sources,
                    args,
                    options: &options,
                    spelling: &spelling,
                    cancelled: run.cancelled,
                },
                ledger,
            )
        };
        fill_inputs(&mut globals, locals.as_mut(), &facts, validate_own).await
    };
    let interactive = run.invoked_by == InvokedBy::Argv
        && interaction_decision(
            run.host,
            marked_value(&run.application.globals, &globals.values),
        );
    let mut own_run = OwnRun {
        run,
        parsed: &parsed,
        declaration,
        globals: globals.values.clone(),
        interactive,
        named,
        spelling: &spelling,
    };
    if let Some(fault) = outcome.fault {
        return own_run.held(local_fault.unwrap_or(fault), None, ledger);
    }
    let sources = outcome.provenance;
    let options = OptionValues::merged(
        &globals.values,
        locals
            .as_ref()
            .map_or(&OptionValues::default(), |locals| &locals.values),
    );
    let validation: Validation = match validate_values(
        &Invocation {
            application: run.application,
            locals: local_inputs,
            removed,
            routed: declaration,
            groups,
            excluded,
            stdin: local.and_then(|declaration| {
                declaration
                    .stdin
                    .as_ref()
                    .map(|stdin| (stdin, declaration.stdin_position))
            }),
            interactive,
            command: &parsed.path,
            declared: run.declared,
            host: run.host,
            named,
            caller_input: run.caller_input,
            passthrough,
            only: None,
            sources: &sources,
            args,
            options: &options,
            spelling: &spelling,
            cancelled: run.cancelled,
        },
        &mut ledger,
    ) {
        Ok(validation) => validation,
        Err(error) => return own_run.held(local_fault.unwrap_or(error), None, ledger),
    };
    // A dropped fill is unfilled for activation. Its event precedes any held fault.
    let log = run.state.log.bind(None);
    for (name, (template, fields)) in &validation.dropped {
        own_run.globals.withdraw(name);
        log.debug(template, fields.clone());
    }
    // A middleware never reads a global value no validator accepted.
    let global_options = (!parsed.global_fault && !validation.rejects_global())
        .then(|| scope_values(&validation.values, true, None));
    if let Some(fault) = local_fault {
        return own_run.held(fault, global_options, ledger);
    }
    if routed.node.needs_terminal
        && (run.invoked_by != InvokedBy::Argv || !interaction_decision(run.host, None))
    {
        let failure = TerminalUnavailableError::new(&run.application.name, parsed.path.clone());
        return own_run.held(failure.into(), global_options, ledger);
    }
    if let Some(failure) = validation.failure {
        let mut held = own_run.held(failure.into(), global_options, ledger);
        held.received = validation.received;
        return held;
    }
    // The supplied record keeps every value a source filled, so it is taken before a drop.
    let supplied = supplied_inputs(
        &scoped(&run.application.globals, local_inputs),
        args,
        &options,
    );
    let values = RunInputs {
        locals: scope_values(&validation.values, false, validation.stdin.clone())
            .with_passthrough(parsed.passthrough.clone()),
        globals: scope_values(&validation.values, true, None),
        supplied,
        invoked_by: run.invoked_by,
        caller_input: run.caller_input.clone(),
    };
    let request = Request {
        values: values.locals.clone(),
        passthrough: parsed.passthrough.clone(),
        stdin: validation.stdin.clone(),
    };
    let chain = ChainFacts {
        globals: own_run.globals,
        options: Some(values.globals.clone()),
        own: OwnValues {
            values: ledger.into_values(),
            faulted: parsed.faulted.clone(),
        },
        request: Some(request),
        unknown_command: None,
    };
    let dispatch = Dispatch {
        action: routed.action.clone(),
        path: parsed.path.clone(),
        node: Arc::clone(&routed.node),
        ready: Ready {
            values,
            stdin: validation.stdin,
            interactive,
        },
        passthrough: parsed.passthrough.clone(),
        uses: declaration.map_or_else(Vec::new, |declaration| declaration.uses.clone()),
        typed_stdin: declaration.is_some_and(|declaration| declaration.typed_stdin),
        result: declaration.and_then(CommandDeclaration::result),
    };
    Prepared {
        boundary: Boundary::Ready(Box::new(dispatch)),
        chain,
        received: None,
    }
}

/// What the pass over the plugins' own options under a held fault reads.
struct OwnRun<'r, 'a, 'p> {
    run: &'r Run<'a>,
    parsed: &'r ParsedInvocation<'p>,
    declaration: Option<&'r CommandDeclaration>,
    /// The global options' values after the input-source stage, less each fill validation dropped.
    globals: OptionValues,
    interactive: bool,
    named: Option<&'r [(InputIdentity, crate::MessageText)]>,
    spelling: &'r (dyn Fn(&str) -> String + Sync),
}

impl OwnRun<'_, '_, '_> {
    /// The preparation that holds `fault`, after core validated the plugins' own options the fault
    /// left unvalidated, for their records alone.
    fn held(&self, fault: Error, options: Option<InputValues>, mut ledger: Ledger) -> Prepared {
        self.validate_own(&mut ledger);
        Prepared {
            boundary: Boundary::Held(fault),
            received: None,
            chain: ChainFacts {
                globals: self.globals.clone(),
                options,
                own: OwnValues {
                    values: ledger.into_values(),
                    faulted: self.parsed.faulted.clone(),
                },
                request: None,
                unknown_command: None,
            },
        }
    }

    /// The pass over the options a held fault left unvalidated: each plugin's global options, each
    /// local option a plugin attached to the routed Command, and each one the Command declares when
    /// it is a plugin's and no group, whose tokens parsed, none of whose
    /// occurrences faulted, and that no earlier pass reached, including at a group.
    /// The held fault stays the one raised, so whatever the validators answer reports nothing.
    fn validate_own(&self, ledger: &mut Ledger) {
        let parsed = self.parsed;
        let unreached = |global: bool, name: &str, supplied: &OptionValues| {
            supplied.is_supplied(name)
                && !parsed.faulted.iter().any(|known| known == name)
                && !ledger.reached(&InputIdentity::new(global, InputKind::Option, name))
        };
        let globals = self
            .run
            .application
            .plugins
            .iter()
            .flat_map(|plugin| plugin.options.iter())
            .filter(|option| unreached(true, &option.name, &parsed.values.globals))
            .map(|option| InputIdentity::new(true, InputKind::Option, option.name.clone()));
        let local = self.declaration;
        let contributed = local
            .into_iter()
            .flat_map(|command| {
                command
                    .options()
                    .filter(|option| match &option.contributor {
                        Some(contributor) => contributor.attached || command.action.is_some(),
                        None => false,
                    })
            })
            .filter(|option| unreached(false, &option.name, &parsed.values.locals))
            .map(|option| InputIdentity::new(false, InputKind::Option, option.name.clone()));
        let only: Vec<InputIdentity> = globals.chain(contributed).collect();
        if only.is_empty() {
            return;
        }
        let options = OptionValues::merged(&self.globals, &parsed.values.locals);
        let sources = Provenance::default();
        // The held fault is the one raised, so this pass's own verdicts report nothing.
        let _ = validate_values(
            &Invocation {
                application: self.run.application,
                locals: local.map_or(&[], |declaration| &declaration.inputs),
                removed: local.map_or(&[], |declaration| &declaration.removed),
                routed: local,
                groups: &[],
                excluded: &[],
                stdin: None,
                interactive: self.interactive,
                command: &parsed.path,
                declared: self.run.declared,
                host: self.run.host,
                named: self.named,
                caller_input: self.run.caller_input,
                passthrough: &[],
                only: Some(&only),
                sources: &sources,
                args: &parsed.args,
                options: &options,
                spelling: self.spelling,
                cancelled: self.run.cancelled,
            },
            ledger,
        );
    }
}
