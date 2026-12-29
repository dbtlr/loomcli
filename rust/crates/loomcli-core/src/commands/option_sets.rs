//! Reusable local options, admitted and applied through the Command's declaration rules.

use std::sync::Arc;

use crate::failures::DeclarationError;
use crate::inputs::option_edits::{SET_RECEIVER, SET_SENTENCE, apply_edit, read_edits};
use crate::inputs::{OptionDecl, OptionEdits, groups::requirement_members, table::OptionOrigin};
use crate::inspection::{OptionGroup, OptionGroupKind};

use super::declaration::{CommandDeclaration, GlobalTable, OptionInput, raise};

/// A reusable collection of local options and groups. Apply it to each Command or root that
/// shares it with `options(&set)`. Each builder call consumes the set, and a clone can be
/// extended independently.
///
/// ```
/// use loomcli_core::{Command, Opt, OptionSet};
///
/// let output = OptionSet::new()
///     .option("json", Opt::boolean())
///     .option("yaml", Opt::boolean())
///     .exclusive(&["json", "yaml"]);
/// let _list = Command::new("list").options(&output);
/// let _show = Command::new("show").options(&output);
/// ```
///
/// `action()` closes the set application call.
///
/// ```compile_fail
/// use loomcli_core::{Command, OptionSet};
///
/// let _command = Command::new("list")
///     .action(|_| async {})
///     .options(&OptionSet::new());
/// ```
#[derive(Clone, Default)]
#[must_use]
pub struct OptionSet {
    declaration: Arc<CommandDeclaration>,
}

impl OptionSet {
    /// Starts with no options or groups.
    pub fn new() -> Self {
        Self::default()
    }

    /// Declares a local option, subject to the ordinary local option rules within the set.
    #[track_caller]
    pub fn option(mut self, name: &str, option: impl Into<OptionDecl>) -> Self {
        raise(Arc::make_mut(&mut self.declaration).declare_option_in(
            name,
            name,
            option.into(),
            &GlobalTable::default(),
            OptionOrigin::Set,
        ));
        self
    }

    /// Allows at most one of the named set members to claim the group.
    #[track_caller]
    pub fn exclusive(self, names: &[&str]) -> Self {
        self.group(OptionGroupKind::Exclusive, names)
    }

    /// Requires at least one of the named set members to be supplied.
    #[track_caller]
    pub fn one_required(self, names: &[&str]) -> Self {
        self.group(OptionGroupKind::OneRequired, names)
    }

    /// Requires the named set members to be supplied together.
    #[track_caller]
    pub fn required_together(self, names: &[&str]) -> Self {
        self.group(OptionGroupKind::RequiredTogether, names)
    }

    /// Requires each member named in `needed` when `option` is supplied.
    #[track_caller]
    pub fn requires(self, option: &str, needed: &[&str]) -> Self {
        let names = requirement_members(option, needed);
        self.group(OptionGroupKind::Requires, &names)
    }

    #[track_caller]
    fn group(mut self, kind: OptionGroupKind, names: &[&str]) -> Self {
        raise(Arc::make_mut(&mut self.declaration).declare_group_in(
            kind,
            names,
            CommandDeclaration::public_member,
            true,
        ));
        self
    }

    /// This set with options edited: another name, another short spelling, or other aliases, each
    /// edit keyed by the name `option()` declared the option under, whatever earlier edits named
    /// it. The option keeps its other settings, the set's groups follow it, and a name or a letter
    /// it gives up is free for another option of a Command. Within the set
    /// the old name stays the option's key, so `option()` declares no second option under it.
    ///
    /// Every edit of one call applies at once, so two options can swap names or letters. A name
    /// two options would share is `option-declared-twice`, a spelling two options are left with is
    /// `spelling-taken`, a short-only option left without its letter or with an alias is
    /// `option-edit-spelling`, and an edit of an option the set never declared is
    /// `option-edit-unmatched`, each a fault at this call.
    ///
    /// ```
    /// use loomcli_core::{Application, Command, Context, Opt, OptionSet};
    ///
    /// let stamp_options = OptionSet::new()
    ///     .option("stamp", Opt::string())
    ///     .option("log-group", Opt::string())
    ///     .requires("log-group", &["stamp"]);
    /// let labels = stamp_options.with_options(|edits| {
    ///     edits.named("stamp").rename("label");
    /// });
    ///
    /// let list = Command::new("list")
    ///     .options(&labels)
    ///     .action(|ctx: Context| async move {
    ///         let label: Option<String> = ctx.option("label")?;
    ///         ctx.out.print(&label.unwrap_or_default()).await
    ///     });
    /// let graph = Application::new("notes").command(list).inspect().unwrap();
    /// let list = graph.command(&["list"]).unwrap();
    /// assert_eq!(list.options[0].name(), "label");
    /// ```
    #[track_caller]
    pub fn with_options(&self, edit: impl FnOnce(&mut OptionEdits)) -> Self {
        let mut edits = OptionEdits::default();
        edit(&mut edits);
        self.edited(edits)
    }

    /// The set with these edits applied, or a panic with their fault at the caller's line.
    #[track_caller]
    pub(crate) fn edited(&self, edits: OptionEdits) -> Self {
        raise(self.renamed(edits))
    }

    /// Declares each option again under its new name, so every rule about names and spellings
    /// judges the set the edits leave.
    fn renamed(&self, edits: OptionEdits) -> Result<Self, DeclarationError> {
        let edits = read_edits(SET_RECEIVER, edits)?;
        if let Some(edit) = edits.iter().find(|edit| !self.declares(&edit.declared)) {
            return Err(edit.unmatched(
                SET_RECEIVER,
                SET_SENTENCE,
                "which it does not declare",
                "Name an option the set declares, or remove the edit.",
            ));
        }
        let mut declaration = CommandDeclaration::default();
        let mut moved: Vec<(&str, String)> = Vec::new();
        for option in self.declaration.options() {
            let mut decl = option.decl.clone();
            let name = apply_edit(&edits, None, &option.declared, &option.name, &mut decl)?.name;
            declaration.declare_option_in(
                &option.declared,
                &name,
                decl,
                &GlobalTable::default(),
                OptionOrigin::Set,
            )?;
            moved.push((&option.name, name));
        }
        for group in &self.declaration.groups {
            let names: Vec<&str> = group.members().collect();
            declaration.declare_group_in(
                group.kind(),
                &names,
                |_, member| {
                    moved
                        .iter()
                        .find(|(name, _)| *name == member)
                        .map(|(_, name)| name.clone())
                },
                true,
            )?;
        }
        Ok(Self {
            declaration: Arc::new(declaration),
        })
    }

    /// Whether `option()` declared an option of this set under `declared`.
    pub(crate) fn declares(&self, declared: &str) -> bool {
        self.options().any(|option| option.declared == declared)
    }

    /// The set's options, in declaration order.
    pub(crate) fn options(&self) -> impl Iterator<Item = &OptionInput> {
        self.declaration.options()
    }

    /// The set's groups, in declaration order, over its options' names in the set.
    pub(crate) fn groups(&self) -> &[OptionGroup] {
        &self.declaration.groups
    }

    /// Applies the entries and then the groups, each in order, to one consuming builder.
    pub(crate) fn apply(
        &self,
        command: &mut CommandDeclaration,
        globals: &GlobalTable,
    ) -> Result<(), DeclarationError> {
        for option in self.declaration.options() {
            command.declare_option_in(
                &option.declared,
                &option.name,
                option.decl.clone(),
                globals,
                OptionOrigin::AppliedSet,
            )?;
        }
        for group in &self.declaration.groups {
            let names: Vec<&str> = group.members().collect();
            command.declare_group(group.kind(), &names)?;
        }
        Ok(())
    }
}
