//! Option edits: the changes a user of an option set or a plugin makes to its options, each keyed
//! by the option's declared name.

use crate::commands::OptionSet;
use crate::diagnostics::{DiagnosticParts, Finding, Literal, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::quoted;

use super::table::option_name_fault;
use super::{GlobalInputs, NoInputs, OptionSetInputs};

/// The edit of one option.
#[derive(Clone, Debug, Default)]
pub struct OptionEdit {
    name: Option<String>,
}

impl OptionEdit {
    /// Gives the option another name, `output` for the spelling `--output`. The old name keeps no
    /// spelling, and a later rename of the same option replaces this one.
    pub fn rename(&mut self, name: impl Into<String>) -> &mut Self {
        self.name = Some(name.into());
        self
    }
}

/// The edits one `with_options` call makes, by declared name. They apply at once, so two options
/// can swap names.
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

    /// The renames, in the order the options were first named.
    fn renames(self) -> Vec<Rename> {
        self.entries
            .into_iter()
            .filter_map(|(declared, edit)| edit.name.map(|name| Rename { declared, name }))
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

/// A typed option set whose options can be renamed by field. `#[derive(Inputs)]` implements it for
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

/// One option's new name, by the name it is declared under.
#[derive(Clone, Debug)]
pub(crate) struct Rename {
    pub(crate) declared: String,
    pub(crate) name: String,
}

impl Rename {
    /// The finding for this rename on the `with_options` call of `receiver`, marking the declared
    /// name.
    pub(crate) fn finding(&self, receiver: &str) -> Finding {
        Finding::new(
            format!("{receiver}.with_options"),
            vec![
                Literal::builder("|edits| edits")
                    .call("named", vec![self.declared.as_str().into()])
                    .call("rename", vec![self.name.as_str().into()]),
            ],
        )
        .mark("0.named.0")
    }

    /// The fault of this rename when `receiver` has no option of its declared name.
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
            .finding(self.finding(receiver))
            .correction(correction),
        )
    }
}

/// The renames of one `with_options` call on `receiver`, each to a valid option name.
pub(crate) fn read_edits(
    receiver: &str,
    edits: OptionEdits,
) -> Result<Vec<Rename>, DeclarationError> {
    let renames = edits.renames();
    for rename in &renames {
        if !crate::support::is_declared_name(&rename.name) {
            let finding = rename.finding(receiver).mark("0.rename.0");
            return Err(option_name_fault(&rename.name, finding));
        }
    }
    Ok(renames)
}

/// The public name `renames` give the option declared as `declared`, or `name` when none does.
pub(crate) fn public_name<'a>(renames: &'a [Rename], declared: &str, name: &'a str) -> &'a str {
    renames
        .iter()
        .find(|rename| rename.declared == declared)
        .map_or(name, |rename| &rename.name)
}
