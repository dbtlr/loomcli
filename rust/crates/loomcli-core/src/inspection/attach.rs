//! The lifecycle hooks of graph build: what each plugin attaches to each Command, by its
//! `on_command_attach` hook or by the default placement of its local option set, root first and
//! depth first, the rules over what the plugins attached, and every `on_graph_built` judgment of the
//! built graph.

use std::sync::Arc;

use crate::__private::{AttachedState, PluginState};
use crate::application::declaration::ApplicationDeclaration;
use crate::commands::OptionSet;
use crate::commands::declaration::{
    CommandDeclaration, GlobalTable, InputDeclaration, OptionInput, check_local_options,
};
use crate::diagnostics::{DiagnosticParts, DiagnosticRule, Finding, Literal, rules};
use crate::failures::wording::{as_sentence, command_subject, quoted, reason_of};
use crate::failures::{DeclarationError, Error};
use crate::inputs::collisions::own_name_taken;
use crate::inputs::table::{self, InputSite, Role, ScopeOption, Spelling, spelling_mark};
use crate::plugins::AttachedCommand;
use crate::plugins::extension::DescriptorRegistry;
use crate::plugins::plugin::{plugin_option_site, plugin_receiver};
use crate::plugins::wording::{Holder, OptionPhrase, plugin_sentence};

use super::CommandGraph;
use super::build::result_node;

/// The note beside a finding for an input a plugin's hook declared.
fn declarer_note(identity: &str) -> String {
    format!("declared by plugin {}", quoted(identity))
}

/// The application with what every plugin attaches to its Commands, root first and depth first, and
/// the rules over it; the same declaration when no installed plugin attaches or edits anything.
pub(crate) fn attach_hooks(
    application: &Arc<ApplicationDeclaration>,
) -> Result<Arc<ApplicationDeclaration>, DeclarationError> {
    if !application.plugins.iter().any(|plugin| {
        plugin.on_command_attach.is_some() || plugin.local.is_some() || !plugin.edits.is_empty()
    }) {
        return Ok(Arc::clone(application));
    }
    let mut declared = ApplicationDeclaration::clone(application);
    let mut root = std::mem::take(&mut declared.root);
    let mut registry = root.descriptors.clone();
    attach_tree(&mut root, &[], None, &declared, &mut registry)?;
    root.descriptors = registry;
    check_edits(&root, &declared.plugins)?;
    declared.root = root;
    Ok(Arc::new(declared))
}

/// An option edit that changes nothing: the plugin contributed no option its key names, as a global
/// option, in its local option set, or on any Command from `root` down. Removing one an edit already
/// took from a set the plugin applies changes nothing either, and is allowed.
fn check_edits(
    root: &CommandDeclaration,
    plugins: &[Arc<PluginState>],
) -> Result<(), DeclarationError> {
    for plugin in plugins {
        let identity = &plugin.identity;
        plugin.check_set_removals(root)?;
        for edit in plugin.edits.iter() {
            let declared = &edit.declared;
            let known = plugin.contributes(declared, root) || plugin.lost_from_set(declared, root);
            if !known {
                return Err(edit.unmatched(
                    &plugin_receiver(identity),
                    &plugin_sentence(identity),
                    "which it adds nowhere in this application",
                    "Name an option the plugin adds, or remove the edit.",
                ));
            }
        }
    }
    Ok(())
}

/// One Command's hooks, its rules over what they declared, and then each child's, in authoring
/// order. `contributor` is the plugin whose `commands` list contributed a Command above this one.
fn attach_tree(
    command: &mut CommandDeclaration,
    path: &[String],
    contributor: Option<&Arc<str>>,
    application: &ApplicationDeclaration,
    registry: &mut DescriptorRegistry,
) -> Result<(), DeclarationError> {
    let children = std::mem::take(&mut command.children);
    let contributor = command.contributed_by.as_ref().or(contributor).cloned();
    let mut attached = run_hooks(
        std::mem::take(command),
        path,
        contributor.clone(),
        &application.plugins,
        registry,
    )?;
    check_removed_names(&attached, path, &application.plugins)?;
    attached.reduce_groups()?;
    let hooked = attached
        .inputs
        .iter()
        .any(|input| input.attached_by().is_some());
    if hooked {
        check_attached_inputs(&attached, path, &application.global_table)?;
        check_hooked_command(&attached, path, &application.global_table)?;
    }
    attached.children = children;
    if hooked && !path.is_empty() {
        attached.check_finished(path, None)?;
    }
    *command = attached;
    for child in &mut command.children {
        let mut child_path = path.to_vec();
        child_path.push(child.name.clone().unwrap_or_default());
        attach_tree(
            child,
            &child_path,
            contributor.as_ref(),
            application,
            registry,
        )?;
    }
    Ok(())
}

/// What a plugin with no hook of its own attaches: its local option set, on a Command that
/// registers an action and that no other plugin contributed.
fn place_local_set(attached: &mut AttachedCommand, set: &OptionSet) -> Result<(), Error> {
    if attached.has_action() && attached.other_plugin().is_none() {
        attached.attach_options(set)?;
    }
    Ok(())
}

/// Every installed plugin's hook over one Command, or the default placement of its local option
/// set, in installation order, each editing what the previous left. The descriptors the Command's
/// values registered join the build's registry.
fn run_hooks(
    command: CommandDeclaration,
    path: &[String],
    contributor: Option<Arc<str>>,
    plugins: &[Arc<PluginState>],
    registry: &mut DescriptorRegistry,
) -> Result<CommandDeclaration, DeclarationError> {
    let (record, owners) = command.extensions.publish();
    let result = result_node(&command);
    let mut attached = AttachedCommand {
        inner: Box::new(AttachedState {
            command,
            path: path.to_vec(),
            identity: String::new(),
            edits: Arc::default(),
            contributor,
            registry: registry.clone(),
            record,
            owners,
            result,
        }),
    };
    for plugin in plugins {
        attached.inner.identity.clone_from(&plugin.identity);
        attached.inner.edits = Arc::clone(&plugin.edits);
        let settled = match (&plugin.on_command_attach, &plugin.local) {
            (Some(hook), _) => hook(&mut attached),
            (None, Some(set)) => place_local_set(&mut attached, set),
            (None, None) => Ok(()),
        };
        if let Err(error) = settled {
            let subject = command_subject(attached.inner.command.name.as_deref());
            return Err(error
                .into_declaration()
                .unwrap_or_else(|error| broken_attach_hook(&plugin.identity, &subject, error)));
        }
    }
    let state = attached.inner;
    *registry = state.registry;
    Ok(state.command)
}

/// The fault a hook that returned an error other than a `DeclarationError` is.
fn broken_attach_hook(identity: &str, subject: &str, error: Error) -> DeclarationError {
    DeclarationError::new(
        rules::BROKEN_ATTACH_HOOK,
        DiagnosticParts::new(format!(
            "Plugin {} failed in onCommandAttach for {subject}: {}",
            quoted(identity),
            as_sentence(&reason_of(&error))
        ))
        .finding(
            Finding::new(
                format!("{}.on_command_attach", plugin_receiver(identity)),
                vec![Literal::Opaque],
            )
            .mark("0"),
        )
        .correction(
            "Return Ok(()) from on_command_attach, and return a DeclarationError as its Err only to reject the declaration.",
        ),
    )
    .with_cause(error)
}

/// The site of one input a Command holds.
fn input_site(
    command: &CommandDeclaration,
    path: &[String],
    input: &InputDeclaration,
) -> InputSite {
    match input {
        InputDeclaration::Argument(argument) => command.argument_site(path, argument),
        InputDeclaration::Option(option) => option.site(command.name.as_deref(), path),
    }
}

/// What one attached input's name collides with: the clause naming the holder, the kind of input
/// that holds it, whose it is, and the finding for the declaration.
struct Collision {
    clause: String,
    argument: bool,
    holder: Holder,
    held: Finding,
}

impl Collision {
    /// The fix the pair earns. Two options offer the edit that renames the plugin's own option
    /// first. The rest follows the declaration that holds the name: the author can rename their
    /// own, and not another plugin's.
    fn correction(&self, attached_argument: bool) -> &'static str {
        if !attached_argument && !self.argument {
            return self.holder.rename_correction();
        }
        match self.holder {
            Holder::Argument => Holder::Argument.rename_correction(),
            Holder::Global => "Rename the global option or omit the plugin.",
            Holder::Local => "Rename the Command's option or omit the plugin.",
            Holder::Plugin => "Install one of them.",
            Holder::Own => "Rename one of the two in the plugin.",
        }
    }
}

/// An input a plugin attached to the Command a build visits.
struct Attached<'a> {
    identity: &'a str,
    input: &'a InputDeclaration,
}

impl Attached<'_> {
    /// The input as a sentence that goes on after it names it.
    fn phrase(&self) -> String {
        let kind = if self.input.is_argument() {
            "argument"
        } else {
            "option"
        };
        OptionPhrase::named(kind, self.input.declared(), self.input.name()).inside()
    }

    /// Whose an input under one of this one's names is.
    fn holder_of(&self, owner: Option<&str>, application: Holder) -> Holder {
        match owner {
            Some(identity) if identity == self.identity => Holder::Own,
            Some(_) => Holder::Plugin,
            None => application,
        }
    }
}

/// How a sentence names the option of the plugin `identity` that holds a name: `unnamed`, or by the
/// option's declared name where the two differ.
fn plugin_clause(identity: &str, declared: &str, name: &str, unnamed: String) -> String {
    if declared == name {
        return unnamed;
    }
    format!(
        "{} of plugin {}",
        OptionPhrase::named("option", declared, name).inside(),
        quoted(identity)
    )
}

/// A second option of one plugin's under a declared name it already uses, whatever their public
/// names, because its own code could not tell the two apart: the name, what holds it, and its finding.
/// An option its Command declares under that name stands beside it while a set's edits keep the two
/// apart, which an application's edit of the shared key does not.
fn repeated_declaration(
    entry: &Attached<'_>,
    earlier: &[Attached<'_>],
    command: &CommandDeclaration,
    path: &[String],
    globals: &GlobalTable,
) -> Option<(String, &'static str, Finding)> {
    let InputDeclaration::Option(option) = entry.input else {
        return None;
    };
    let declared = entry.input.declared();
    let repeats = |input: &InputDeclaration| !input.is_argument() && input.declared() == declared;
    let finding =
        |input| input_site(command, path, input).named(Some(&declarer_note(entry.identity)));
    if let Some(twin) = earlier
        .iter()
        .find(|other| other.identity == entry.identity && repeats(other.input))
    {
        return Some((
            declared.to_owned(),
            "another option it attached",
            finding(twin.input),
        ));
    }
    let own = command.inputs.iter().find(|input| {
        let InputDeclaration::Option(held) = input else {
            return false;
        };
        input.attached_by().is_none()
            && held.owned_by(entry.identity)
            && (held.given == option.given || (held.name == option.name && repeats(input)))
    });
    if let Some(own) = own {
        let shared = if repeats(own) {
            declared
        } else {
            &option.given
        };
        return Some((
            shared.to_owned(),
            "an option it declares there",
            finding(own),
        ));
    }
    globals.plugins_own(entry.identity, declared).map(|global| {
        (
            declared.to_owned(),
            "a global option of its own",
            global.site.named(Some("its global option")),
        )
    })
}

/// A removed option a hook attached that shares its declared name with another option of its plugin's
/// that the Command reads. The edit that removed it could mean either one.
fn check_removed_names(
    command: &CommandDeclaration,
    path: &[String],
    plugins: &[Arc<PluginState>],
) -> Result<(), DeclarationError> {
    for (index, option) in command.removed.iter().enumerate() {
        let Some(contributor) = option.contributor.as_ref().filter(|owner| owner.attached) else {
            continue;
        };
        let identity = &*contributor.identity;
        let shares =
            |other: &OptionInput| other.declared == option.declared && other.owned_by(identity);
        let site = option.site(command.name.as_deref(), path);
        let note = declarer_note(identity);
        let twin = command.removed[..index].iter().find(|other| shares(other));
        let (clause, held) = if let Some(twin) = twin {
            let attached = twin
                .contributor
                .as_ref()
                .is_some_and(|owner| owner.attached);
            let held = twin.site(command.name.as_deref(), path).named(Some(&note));
            (
                if attached {
                    "another option it attached"
                } else {
                    "an option it declares there"
                },
                held,
            )
        } else {
            let global = plugins
                .iter()
                .filter(|plugin| *plugin.identity == *identity)
                .flat_map(|plugin| plugin.readable_options())
                .find(|global| shares(global));
            let Some(global) = global else {
                continue;
            };
            let held = plugin_option_site(identity, global).named(Some("its global option"));
            ("a global option of its own", held)
        };
        let subject = command_subject(command.name.as_deref());
        return Err(own_name_taken(
            identity,
            &format!("attaches option {} to {subject}", quoted(&option.declared)),
            clause,
            &site,
            held,
        ));
    }
    Ok(())
}

/// The rule one name collision breaks: two options or two arguments break the rule the
/// application's own collision of that pair breaks, and an argument and an option under one name
/// break `name-shared-across-kinds`, which only a hook reaches.
fn collision_rule(declared_argument: bool, held_argument: bool) -> DiagnosticRule {
    match (declared_argument, held_argument) {
        (false, false) => rules::OPTION_DECLARED_TWICE,
        (true, true) => rules::ARGUMENT_DECLARED_TWICE,
        _ => rules::NAME_SHARED_ACROSS_KINDS,
    }
}

/// One spelling the scope already holds: the form its option is named by, the plugin that
/// contributed the option, what it is when the application did, and the place that declared it.
struct Claimed {
    spelling: String,
    form: String,
    owner: Option<String>,
    application: Holder,
    finding: Finding,
}

/// Who holds a spelling, and where its option was declared.
type Place = (Option<String>, Holder, Finding);

/// The spellings one compiled table holds, each with its option's long form, or the spelling itself
/// where the option declares none.
fn claim_spellings(
    claimed: &mut Vec<Claimed>,
    compiled: &[(String, Spelling)],
    place: impl Fn(&str, Role) -> Option<Place>,
) {
    for (spelling, entry) in compiled {
        if claimed.iter().any(|known| &known.spelling == spelling) {
            continue;
        }
        let form = compiled
            .iter()
            .find(|(_, other)| other.name == entry.name && other.role == Role::Long)
            .map_or_else(|| spelling.clone(), |(long, _)| long.clone());
        let Some((owner, application, finding)) = place(&entry.name, entry.role) else {
            continue;
        };
        claimed.push(Claimed {
            spelling: spelling.clone(),
            form,
            owner,
            application,
            finding,
        });
    }
}

/// Every input a hook declared, against the names and spellings the Command, the global table, and
/// an earlier hook already hold, before the Command's own inputs compile, so a hook-declared input
/// reports as the plugin's fault and never as the author's. A collision carries a finding for the
/// hook's input and one for the declaration that already holds the name or spelling.
fn check_attached_inputs(
    command: &CommandDeclaration,
    path: &[String],
    globals: &GlobalTable,
) -> Result<(), DeclarationError> {
    let subject = command_subject(command.name.as_deref());
    let attached: Vec<Attached<'_>> = command
        .inputs
        .iter()
        .filter_map(|input| {
            let identity = input.attached_by()?;
            Some(Attached { identity, input })
        })
        .collect();
    let authored: Vec<&InputDeclaration> = command
        .inputs
        .iter()
        .filter(|input| input.attached_by().is_none())
        .collect();
    let owned = |identity: &str| format!("an option of plugin {}", quoted(identity));
    let mut claimed: Vec<Claimed> = Vec::new();
    claim_spellings(&mut claimed, &globals.table, |name, role| {
        let entry = globals.entry(name)?;
        let owner = entry.owner.plugin();
        let note = owner.map_or_else(|| format!("the global option {}", quoted(name)), owned);
        let finding = entry.site.finding(&spelling_mark(role)).note(note);
        Some((owner.map(str::to_owned), Holder::Global, finding))
    });
    let scope: Vec<ScopeOption<'_>> = authored
        .iter()
        .filter_map(|input| match input {
            InputDeclaration::Option(option) => {
                Some(option.scoped(input_site(command, path, input)))
            }
            InputDeclaration::Argument(_) => None,
        })
        .collect();
    if let Ok(compiled) = table::compile(&scope, &subject) {
        claim_spellings(&mut claimed, &compiled, |name, role| {
            let option = scope.iter().find(|known| known.name == name)?;
            let note = option
                .owner
                .map_or_else(|| format!("the local option {}", quoted(name)), owned);
            let finding = option.site.finding(&spelling_mark(role)).note(note);
            Some((option.owner.map(str::to_owned), Holder::Local, finding))
        });
    }
    for (index, entry) in attached.iter().enumerate() {
        let site = input_site(command, path, entry.input);
        let note = declarer_note(entry.identity);
        let earlier = &attached[..index];
        // A plugin's own repeated name comes first, because no rename resolves it.
        if let Some((name, clause, held)) =
            repeated_declaration(entry, earlier, command, path, globals)
        {
            return Err(own_name_taken(
                entry.identity,
                &format!("attaches option {} to {subject}", quoted(&name)),
                clause,
                &site,
                held,
            ));
        }
        if let Some(collision) = collision_of(entry, earlier, command, path)
            .or_else(|| authored_collision(entry, command, path, globals, &authored))
        {
            let argument = entry.input.is_argument();
            let correction = collision.correction(argument);
            return Err(DeclarationError::new(
                collision_rule(argument, collision.argument),
                DiagnosticParts::new(format!(
                    "Plugin {} declares {} on {subject}, which is already declared as {}.",
                    quoted(entry.identity),
                    entry.phrase(),
                    collision.clause
                ))
                .finding(site.named(Some(&note)))
                .finding(collision.held)
                .correction(correction),
            ));
        }
        let InputDeclaration::Option(option) = entry.input else {
            continue;
        };
        let own = [option.scoped(site.clone())];
        let compiled = table::compile(&own, &subject)?;
        for (spelling, spelled) in &compiled {
            if let Some(used) = claimed.iter().find(|known| &known.spelling == spelling) {
                let parts = DiagnosticParts::new(format!(
                    "Plugin {} declares {} with spelling {} on {subject}, which {} already uses.",
                    quoted(entry.identity),
                    entry.phrase(),
                    quoted(spelling),
                    quoted(&used.form)
                ))
                .finding(
                    site.finding(&spelling_mark(spelled.role))
                        .note(note.clone()),
                )
                .finding(used.finding.clone());
                let holder = entry.holder_of(used.owner.as_deref(), used.application);
                return Err(DeclarationError::new(
                    rules::SPELLING_TAKEN,
                    parts.correction(holder.respell_correction()),
                ));
            }
        }
        claim_spellings(&mut claimed, &compiled, |_, role| {
            Some((
                Some(entry.identity.to_owned()),
                Holder::Plugin,
                site.finding(&spelling_mark(role)).note(note.clone()),
            ))
        });
    }
    Ok(())
}

/// A collision with an input an earlier hook declared on the Command.
fn collision_of(
    entry: &Attached<'_>,
    earlier: &[Attached<'_>],
    command: &CommandDeclaration,
    path: &[String],
) -> Option<Collision> {
    let name = entry.input.name();
    let mut under = earlier.iter().filter(|known| known.input.name() == name);
    let first = under.next()?;
    let held = if first.input.is_argument() {
        under
            .find(|known| !known.input.is_argument())
            .unwrap_or(first)
    } else {
        first
    };
    let argument = held.input.is_argument();
    let kind = if argument { "argument" } else { "option" };
    let clause = plugin_clause(
        held.identity,
        held.input.declared(),
        name,
        format!("an {kind} plugin {} attached", quoted(held.identity)),
    );
    Some(Collision {
        clause,
        argument,
        holder: entry.holder_of(Some(held.identity), Holder::Plugin),
        held: input_site(command, path, held.input).named(Some(&declarer_note(held.identity))),
    })
}

/// A collision with what the Command's author, the global table, or another plugin's options hold:
/// a local option, then a global or plugin option, then an argument.
fn authored_collision(
    entry: &Attached<'_>,
    command: &CommandDeclaration,
    path: &[String],
    globals: &GlobalTable,
    authored: &[&InputDeclaration],
) -> Option<Collision> {
    let name = entry.input.name();
    let named = |argument: bool| {
        authored
            .iter()
            .copied()
            .find(|held| held.is_argument() == argument && held.name() == name)
    };
    let owned = |identity: &str, declared: &str| {
        plugin_clause(
            identity,
            declared,
            name,
            format!("an option of plugin {}", quoted(identity)),
        )
    };
    if let Some(local) = named(false) {
        let owner = local
            .contributor()
            .map(|contributor| &*contributor.identity);
        let site = input_site(command, path, local);
        return Some(Collision {
            clause: owner.map_or_else(
                || "a local option".to_owned(),
                |identity| owned(identity, local.declared()),
            ),
            argument: false,
            holder: entry.holder_of(owner, Holder::Local),
            held: match owner {
                Some(identity) => site.named(Some(&declarer_note(identity))),
                None => site.named(Some("the local option")),
            },
        });
    }
    if let Some(global) = globals.entry(name) {
        let owner = global.owner.plugin();
        return Some(Collision {
            clause: owner.map_or_else(
                || "a global option".to_owned(),
                |identity| owned(identity, &global.declared),
            ),
            argument: false,
            holder: entry.holder_of(owner, Holder::Global),
            held: match owner {
                Some(identity) => global
                    .site
                    .named(Some(&format!("an option of plugin {}", quoted(identity)))),
                None => global.site.named(Some("the global option")),
            },
        });
    }
    let argument = named(true)?;
    Some(Collision {
        clause: "an argument".to_owned(),
        argument: true,
        holder: Holder::Argument,
        held: input_site(command, path, argument).named(Some("the argument")),
    })
}

/// The rules a hook's inputs meet with the Command's own once every hook has run: one stdin target,
/// the argument order, and the Command's options against the global
/// table, each variable bound once included.
fn check_hooked_command(
    command: &CommandDeclaration,
    path: &[String],
    globals: &GlobalTable,
) -> Result<(), DeclarationError> {
    command.check_stdin_claims(path, None)?;
    let subject = command_subject(command.name.as_deref());
    let arguments: Vec<_> = command.arguments().collect();
    let mut variadic = None;
    for pair in arguments.windows(2) {
        let [previous, next] = pair else {
            continue;
        };
        if previous.decl.variadic() {
            variadic = Some(*previous);
        }
        command.check_slot_order(
            previous,
            variadic,
            (&next.name, &next.decl, &command.argument_site(path, next)),
            path,
        )?;
    }
    check_local_options(&command.scope_options(path), globals, &subject).map(|_| ())
}

/// Every installed plugin's `on_graph_built` judgment of one built graph, in installation order.
/// Each judgment is handed to `fault`, which ends the build for a run and `inspect()` by returning
/// it and keeps it for `check()` by returning `Ok`, so every hook runs there.
pub(crate) fn judge_graph(
    graph: &CommandGraph,
    plugins: &[Arc<PluginState>],
    fault: &mut dyn FnMut(DeclarationError) -> Result<(), DeclarationError>,
) -> Result<(), DeclarationError> {
    for plugin in plugins {
        let Some(hook) = &plugin.on_graph_built else {
            continue;
        };
        if let Err(error) = hook(graph) {
            let judged = error
                .into_declaration()
                .unwrap_or_else(|error| broken_graph_hook(&plugin.identity, error));
            fault(judged)?;
        }
    }
    Ok(())
}

/// The fault a graph hook that returned an error other than a `DeclarationError` is.
fn broken_graph_hook(identity: &str, error: Error) -> DeclarationError {
    DeclarationError::new(
        rules::BROKEN_GRAPH_HOOK,
        DiagnosticParts::new(format!(
            "Plugin {} failed in onGraphBuilt: {}",
            quoted(identity),
            as_sentence(&reason_of(&error))
        ))
        .finding(
            Finding::new(
                format!("{}.on_graph_built", plugin_receiver(identity)),
                vec![Literal::Opaque],
            )
            .mark("0"),
        )
        .correction(
            "Return Ok(()) from on_graph_built, and return a DeclarationError as its Err only to reject the graph.",
        ),
    )
    .with_cause(error)
}
