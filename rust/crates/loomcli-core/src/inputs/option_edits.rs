//! Option edits: the changes a user of an option set or a plugin makes to its options, each keyed
//! by the option's declared name.

use crate::IntoList;
use crate::commands::OptionSet;
use crate::diagnostics::{DiagnosticParts, Finding, Literal, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::{mid_sentence, quoted};
use crate::inspection::OptionGroupKind;
use crate::plugins::extension::{
    DescriptorRegistry, ExtensionLayer, ExtensionSite, ExtensionSubject, validate_layer,
    values_literal,
};
use crate::plugins::plugin::plugin_receiver;
use crate::plugins::wording::plugin_sentence;
use crate::plugins::{ExtensionValue, OptionTarget};
use crate::support::is_declared_name;

use super::messages;
use super::table::{DECLARED_NAME_CORRECTION, option_name_fault};
use super::{GlobalInputs, NoInputs, OptionDecl, OptionSetInputs};

/// The receiver a finding prints for an option set's own call.
pub(crate) const SET_RECEIVER: &str = "OptionSet::new()";

/// How a sentence about an option set's edits opens.
pub(crate) const SET_SENTENCE: &str = "An option set";

/// The edit of one option. Each setter states one property and returns the edit, so calls chain.
/// A property no setter states stays as it was, and a later edit of a property replaces it.
/// [`extend`](Self::extend) adds to what was there, and [`disable`](Self::disable) removes the
/// option.
///
/// ```
/// use loomcli_core::{Application, Command, Context, Opt, OptionSet};
///
/// let limits = OptionSet::new()
///     .option("min-bytes", Opt::string().short('m').aliases(["minimum"]));
/// let edited = limits.with_options(|edits| {
///     edits
///         .named("min-bytes")
///         .rename("least")
///         .short('l')
///         .aliases(Vec::<String>::new())
///         .visible_aliases(["floor"]);
/// });
///
/// let list = Command::new("list")
///     .options(&edited)
///     .action(|_: Context| async { Ok(()) });
/// let graph = Application::new("notes").command(list).inspect().unwrap();
/// let option = &graph.command(&["list"]).unwrap().options[0];
/// assert_eq!(option.long(), Some("--least"));
/// assert_eq!(option.short(), Some("-l"));
/// assert_eq!(option.visible_aliases(), ["floor"]);
/// ```
///
/// See also [`OptionSet::with_options`] and [`Plugin::with_options`](crate::Plugin::with_options).
#[derive(Clone, Debug, Default)]
pub struct OptionEdit {
    cli: Option<bool>,
    name: Option<String>,
    /// The short spelling: a letter, or `None` to remove it.
    short: Option<Option<char>>,
    aliases: Option<Vec<String>>,
    visible_aliases: Option<Vec<String>>,
    /// The values one `with_options` call adds.
    extensions: Option<Vec<ExtensionValue<OptionTarget>>>,
    /// Whether the edit removes the option. A property stated beside it came after the removal.
    removed: bool,
}

impl OptionEdit {
    /// Disables or restores CLI spellings without changing the public key or its host bindings.
    /// Restoring CLI input checks the configured spellings for collisions again.
    pub fn cli(&mut self, enabled: bool) -> &mut Self {
        self.cli = Some(enabled);
        self
    }

    /// Gives the option another name, `output` for the spelling `--output`. The old name keeps no
    /// spelling, and a later rename of the same option replaces this one.
    pub fn rename(&mut self, name: impl Into<String>) -> &mut Self {
        self.name = Some(name.into());
        self
    }

    /// Replaces the short spelling with `letter`, one ASCII letter, or adds one to an option that
    /// has none. The name and the aliases stay. Another character is the `option-config` fault of
    /// [`Opt::short`](crate::Opt), raised where the edit is judged. An option marked for color, the
    /// background, or plain output takes no letter.
    ///
    /// ```
    /// # use loomcli_core::{Opt, OptionSet};
    /// let stamp = OptionSet::new().option("stamp", Opt::string().short('s'));
    /// let _moved = stamp.with_options(|edits| { edits.named("stamp").short('t'); });
    /// ```
    pub fn short(&mut self, letter: char) -> &mut Self {
        self.short = Some(Some(letter));
        self
    }

    /// Removes the short spelling, and changes nothing on an option without one. Of this and
    /// [`short`](Self::short), the later call wins. A short-only option cannot lose its letter.
    ///
    /// ```
    /// # use loomcli_core::{Opt, OptionSet};
    /// let stamp = OptionSet::new().option("stamp", Opt::string().short('s'));
    /// let _long = stamp.with_options(|edits| { edits.named("stamp").remove_short(); });
    /// ```
    pub fn remove_short(&mut self) -> &mut Self {
        self.short = Some(None);
        self
    }

    /// Replaces the unadvertised aliases, as [`aliases`](crate::Opt) of a builder declares them,
    /// and leaves the visible ones. An empty list clears its own.
    ///
    /// ```
    /// # use loomcli_core::{Opt, OptionSet};
    /// let stamp = OptionSet::new().option("stamp", Opt::string());
    /// let _aliased = stamp.with_options(|edits| { edits.named("stamp").aliases(["mark"]); });
    /// ```
    pub fn aliases(&mut self, aliases: impl IntoIterator<Item = impl Into<String>>) -> &mut Self {
        self.aliases = Some(aliases.into_iter().map(Into::into).collect());
        self
    }

    /// Replaces the advertised aliases, and leaves the unadvertised ones. A name both lists hold is
    /// visible. An empty list clears its own.
    ///
    /// ```
    /// # use loomcli_core::{Opt, OptionSet};
    /// let stamp = OptionSet::new().option("stamp", Opt::string());
    /// let _shown = stamp.with_options(|edits| {
    ///     edits.named("stamp").visible_aliases(["mark"]);
    /// });
    /// ```
    pub fn visible_aliases(
        &mut self,
        aliases: impl IntoIterator<Item = impl Into<String>>,
    ) -> &mut Self {
        self.visible_aliases = Some(aliases.into_iter().map(Into::into).collect());
        self
    }

    /// Adds extension values to the option, such as a help placeholder, as one layer over the values
    /// it has. A later layer replaces an ordinary extension's value whole, and a
    /// [collecting](crate::Extension::collecting) extension keeps every layer's. Each
    /// `with_options` call that states values adds one layer, and a second `extend` in one closure
    /// replaces the first, as [`extend`](crate::Opt) of a builder does. A value its descriptor
    /// rejects is the `invalid-extension-value` fault of the `with_options` call.
    ///
    /// ```
    /// use loomcli_core::{
    ///     Application, Command, Context, Extension, Opt, OptionSet, OptionTarget, read_extension,
    /// };
    ///
    /// const HINT: Extension<OptionTarget, String> = Extension::new("@acme/hint");
    ///
    /// let stamp = OptionSet::new().option("stamp", Opt::string());
    /// let hinted = stamp.with_options(|edits| {
    ///     edits.named("stamp").extend([HINT.value("one word".to_owned())]);
    /// });
    ///
    /// let list = Command::new("list")
    ///     .options(&hinted)
    ///     .action(|_: Context| async { Ok(()) });
    /// let graph = Application::new("notes").command(list).inspect().unwrap();
    /// let option = &graph.command(&["list"]).unwrap().options[0];
    /// assert_eq!(read_extension(option, &HINT).unwrap().as_deref(), Some("one word"));
    /// ```
    pub fn extend(&mut self, values: impl IntoList<ExtensionValue<OptionTarget>>) -> &mut Self {
        self.extensions = Some(values.into_list());
        self
    }

    /// Removes the option. Nothing can supply it any more, and its name, spellings, environment
    /// variables, configuration binding, stdin claim, and mark are free for another option. Removal
    /// is final on the value `with_options` returns and on every value derived from it: removing the
    /// option again changes nothing, and any other edit of it is the `option-already-removed` fault.
    /// To keep the option for the host alone, use [`cli(false)`](Self::cli).
    ///
    /// An option removed from a set is no longer in the set. An option an application removes from a
    /// plugin reads as an omitted one in the plugin's own code. A group the option is in reduces to
    /// the members left, and removing an option that is required, or that a group still needs, is the
    /// `option-still-needed` fault.
    ///
    /// The call returns nothing, so no setter chains after it. In one closure it replaces every
    /// property stated before it, and a property stated after it is the `option-already-removed`
    /// fault of the `with_options` call.
    ///
    /// ```
    /// use loomcli_core::{Application, Command, Context, Opt, OptionSet};
    ///
    /// let paging = OptionSet::new()
    ///     .option("limit", Opt::string())
    ///     .option("offset", Opt::string())
    ///     .requires("offset", &["limit"]);
    /// let limit = paging.with_options(|edits| edits.named("offset").disable());
    ///
    /// let list = Command::new("list")
    ///     .options(&limit)
    ///     .action(|_: Context| async { Ok(()) });
    /// let graph = Application::new("notes").command(list).inspect().unwrap();
    /// let list = graph.command(&["list"]).unwrap();
    /// assert_eq!(list.options.len(), 1);
    /// assert!(list.option_groups.is_empty());
    /// ```
    pub fn disable(&mut self) {
        if !self.removed {
            *self = Self {
                removed: true,
                ..Self::default()
            };
        }
    }

    fn is_empty(&self) -> bool {
        !self.removed && !self.states()
    }

    /// Whether the edit states a property of the option.
    fn states(&self) -> bool {
        self.name.is_some() || self.extensions.is_some() || self.respells()
    }

    /// Whether the edit changes any of the spellings a declaration accepts.
    fn respells(&self) -> bool {
        self.cli.is_some()
            || self.short.is_some()
            || self.aliases.is_some()
            || self.visible_aliases.is_some()
    }

    /// Takes each property `later` states, or its removal, which replaces them all.
    fn merge(&mut self, later: Self) {
        if later.removed {
            *self = later;
            return;
        }
        self.name = later.name.or_else(|| self.name.take());
        self.cli = later.cli.or(self.cli);
        self.short = later.short.or(self.short);
        self.aliases = later.aliases.or_else(|| self.aliases.take());
        self.visible_aliases = later
            .visible_aliases
            .or_else(|| self.visible_aliases.take());
        self.extensions = later.extensions.or_else(|| self.extensions.take());
    }
}

/// The edits one `with_options` call makes, by declared name. They apply at once, so two options
/// can swap names or short letters.
#[derive(Clone, Debug, Default)]
pub struct OptionEdits {
    entries: Vec<(String, OptionEdit)>,
}

impl OptionEdits {
    /// The edit of the option declared as `declared`: the name its set or its plugin gives it in
    /// code, whatever an earlier edit named it.
    pub fn named(&mut self, declared: &str) -> &mut OptionEdit {
        let index = self
            .entries
            .iter()
            .position(|(known, _)| known == declared)
            .unwrap_or_else(|| {
                self.entries
                    .push((declared.to_owned(), OptionEdit::default()));
                self.entries.len() - 1
            });
        &mut self.entries[index].1
    }

    /// These edits, then `others`, which name other options.
    fn and(mut self, others: Self) -> Self {
        self.entries.extend(others.entries);
        self
    }

    /// The edits that state a property, in the order the options were first named.
    fn stated(self) -> Vec<DeclaredEdit> {
        self.entries
            .into_iter()
            .filter(|(_, edit)| !edit.is_empty())
            .map(|(declared, edit)| DeclaredEdit {
                declared,
                edit,
                layers: Vec::new(),
            })
            .collect()
    }
}

/// What a `with_options` closure edits: [`OptionEdits`], the editor `#[derive(Inputs)]` writes for
/// a struct of global options or one marked `#[inputs(option_set)]`, or [`PluginEdits`] over both.
pub trait OptionEditor: Default {
    /// The edit of the option declared as `declared` that the editor has a field for, or `None`.
    fn field(&mut self, declared: &str) -> Option<&mut OptionEdit>;

    /// The edits the closure made.
    fn into_edits(self) -> OptionEdits;
}

impl OptionEditor for OptionEdits {
    fn field(&mut self, _declared: &str) -> Option<&mut OptionEdit> {
        None
    }

    fn into_edits(self) -> OptionEdits {
        self
    }
}

/// The editor of a plugin whose type names both global options and a local option set. Each has its
/// own part, so two structs that share a field name stay apart.
#[derive(Clone, Debug, Default)]
pub struct PluginEdits<G, L> {
    /// The edits of the global options, one field per option.
    pub globals: G,
    /// The edits of the local option set, one field per option.
    pub locals: L,
    others: OptionEdits,
}

impl<G: OptionEditor, L: OptionEditor> PluginEdits<G, L> {
    /// The edit of the option the plugin declares as `declared`: the field of that name in either
    /// part, or an option a hook attaches or one of the plugin's Commands declares.
    pub fn named(&mut self, declared: &str) -> &mut OptionEdit {
        let Self {
            globals,
            locals,
            others,
        } = self;
        globals
            .field(declared)
            .or_else(|| locals.field(declared))
            .unwrap_or_else(|| others.named(declared))
    }
}

impl<G: OptionEditor, L: OptionEditor> OptionEditor for PluginEdits<G, L> {
    fn field(&mut self, declared: &str) -> Option<&mut OptionEdit> {
        self.globals
            .field(declared)
            .or_else(|| self.locals.field(declared))
    }

    fn into_edits(self) -> OptionEdits {
        self.globals
            .into_edits()
            .and(self.locals.into_edits())
            .and(self.others)
    }
}

/// Global options a plugin's [`with_options`](crate::Plugin::with_options) can edit by field.
/// `#[derive(Inputs)]` implements it for every struct that implements [`GlobalInputs`].
///
/// A struct that implements `GlobalInputs` by hand compiles without it. Its plugin takes edits
/// through [`WithOptions`](crate::WithOptions), or implements this with [`OptionEdits`] as the
/// editor, which has `named(declared_name)` and no fields.
#[diagnostic::on_unimplemented(
    message = "`{Self}` has no editor for its global options",
    note = "import loomcli_core::WithOptions to edit by declared name, or implement EditGlobals with OptionEdits as its Editor"
)]
pub trait EditGlobals: GlobalInputs {
    /// One field per option, named as the struct's fields are.
    type Editor: OptionEditor;
}

impl EditGlobals for NoInputs {
    type Editor = OptionEdits;
}

/// A typed option set whose options can be edited by field. `#[derive(Inputs)]` implements it for
/// a struct marked `#[inputs(option_set)]`, with an editor that has one [`OptionEdit`] field per
/// option and `named(declared_name)`, as [`OptionEdits::named`].
///
/// ```
/// use loomcli_core::{EditOptions, Inputs, OptionSet};
///
/// #[derive(Inputs)]
/// #[inputs(option_set)]
/// struct StampOptions {
///     /// Label this run.
///     #[option]
///     stamp: Option<String>,
/// }
///
/// let labels: OptionSet = StampOptions::with_options(|edits| {
///     edits.stamp.rename("label");
/// });
/// ```
///
/// A misspelled field does not compile.
///
/// ```compile_fail,E0609
/// use loomcli_core::{EditOptions, Inputs};
///
/// #[derive(Inputs)]
/// #[inputs(option_set)]
/// struct StampOptions {
///     #[option]
///     stamp: Option<String>,
/// }
///
/// let _labels = StampOptions::with_options(|edits| { edits.stmap.rename("label"); });
/// ```
#[diagnostic::on_unimplemented(
    message = "`{Self}` is not a typed option set",
    note = "derive Inputs with #[inputs(option_set)] on a struct of local options"
)]
pub trait EditOptions: OptionSetInputs {
    /// One field per option, named as the struct's fields are.
    type Editor: OptionEditor;

    /// This struct's option set with the closure's edits applied, under the rules
    /// [`OptionSet::with_options`] states. The struct's own fields still read the declared names,
    /// so an action reads a renamed option by its public name.
    #[track_caller]
    fn with_options(edit: impl FnOnce(&mut Self::Editor)) -> OptionSet {
        let mut editor = Self::Editor::default();
        edit(&mut editor);
        Self::option_set().edited(editor.into_edits())
    }
}

/// The edit of one option, by the name the option is declared under.
#[derive(Clone, Debug)]
pub(crate) struct DeclaredEdit {
    pub(crate) declared: String,
    edit: OptionEdit,
    /// The validated extension values, one layer for each call that stated some.
    layers: Vec<ExtensionLayer>,
}

/// Whose edits a fault is about: the value `with_options` was called on.
pub(crate) struct EditOwner {
    pub(crate) receiver: String,
    pub(crate) subject: String,
}

impl EditOwner {
    pub(crate) fn plugin(identity: &str) -> Self {
        Self {
            receiver: plugin_receiver(identity),
            subject: plugin_sentence(identity),
        }
    }

    pub(crate) fn set() -> Self {
        Self {
            receiver: SET_RECEIVER.to_owned(),
            subject: SET_SENTENCE.to_owned(),
        }
    }

    /// How a fault about an extension value an edit states names the option.
    fn extension_subject(&self, declared: &str) -> ExtensionSubject {
        let sentence = format!("{} option {}", self.subject, quoted(declared));
        ExtensionSubject {
            phrase: format!("on {}", mid_sentence(&sentence)),
            sentence,
        }
    }
}

impl DeclaredEdit {
    /// The call that makes this edit, with each property it states.
    fn literal(&self) -> Literal {
        let OptionEdit {
            cli,
            name,
            short,
            aliases,
            visible_aliases,
            extensions,
            removed,
        } = &self.edit;
        let mut call =
            Literal::builder("|edits| edits").call("named", vec![self.declared.as_str().into()]);
        if *removed {
            call = call.call("disable", Vec::new());
        }
        if let Some(name) = name {
            call = call.call("rename", vec![name.as_str().into()]);
        }
        if let Some(enabled) = cli {
            call = call.call("cli", vec![Literal::Bool(*enabled)]);
        }
        match short {
            Some(Some(letter)) => call = call.call("short", vec![(*letter).into()]),
            Some(None) => call = call.call("remove_short", Vec::new()),
            None => {}
        }
        if let Some(aliases) = aliases {
            call = call.call("aliases", vec![Literal::from(aliases.clone())]);
        }
        if let Some(aliases) = visible_aliases {
            call = call.call("visible_aliases", vec![Literal::from(aliases.clone())]);
        }
        if let Some(values) = extensions {
            call = call.call("extend", vec![values_literal(values.len())]);
        }
        call
    }

    /// Whether the edit removes its option.
    pub(crate) fn removes(&self) -> bool {
        self.edit.removed
    }

    /// The finding for this edit on the `with_options` call of `receiver`, marking `mark`.
    fn finding(&self, receiver: &str, mark: &str) -> Finding {
        Finding::new(format!("{receiver}.with_options"), vec![self.literal()]).mark(mark)
    }

    /// The fault of this edit when `receiver` has no option of its declared name.
    pub(crate) fn unmatched(
        &self,
        receiver: &str,
        subject: &str,
        clause: &str,
        correction: &str,
    ) -> DeclarationError {
        DeclarationError::new(
            rules::OPTION_EDIT_UNMATCHED,
            DiagnosticParts::new(format!(
                "{subject} has an edit for option {}, {clause}.",
                quoted(&self.declared)
            ))
            .finding(self.finding(receiver, "0.named.0"))
            .correction(correction),
        )
    }

    /// The fault of this edit when an earlier one removed its option.
    pub(crate) fn already_removed(&self, owner: &EditOwner) -> DeclarationError {
        DeclarationError::new(
            rules::OPTION_ALREADY_REMOVED,
            DiagnosticParts::new(format!(
                "{} has an edit for option {}, which an earlier edit removed.",
                owner.subject,
                quoted(&self.declared)
            ))
            .finding(self.finding(&owner.receiver, "0.named.0"))
            .correction("Remove this edit, or derive from the value before the removal."),
        )
    }

    /// The fault of a removal that `command`, a Command's sentence subject, cannot do without, or a
    /// set when there is none. `group` is the group that still needs the option, and a required
    /// option has none.
    pub(crate) fn still_needed(
        &self,
        owner: &EditOwner,
        command: Option<&str>,
        group: Option<OptionGroupKind>,
    ) -> DeclarationError {
        let (clause, correction) = match (group, command) {
            (Some(kind), Some(command)) => (
                format!("which a {} group of {command} still needs", kind.word()),
                GROUP_CORRECTION,
            ),
            (Some(kind), None) => (
                format!("which a {} group still needs", kind.word()),
                GROUP_CORRECTION,
            ),
            (None, Some(command)) => (format!("which {command} requires"), REQUIRED_CORRECTION),
            (None, None) => ("which is required".to_owned(), REQUIRED_CORRECTION),
        };
        DeclarationError::new(
            rules::OPTION_STILL_NEEDED,
            DiagnosticParts::new(format!(
                "{} has an edit that removes option {}, {clause}.",
                owner.subject,
                quoted(&self.declared)
            ))
            .finding(self.finding(&owner.receiver, "0.disable"))
            .correction(correction),
        )
    }

    /// Writes the stated spellings into `decl`, as the builder's own setters would.
    fn respell(&self, decl: &mut OptionDecl) {
        let facts = decl.facts_mut();
        if let Some(enabled) = self.edit.cli {
            facts.set_cli(enabled);
        }
        match self.edit.short {
            Some(Some(letter)) => {
                facts.short = Some(letter);
                facts.called("short", vec![letter.into()]);
            }
            Some(None) => {
                facts.short = None;
                facts.chain.retain(|(setter, _)| *setter != "short");
            }
            None => {}
        }
        if let Some(aliases) = &self.edit.aliases {
            facts.aliases.clone_from(aliases);
            facts.called("aliases", vec![Literal::from(aliases.clone())]);
        }
        if let Some(aliases) = &self.edit.visible_aliases {
            facts.visible_aliases.clone_from(aliases);
            facts.called("visible_aliases", vec![Literal::from(aliases.clone())]);
        }
    }

    /// Rejects an edit that `decl`, as edited, cannot take: the `option-edit-spelling` fault. A
    /// short-only option keeps its letter and takes no alias, and an option core reads from argv
    /// before it parses takes no letter.
    fn check_fits(&self, plugin: Option<&str>, decl: &OptionDecl) -> Result<(), DeclarationError> {
        let facts = decl.facts();
        let (receiver, subject) = match plugin {
            Some(identity) => (plugin_receiver(identity), plugin_sentence(identity)),
            None => (SET_RECEIVER.to_owned(), SET_SENTENCE.to_owned()),
        };
        let fault = |reason: &str, mark: &str, correction: &str| {
            Err(DeclarationError::new(
                rules::OPTION_EDIT_SPELLING,
                DiagnosticParts::new(format!(
                    "{subject} has an edit for option {} that {reason}.",
                    quoted(&self.declared)
                ))
                .finding(self.finding(&receiver, mark))
                .correction(correction),
            ))
        };
        if facts.short_only {
            if self.edit.short == Some(None) {
                return fault(
                    "removes its short spelling, the only spelling it has",
                    "0.remove_short",
                    "Give the option another letter, or leave out remove_short().",
                );
            }
            let lists = [
                (&self.edit.aliases, "0.aliases.0"),
                (&self.edit.visible_aliases, "0.visible_aliases.0"),
            ];
            let stated = lists
                .into_iter()
                .find(|(list, _)| list.as_ref().is_some_and(|list| !list.is_empty()));
            if let Some((_, mark)) = stated {
                return fault(
                    "gives it an alias, which an option without a long spelling does not take",
                    mark,
                    "Remove the aliases from the edit.",
                );
            }
        }
        if decl.argv_mark().is_some() && matches!(self.edit.short, Some(Some(_))) {
            return fault(
                "gives it a short spelling, which an option core reads before parsing does not take",
                "0.short.0",
                "Leave out short() from the edit.",
            );
        }
        Ok(())
    }
}

/// The fix for a removal of a required option.
const REQUIRED_CORRECTION: &str = "Keep the option, or turn off its CLI input and bind a source.";

/// The fix for a removal an option group cannot take.
const GROUP_CORRECTION: &str =
    "Remove every option of the group that depends on it, or keep the option.";

/// What the edits of one option left of a declaration: its public name, and, when they replaced a
/// spelling, the short letter it had before.
pub(crate) struct Edited {
    pub(crate) name: String,
    pub(crate) respelled: Option<Option<char>>,
    /// Each name and alias the option had and the edits left out. Disabling CLI input removes all
    /// of them from the option table.
    pub(crate) taken: Vec<String>,
    /// Whether the edit removed the option, whose `name` is then the one it had.
    pub(crate) removed: bool,
    /// The layers of extension values the edits added, which `decl` holds too.
    pub(crate) layers: Vec<ExtensionLayer>,
}

/// Every name an option's long spellings come from: its own and its aliases'.
pub(crate) fn long_names(name: &str, decl: &OptionDecl) -> Vec<String> {
    let facts = decl.facts();
    std::iter::once(name)
        .chain(facts.aliases.iter().map(AsRef::as_ref))
        .chain(facts.visible_aliases.iter().map(AsRef::as_ref))
        .map(str::to_owned)
        .collect()
}

/// Applies the edit `edits` hold for the option declared as `declared`, which comes with `name` and
/// `decl`. `plugin` is the plugin the edits are for, or `None` for an option set's. The result
/// meets the ordinary option rules
/// where the caller declares it.
pub(crate) fn apply_edit(
    edits: &[DeclaredEdit],
    plugin: Option<&str>,
    declared: &str,
    name: &str,
    decl: &mut OptionDecl,
) -> Result<Edited, DeclarationError> {
    let Some(edit) = edits.iter().find(|edit| edit.declared == declared) else {
        return Ok(Edited {
            name: name.to_owned(),
            respelled: None,
            taken: Vec::new(),
            removed: false,
            layers: Vec::new(),
        });
    };
    let mut taken = long_names(name, decl);
    let letter = decl.facts().short;
    if edit.removes() {
        // The plugin's own code still reads the option as omitted, which touches no source: a
        // content option without CLI input reads no stdin.
        decl.facts_mut().no_cli = true;
        return Ok(Edited {
            name: name.to_owned(),
            respelled: Some(letter),
            taken,
            removed: true,
            layers: Vec::new(),
        });
    }
    decl.facts_mut().layers.extend(edit.layers.iter().cloned());
    let respelled = edit.edit.respells().then_some(letter);
    if respelled.is_some() {
        edit.respell(decl);
        edit.check_fits(plugin, decl)?;
    }
    let name = edit.edit.name.clone().unwrap_or_else(|| name.to_owned());
    if !decl.facts().no_cli {
        let kept = long_names(&name, decl);
        taken.retain(|had| !kept.contains(had));
    }
    Ok(Edited {
        name,
        respelled,
        taken,
        removed: false,
        layers: edit.layers.clone(),
    })
}

/// Takes the edits of one more `with_options` call into `held`, property by property. An edit of an
/// option `held` removes is a fault, unless it removes the option again.
pub(crate) fn merge_edits(
    owner: &EditOwner,
    held: &mut Vec<DeclaredEdit>,
    later: Vec<DeclaredEdit>,
) -> Result<(), DeclarationError> {
    for edit in later {
        match held
            .iter_mut()
            .find(|known| known.declared == edit.declared)
        {
            Some(known) if known.removes() => {
                if !edit.removes() {
                    return Err(edit.already_removed(owner));
                }
            }
            Some(known) => {
                known.layers.extend(edit.layers);
                known.edit.merge(edit.edit);
            }
            None => held.push(edit),
        }
    }
    Ok(())
}

/// The edits of one `with_options` call by `owner`, each name and alias a declared name and each
/// extension value valid. The values' descriptors join `registry`.
pub(crate) fn read_edits(
    owner: &EditOwner,
    edits: OptionEdits,
    registry: &mut DescriptorRegistry,
) -> Result<Vec<DeclaredEdit>, DeclarationError> {
    let receiver = owner.receiver.as_str();
    let mut read = Vec::new();
    merge_edits(owner, &mut read, edits.stated())?;
    for edit in &mut read {
        if edit.removes() && edit.edit.states() {
            return Err(edit.already_removed(owner));
        }
        if let Some(name) = &edit.edit.name
            && !is_declared_name(name)
        {
            return Err(option_name_fault(
                name,
                edit.finding(receiver, "0.rename.0"),
            ));
        }
        let lists = [
            ("aliases", &edit.edit.aliases),
            ("visible_aliases", &edit.edit.visible_aliases),
        ];
        for (setter, list) in lists {
            for (index, alias) in list.iter().flatten().enumerate() {
                if !is_declared_name(alias) {
                    let name = edit.edit.name.as_deref().unwrap_or(&edit.declared);
                    return Err(DeclarationError::new(
                        rules::DECLARED_NAME,
                        DiagnosticParts::new(messages::invalid_alias(name, alias).text())
                            .finding(edit.finding(receiver, &format!("0.{setter}.0.{index}")))
                            .correction(DECLARED_NAME_CORRECTION),
                    ));
                }
            }
        }
        if let Some(values) = &edit.edit.extensions {
            let site = ExtensionSite {
                call: edit.finding(receiver, "0.extend.0"),
                at: "0.extend.0".to_owned(),
            };
            let layer = validate_layer(
                values,
                registry,
                &site,
                &owner.extension_subject(&edit.declared),
            )?;
            edit.layers.push(layer);
        }
    }
    Ok(read)
}
