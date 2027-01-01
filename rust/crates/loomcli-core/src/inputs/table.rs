//! The spelling table of one option scope, and the declaration rules that compile it: names,
//! aliases, delimiters, keys, spellings, and environment variables.
//!
//! A scope is the options one table holds: one Command's local options, or the global options. The
//! table maps each accepted spelling to the option it binds, in the order the spellings were
//! declared, so `long`, `short`, and `negative` read back the way the reference's map reads them.

use crate::diagnostics::{DiagnosticParts, Finding, Literal, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::quoted;
use crate::plugins::wording::OptionPhrase;
use crate::support::is_declared_name;

use super::collisions::{Party, name_taken, spelling_taken};
use super::{OptionDecl, Polarity, messages, options::AliasList};

/// The correction every declared-name fault gives.
pub(crate) const DECLARED_NAME_CORRECTION: &str =
    "Use a nonempty name without a leading hyphen, whitespace, or \"=\".";

/// What one spelling is to the option it binds: the long spelling, the generated negative form, the
/// short spelling, or a long form of the alias at `index` in its declaration list.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    Long,
    Negative,
    Short,
    Alias { list: AliasList, index: usize },
}

/// How a spelling reads its value: the next word, an implied value, a Boolean's own value, or one
/// more count. The parser reads it; the class decides whether a held occurrence rebinds.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Form {
    Separate { multiple: bool },
    Arity { words: usize, multiple: bool },
    Implied { multiple: bool, implied: String },
    Boolean { value: bool },
    Count,
}

/// One spelling's entry: the option's declared name, its role, and its form.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Spelling {
    pub(crate) name: String,
    pub(crate) role: Role,
    pub(crate) form: Form,
    pub(crate) last_wins: bool,
}

/// A scope's spellings, in declaration order.
pub(crate) type Table = Vec<(String, Spelling)>;

/// The table's entry for `spelling`.
pub(crate) fn lookup<'a>(table: &'a Table, spelling: &str) -> Option<&'a Spelling> {
    table
        .iter()
        .find(|(known, _)| known == spelling)
        .map(|(_, entry)| entry)
}

/// The long, negative, and short spellings `name` holds in `table`, aliases aside.
pub(crate) fn spellings_of(table: &Table, name: &str) -> [Option<String>; 3] {
    let mut spellings: [Option<String>; 3] = [None, None, None];
    for (spelling, entry) in table {
        if entry.name != name {
            continue;
        }
        let slot = match entry.role {
            Role::Long => 0,
            Role::Negative => 1,
            Role::Short => 2,
            Role::Alias { .. } => continue,
        };
        spellings[slot] = Some(spelling.clone());
    }
    spellings
}

/// How the author declared a local option, for findings at any phase.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum OptionOrigin {
    #[default]
    Direct,
    /// An entry of a set, judged within it.
    Set,
    /// An entry of a set applied to the author's own Command.
    AppliedSet,
    /// An entry of a set a plugin attached.
    AttachedSet,
}

impl OptionOrigin {
    /// The call that applies a whole set to a Command, for an entry that came with one.
    fn applying_call(self) -> Option<&'static str> {
        match self {
            OptionOrigin::AppliedSet => Some("options"),
            OptionOrigin::AttachedSet => Some("attach_options"),
            OptionOrigin::Direct | OptionOrigin::Set => None,
        }
    }
}

/// Where one input's declaration sits in the author's code: the call, the Command's path, its name,
/// and the builder chain, with the subject a fault's sentence names it by.
#[derive(Clone, Debug)]
pub(crate) struct InputSite {
    pub(crate) call: &'static str,
    /// The value the call sits on when it is not a Command, such as `Plugin::new("@acme/log")`,
    /// which a finding prints before the call in place of the Command's receiver.
    pub(crate) receiver: Option<String>,
    pub(crate) path: Vec<String>,
    pub(crate) name: String,
    pub(crate) config: Literal,
    pub(crate) subject: String,
    pub(crate) origin: OptionOrigin,
}

impl InputSite {
    /// The finding that marks `mark` in the call's arguments.
    pub(crate) fn finding(&self, mark: &str) -> Finding {
        let arguments = vec![self.name.as_str().into(), self.config.clone()];
        let finding = if let Some(call) = self.origin.applying_call() {
            Finding::new(
                call,
                vec![Literal::builder("&OptionSet::new()").call("option", arguments)],
            )
            .path(self.path.clone())
        } else if self.origin == OptionOrigin::Set {
            Finding::new("OptionSet::new().option", arguments)
        } else if let Some(receiver) = &self.receiver {
            Finding::new(format!("{receiver}.{}", self.call), arguments)
        } else {
            Finding::new(self.call, arguments).path(self.path.clone())
        };
        finding.mark(self.mark_path(mark))
    }

    /// The path of a direct option call's argument inside the call that declared this entry.
    pub(crate) fn mark_path(&self, mark: &str) -> String {
        if self.origin.applying_call().is_some() {
            format!("0.option.{mark}")
        } else {
            mark.to_owned()
        }
    }

    /// The finding that marks the name, with a note.
    pub(crate) fn named(&self, note: Option<&str>) -> Finding {
        let finding = self.finding("0");
        match note {
            Some(note) => finding.note(note),
            None => finding,
        }
    }

    /// The same site with its config elided, for a fault judged before the config is read.
    pub(crate) fn unread(&self) -> Self {
        Self {
            config: Literal::Opaque,
            ..self.clone()
        }
    }
}

/// The mark that points at the setter that generated a spelling.
pub(crate) fn spelling_mark(role: Role) -> String {
    match role {
        Role::Long => "0".to_owned(),
        Role::Short => "1.short".to_owned(),
        Role::Negative => "1.polarity".to_owned(),
        Role::Alias { list, index } => format!("1.{}.0.{index}", list.setter()),
    }
}

/// One option of a scope as the compiler reads it.
pub(crate) struct ScopeOption<'a> {
    pub(crate) name: &'a str,
    /// The name its owner's code gives it, which an option edit is keyed by.
    pub(crate) declared: &'a str,
    /// The plugin that contributed it, or `None` for the application's own.
    pub(crate) owner: Option<&'a str>,
    pub(crate) decl: &'a OptionDecl,
    pub(crate) site: InputSite,
    /// Whether an application's edit replaced a spelling of the option.
    pub(crate) respelled: bool,
}

impl<'a> ScopeOption<'a> {
    /// An option its declaring call is judging, before anything can have renamed it.
    pub(crate) fn new(name: &'a str, decl: &'a OptionDecl, site: InputSite) -> Self {
        Self {
            name,
            declared: name,
            owner: None,
            decl,
            site,
            respelled: false,
        }
    }

    /// This option as one side of a collision, on `command` when it is a local one.
    pub(crate) fn party<'s>(&'s self, command: Option<&'s str>) -> Party<'s> {
        Party {
            owner: self.owner,
            declared: self.owner.map_or(self.name, |_| self.declared),
            name: self.name,
            command,
            site: &self.site,
        }
    }

    /// Whether an application's edit gave a plugin's option its name.
    fn renamed(&self) -> bool {
        self.owner.is_some() && self.name != self.declared
    }

    /// Whether an application's edit gave a plugin's option its name or one of its spellings.
    fn edited(&self) -> bool {
        self.renamed() || self.owner.is_some() && self.respelled
    }

    /// The option as a sentence about its variables names it, after `lead`.
    pub(crate) fn phrase(&self, lead: &str) -> OptionPhrase {
        let declared = self.owner.map_or(self.name, |_| self.declared);
        OptionPhrase::named(&format!("{lead} option"), declared, self.name)
    }
}

/// Rejects a name that is not a declared name: the option-name fault.
pub(crate) fn check_option_name(name: &str, site: &InputSite) -> Result<(), DeclarationError> {
    if is_declared_name(name) {
        return Ok(());
    }
    Err(option_name_fault(name, site.unread().named(None)))
}

/// The fault for an option name that is not a declared name, at `finding`.
pub(crate) fn option_name_fault(name: &str, finding: Finding) -> DeclarationError {
    DeclarationError::new(
        rules::DECLARED_NAME,
        DiagnosticParts::new(format!("Option name {} is invalid.", quoted(name)))
            .finding(finding)
            .correction(DECLARED_NAME_CORRECTION),
    )
}

/// Checks an arity count and the builder combinations the reference's types rule out.
pub(crate) fn check_option_config(
    option: &ScopeOption<'_>,
    global: bool,
) -> Result<(), DeclarationError> {
    if let Some(arity @ (0 | 1)) = option.decl.arity() {
        return Err(DeclarationError::new(
            rules::OPTION_ARITY,
            DiagnosticParts::new(format!(
                "Option {} declares arity {arity}.",
                quoted(option.name)
            ))
            .finding(option.site.finding("1.arity"))
            .correction("Declare a whole number of 2 or more, or remove arity."),
        ));
    }
    let Some((setter, reason)) = option.decl.config_conflict(global) else {
        return Ok(());
    };
    Err(DeclarationError::new(
        rules::OPTION_CONFIG,
        DiagnosticParts::new(format!("Option {} {reason}.", quoted(option.name)))
            .finding(option.site.finding(&format!("1.{setter}")))
            .correction("Remove the setter the option kind or its other facts exclude."),
    ))
}

/// The positive and negative long spellings yielded by a name and the option's polarity.
fn long_forms(name: &str, polarity: Option<Polarity>) -> [Option<String>; 2] {
    [
        (polarity != Some(Polarity::Negative)).then(|| format!("--{name}")),
        matches!(polarity, Some(Polarity::Both | Polarity::Negative))
            .then(|| format!("--no-{name}")),
    ]
}

/// The configured long spellings under `name`, even if the option has no CLI input.
pub(crate) fn long_spellings(name: &str, decl: &OptionDecl) -> Vec<String> {
    if decl.facts().short_only {
        return Vec::new();
    }
    long_forms(name, decl.polarity())
        .into_iter()
        .flatten()
        .collect()
}

/// The spellings a sentence offers for an option that takes no value: each long one, or the short
/// one alone when the option has no other.
pub(crate) fn offered_spellings(name: &str, decl: &OptionDecl) -> Vec<String> {
    let mut spellings = long_spellings(name, decl);
    if spellings.is_empty() {
        spellings.extend(decl.facts().short.map(|letter| format!("-{letter}")));
    }
    spellings
}

/// One alias retained for parsing and inspection, with its diagnostic origin.
pub(crate) struct DistinctAlias<'a> {
    pub(crate) name: &'a str,
    list: AliasList,
    index: usize,
}

impl DistinctAlias<'_> {
    pub(crate) fn visible(&self) -> bool {
        self.list == AliasList::Visible
    }
}

/// The aliases whose first long form is new, in order across the two declaration lists.
/// A name present in both lists is visible and keeps its first position.
pub(crate) fn distinct_aliases<'a>(name: &str, decl: &'a OptionDecl) -> Vec<DistinctAlias<'a>> {
    let facts = decl.facts();
    if facts.no_cli || (facts.aliases.is_empty() && facts.visible_aliases.is_empty()) {
        return Vec::new();
    }
    let polarity = decl.polarity();
    let mut seen: Vec<String> = long_forms(name, polarity).into_iter().flatten().collect();
    let mut distinct = Vec::new();
    for list in AliasList::ALL {
        for (index, alias) in list.names(facts).iter().enumerate() {
            let forms = long_forms(alias, polarity);
            if forms
                .iter()
                .flatten()
                .next()
                .is_none_or(|own| seen.contains(own))
            {
                continue;
            }
            seen.extend(forms.into_iter().flatten());
            let (list, index) = facts
                .visible_aliases
                .iter()
                .position(|name| name == alias)
                .map_or((list, index), |index| (AliasList::Visible, index));
            distinct.push(DistinctAlias {
                name: alias,
                list,
                index,
            });
        }
    }
    distinct
}

/// The form a positive spelling of `decl` reads.
pub(crate) fn positive_form(decl: &OptionDecl) -> Form {
    match decl {
        OptionDecl::String(option) => match (option.arity, &option.implied) {
            (Some(words), _) => Form::Arity {
                words,
                multiple: option.multiple,
            },
            (None, Some(implied)) => Form::Implied {
                multiple: option.multiple,
                implied: implied.clone(),
            },
            (None, None) => Form::Separate {
                multiple: option.multiple,
            },
        },
        OptionDecl::Content(option) => Form::Separate {
            multiple: option.multiple,
        },
        OptionDecl::Boolean(option) => Form::Boolean {
            value: option.polarity != Polarity::Negative,
        },
        OptionDecl::Count(_) => Form::Count,
    }
}

/// A scope's spellings while they compile, with the option that claimed each.
struct Compiling<'a, 'b> {
    claims: Vec<(String, Spelling, &'b ScopeOption<'a>)>,
    names: Vec<&'b ScopeOption<'a>>,
    subject: &'b str,
}

impl<'a, 'b> Compiling<'a, 'b> {
    fn add_spelling(
        &mut self,
        spelling: String,
        entry: Spelling,
        option: &'b ScopeOption<'a>,
    ) -> Result<(), DeclarationError> {
        if let Some((_, existing, owner)) =
            self.claims.iter().find(|(known, _, _)| *known == spelling)
        {
            if owner.edited() || option.edited() {
                return Err(spelling_taken(
                    &spelling,
                    (owner.party(Some(self.subject)), existing.role),
                    (option.party(Some(self.subject)), entry.role),
                ));
            }
            return Err(DeclarationError::new(
                rules::SPELLING_TAKEN,
                DiagnosticParts::new(format!(
                    "Option spelling {} is used by both {} and {}.",
                    quoted(&spelling),
                    quoted(&existing.name),
                    quoted(&entry.name)
                ))
                .finding(owner.site.finding(&spelling_mark(existing.role)))
                .finding(option.site.finding(&spelling_mark(entry.role)))
                .correction("Change one declaration."),
            ));
        }
        self.claims.push((spelling, entry, option));
        Ok(())
    }

    fn add_long_forms(
        &mut self,
        option: &'b ScopeOption<'a>,
        long: &str,
        alias: Option<Role>,
    ) -> Result<(), DeclarationError> {
        let [positive, negative] = long_forms(long, option.decl.polarity());
        let mut forms = Vec::new();
        if let Some(spelling) = positive {
            let role = alias.unwrap_or(Role::Long);
            forms.push((spelling, role, positive_form(option.decl)));
        }
        if let Some(spelling) = negative {
            let role = alias.unwrap_or(Role::Negative);
            forms.push((spelling, role, Form::Boolean { value: false }));
        }
        for (spelling, role, form) in forms {
            let own = matches!(role, Role::Alias { .. })
                && self
                    .claims
                    .iter()
                    .any(|(known, entry, _)| *known == spelling && entry.name == option.name);
            if !own {
                let entry = Spelling {
                    name: option.name.to_owned(),
                    role,
                    form,
                    last_wins: option.decl.last_wins(),
                };
                self.add_spelling(spelling, entry, option)?;
            }
        }
        Ok(())
    }

    fn add_option(&mut self, option: &'b ScopeOption<'a>) -> Result<(), DeclarationError> {
        let name = option.name;
        check_option_name(name, &option.site)?;
        for list in AliasList::ALL {
            for (index, alias) in list.names(option.decl.facts()).iter().enumerate() {
                if !is_declared_name(alias) {
                    let mark = spelling_mark(Role::Alias { list, index });
                    return Err(DeclarationError::new(
                        rules::DECLARED_NAME,
                        DiagnosticParts::new(messages::invalid_alias(name, alias).text())
                            .finding(option.site.finding(&mark))
                            .correction(DECLARED_NAME_CORRECTION),
                    ));
                }
            }
        }
        let delimiter = match option.decl {
            OptionDecl::String(option) => option.env_delimiter.as_deref(),
            OptionDecl::Content(option) => option.env_delimiter.as_deref(),
            _ => None,
        };
        if delimiter == Some("") {
            return Err(DeclarationError::new(
                rules::ENV_DELIMITER,
                DiagnosticParts::new(format!(
                    "Option {} declares an empty envDelimiter.",
                    quoted(name)
                ))
                .finding(option.site.finding("1.env_delimiter"))
                .correction("Name the string that separates the items, such as \",\"."),
            ));
        }
        if let Some(first) = self.names.iter().find(|known| known.name == name) {
            if first.renamed() || option.renamed() {
                return Err(name_taken(
                    first.party(Some(self.subject)),
                    option.party(Some(self.subject)),
                ));
            }
            return Err(DeclarationError::new(
                rules::OPTION_DECLARED_TWICE,
                DiagnosticParts::new(format!(
                    "Option {} is declared more than once on {}.",
                    quoted(name),
                    self.subject
                ))
                .finding(first.site.named(Some("the first declaration")))
                .finding(option.site.named(Some("the second declaration")))
                .correction("Remove or rename the duplicate."),
            ));
        }
        self.names.push(option);
        let facts = option.decl.facts();
        if facts.no_cli {
            return Ok(());
        }
        if !facts.short_only {
            self.add_long_forms(option, name, None)?;
            for alias in distinct_aliases(name, option.decl) {
                let role = Role::Alias {
                    list: alias.list,
                    index: alias.index,
                };
                self.add_long_forms(option, alias.name, Some(role))?;
            }
        }
        if let Some(letter) = facts.short {
            let entry = Spelling {
                name: name.to_owned(),
                role: Role::Short,
                form: positive_form(option.decl),
                last_wins: option.decl.last_wins(),
            };
            self.add_spelling(format!("-{letter}"), entry, option)?;
        }
        Ok(())
    }
}

/// Compiles one scope's options into its spelling table, applying every per-option rule in
/// declaration order: the name, each alias name, the delimiter, the key, then each spelling.
pub(crate) fn compile(
    options: &[ScopeOption<'_>],
    subject: &str,
) -> Result<Table, DeclarationError> {
    let mut compiling = Compiling {
        claims: Vec::new(),
        names: Vec::new(),
        subject,
    };
    for option in options {
        compiling.add_option(option)?;
    }
    Ok(compiling
        .claims
        .into_iter()
        .map(|(spelling, entry, _)| (spelling, entry))
        .collect())
}

/// One variable an option binds, with the phrase a fault names the option by and its site.
#[derive(Clone)]
pub(crate) struct BoundVariable {
    pub(crate) variable: String,
    pub(crate) phrase: OptionPhrase,
    pub(crate) site: InputSite,
}

/// The variables of each option, in declaration order.
pub(crate) fn bound_variables(
    options: &[ScopeOption<'_>],
    phrase: impl Fn(&ScopeOption<'_>) -> OptionPhrase,
) -> Vec<BoundVariable> {
    options
        .iter()
        .flat_map(|option| {
            let phrase = phrase(option);
            option
                .decl
                .facts()
                .env
                .iter()
                .map(move |variable| BoundVariable {
                    variable: variable.clone(),
                    phrase: phrase.clone(),
                    site: option.site.clone(),
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Claims each variable in order, after those `held` already holds, and rejects one claimed twice.
pub(crate) fn claim_variables(
    held: &[BoundVariable],
    bound: Vec<BoundVariable>,
) -> Result<(), DeclarationError> {
    let mut claimed: Vec<&BoundVariable> = held.iter().collect();
    for binder in &bound {
        if let Some(owner) = claimed
            .iter()
            .find(|owner| owner.variable == binder.variable)
        {
            return Err(DeclarationError::new(
                rules::VARIABLE_BOUND_TWICE,
                DiagnosticParts::new(format!(
                    "Variable {} is bound by {} and {}.",
                    quoted(&binder.variable),
                    owner.phrase.inside(),
                    binder.phrase.closing()
                ))
                .finding(owner.site.finding("1.env"))
                .finding(binder.site.finding("1.env"))
                .correction("Bind each variable to one option."),
            ));
        }
        claimed.push(binder);
    }
    Ok(())
}
