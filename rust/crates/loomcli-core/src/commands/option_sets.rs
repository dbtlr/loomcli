//! Reusable local options, admitted and applied through the Command's declaration rules.

use std::sync::Arc;

use crate::failures::DeclarationError;
use crate::inputs::groups::{requirement_members, without_removed};
use crate::inputs::option_edits::{EditOwner, SET_RECEIVER, SET_SENTENCE, apply_edit, read_edits};
use crate::inputs::{OptionDecl, OptionEdits, table::OptionOrigin};
use crate::inspection::OptionGroupKind;

use super::declaration::{CommandDeclaration, GlobalTable, OptionInput, SetRemoval, raise};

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

    /// This set with changes to option names, CLI input, short spellings, aliases, or extension
    /// values, or without an option an edit [removes](crate::OptionEdit::disable). Each
    /// edit is keyed by the name `option()` declared the option under, whatever earlier edits named
    /// it. The option keeps its other settings, the set's groups follow it, and a name or a letter
    /// it gives up is free for another option of a Command. Within the set
    /// the old name of a renamed option stays its key, so `option()` declares no second option
    /// under it.
    ///
    /// Every edit of one call applies at once, so two options can swap names or letters. A name
    /// two options would share is `option-declared-twice`, a spelling two options are left with is
    /// `spelling-taken`, a short-only option left without its letter or with an alias is
    /// `option-edit-spelling`, a removal the set's groups or the option's own requirement cannot do
    /// without is `option-still-needed`, any edit but another removal of a removed option is
    /// `option-already-removed`, and an edit of an option the set never declared is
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
        let owner = EditOwner::set();
        let mut descriptors = self.declaration.descriptors.clone();
        let edits = read_edits(&owner, edits, &mut descriptors)?;
        for edit in edits.iter().filter(|edit| !self.declares(&edit.declared)) {
            if !self.removed(&edit.declared) {
                return Err(edit.unmatched(
                    SET_RECEIVER,
                    SET_SENTENCE,
                    "which it does not declare",
                    "Name an option the set declares, or remove the edit.",
                ));
            }
            if !edit.removes() {
                return Err(edit.already_removed(&owner));
            }
        }
        let mut declaration = CommandDeclaration {
            descriptors,
            set_removals: self.declaration.set_removals.clone(),
            ..CommandDeclaration::default()
        };
        let mut moved: Vec<(&str, String)> = Vec::new();
        let mut removed = Vec::new();
        for option in self.declaration.options() {
            let mut decl = option.decl.clone();
            let edited = apply_edit(&edits, None, &option.declared, &option.name, &mut decl)?;
            if edited.removed {
                removed.push(option);
                continue;
            }
            declaration.declare_option_in(
                &option.declared,
                &edited.name,
                decl,
                &GlobalTable::default(),
                OptionOrigin::Set,
            )?;
            moved.push((&option.name, edited.name));
        }
        let fault = |option: &OptionInput, group| {
            edits
                .iter()
                .find(|edit| edit.declared == option.declared)
                .map_or(Ok(()), |edit| Err(edit.still_needed(&owner, None, group)))
        };
        if let Some(option) = removed
            .iter()
            .find(|option| option.decl.requires_presence())
        {
            fault(option, None)?;
        }
        let gone = |name: &str| removed.iter().find(|option| option.name == name);
        match without_removed(&self.declaration.groups, &|name| gone(name).is_some()) {
            Ok(mut groups) => {
                for group in &mut groups {
                    group.rename(|member| {
                        let (_, name) = moved.iter().find(|(name, _)| *name == member)?;
                        Some(name)
                    });
                }
                declaration.groups = groups;
            }
            Err(needs) => {
                if let Some(option) = gone(&needs.member) {
                    fault(option, Some(needs.kind))?;
                }
            }
        }
        declaration
            .set_removals
            .extend(removed.iter().map(|option| SetRemoval {
                declared: option.declared.clone(),
                contributor: None,
            }));
        Ok(Self {
            declaration: Arc::new(declaration),
        })
    }

    /// Whether an edit took the option `declared` from this set, or from one it applied.
    pub(crate) fn removed(&self, declared: &str) -> bool {
        self.declaration
            .set_removals
            .iter()
            .any(|removal| removal.declared == declared)
    }

    /// Whether `option()` declared an option of this set under `declared`.
    pub(crate) fn declares(&self, declared: &str) -> bool {
        self.options().any(|option| option.declared == declared)
    }

    /// The set's options, in declaration order.
    pub(crate) fn options(&self) -> impl Iterator<Item = &OptionInput> {
        self.declaration.options()
    }

    /// The declaration the set holds its options, groups, and removed keys in.
    pub(crate) fn declaration(&self) -> &CommandDeclaration {
        &self.declaration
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
        command.adopt_set(&self.declaration, |_| None, None);
        Ok(())
    }
}
