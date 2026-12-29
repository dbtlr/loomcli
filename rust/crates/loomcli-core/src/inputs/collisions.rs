//! Two options that want one name or one spelling: who declared each, how a sentence names it, and
//! the fix the pair earns.

use crate::diagnostics::{DiagnosticParts, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::{capitalized, quoted};
use crate::plugins::plugin::OWN_NAME_CORRECTION;
use crate::plugins::wording::{Holder, OptionPhrase, plugin_sentence};

use super::table::{InputSite, Role, spelling_mark};

/// One side of a collision.
pub(crate) struct Party<'a> {
    /// The plugin that contributed the option, or `None` for the application's own.
    pub(crate) owner: Option<&'a str>,
    pub(crate) declared: &'a str,
    pub(crate) name: &'a str,
    /// The Command that holds a local option, as a sentence names it; `None` for a global option.
    pub(crate) command: Option<&'a str>,
    pub(crate) site: &'a InputSite,
}

impl Party<'_> {
    fn renamed(&self) -> bool {
        self.declared != self.name
    }

    /// The option as a sentence names it, with its owner and its Command.
    fn phrase(&self) -> OptionPhrase {
        let lead = match (self.owner, self.command) {
            (Some(identity), _) => format!("plugin {} option", quoted(identity)),
            (None, Some(_)) => "the local option".to_owned(),
            (None, None) => "the global option".to_owned(),
        };
        let phrase = OptionPhrase::named(&lead, self.declared, self.name);
        match self.command {
            Some(command) => phrase.placed(&format!("on {command}")),
            None => phrase,
        }
    }

    /// Who declared the option, and where, for a sentence that opens with the name both share.
    fn declared_by(&self) -> String {
        let place = self
            .command
            .map(|command| format!(" on {command}"))
            .unwrap_or_default();
        match (self.owner, self.command) {
            (Some(identity), _) => format!("by plugin {}{place}", quoted(identity)),
            (None, Some(_)) => format!("as a local option{place}"),
            (None, None) => "as a global option".to_owned(),
        }
    }

    fn note(&self) -> &'static str {
        match (self.owner, self.command) {
            (Some(_), None) => "the plugin's global option",
            (None, None) => "the global option",
            (Some(_), Some(_)) => "the plugin's option",
            (None, Some(_)) => "the local option",
        }
    }
}

/// The two sides in the order a sentence names them, a plugin's option before the application's,
/// and what the second is to the first; `None` when the application declared both.
fn ordered<'a, T>(one: (Party<'a>, T), other: (Party<'a>, T)) -> Pair<'a, T> {
    let (first, second) = if one.0.owner.is_none() && other.0.owner.is_some() {
        (other, one)
    } else {
        (one, other)
    };
    let holder = first.0.owner.map(|identity| match second.0.owner {
        Some(held) if held == identity => Holder::Own,
        Some(_) => Holder::Plugin,
        None if second.0.command.is_some() => Holder::Local,
        None => Holder::Global,
    });
    Pair {
        first,
        second,
        holder,
    }
}

struct Pair<'a, T> {
    first: (Party<'a>, T),
    second: (Party<'a>, T),
    holder: Option<Holder>,
}

/// One plugin's second option under a declared name it already uses, whatever their public names,
/// because its own code could not tell the two apart. `act` says where it declared this one, and `clause` what else holds the name.
pub(crate) fn own_name_taken(
    identity: &str,
    act: &str,
    clause: &str,
    site: &InputSite,
    held: crate::Finding,
) -> DeclarationError {
    DeclarationError::new(
        rules::OPTION_DECLARED_TWICE,
        DiagnosticParts::new(format!(
            "{} {act} and uses that name for {clause}.",
            plugin_sentence(identity)
        ))
        .finding(site.named(Some(&format!("declared by plugin {}", quoted(identity)))))
        .finding(held)
        .correction(OWN_NAME_CORRECTION),
    )
}

/// Two options under one public name.
pub(crate) fn name_taken(claimed: Party<'_>, joining: Party<'_>) -> DeclarationError {
    if let (Some(identity), Some(command)) = (joining.owner, joining.command)
        && claimed.owner == joining.owner
        && claimed.declared == joining.declared
    {
        let clause = if claimed.command.is_some() {
            "another option of that Command"
        } else {
            "a global option of its own"
        };
        return own_name_taken(
            identity,
            &format!("declares option {} on {command}", quoted(joining.declared)),
            clause,
            joining.site,
            claimed.site.named(Some(claimed.note())),
        );
    }
    let local = claimed.command.is_some() || joining.command.is_some();
    let Pair {
        first: (first, ()),
        second: (second, ()),
        holder,
    } = ordered((claimed, ()), (joining, ()));
    let sentence = if first.renamed() || second.renamed() {
        format!(
            "{} takes the name of {}.",
            capitalized(&first.phrase().inside()),
            second.phrase().closing()
        )
    } else {
        let by = second.declared_by();
        let by = match first.owner {
            Some(_) => by.strip_prefix("by ").unwrap_or(&by),
            None => &by,
        };
        format!(
            "Option {} is declared {} and {by}.",
            quoted(first.name),
            first.declared_by()
        )
    };
    let correction = match holder {
        Some(holder) => holder.rename_correction(),
        None if local => "Rename the local option.",
        None => "Rename one declaration.",
    };
    DeclarationError::new(
        rules::OPTION_DECLARED_TWICE,
        DiagnosticParts::new(sentence)
            .finding(first.site.named(Some(first.note())))
            .finding(second.site.named(Some(second.note())))
            .correction(correction),
    )
}

/// Two options with one spelling, each with what the spelling is to it.
pub(crate) fn spelling_taken(
    spelling: &str,
    claimed: (Party<'_>, Role),
    joining: (Party<'_>, Role),
) -> DeclarationError {
    let Pair {
        first: (first, first_role),
        second: (second, second_role),
        holder,
    } = ordered(claimed, joining);
    DeclarationError::new(
        rules::SPELLING_TAKEN,
        DiagnosticParts::new(format!(
            "Option spelling {} is used by {} and {}.",
            quoted(spelling),
            first.phrase().inside(),
            second.phrase().closing()
        ))
        .finding(
            first
                .site
                .finding(&spelling_mark(first_role))
                .note(first.note()),
        )
        .finding(
            second
                .site
                .finding(&spelling_mark(second_role))
                .note(second.note()),
        )
        .correction(holder.map_or("Change one declaration.", Holder::respell_correction)),
    )
}
