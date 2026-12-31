//! Presence rules depend on which configuration source the application installed and which
//! options its plugins contributed. Judge them together once attachment and edits are complete.

use crate::commands::declaration::{CommandDeclaration, OptionInput};
use crate::diagnostics::{DiagnosticParts, rules};
use crate::failures::DeclarationError;
use crate::failures::wording::{command_sentence, quoted};

use super::OptionGroup;

/// A default never counts as supplied, and only a binding of the installed source can fill a key.
pub(super) fn check(
    command: &CommandDeclaration,
    path: &[String],
    binding: Option<&str>,
) -> Result<(), DeclarationError> {
    let unavailable: Vec<_> = command
        .options()
        .filter(|option| {
            let facts = option.decl.facts();
            facts.no_cli && facts.env.is_empty() && !option.bound_to(binding)
        })
        .collect();
    if unavailable.is_empty() {
        return Ok(());
    }
    let fault = |rule: &str, missing: &[&OptionInput]| {
        let names = missing
            .iter()
            .map(|option| quoted(&option.name))
            .collect::<Vec<_>>()
            .join(", ");
        let mut parts = DiagnosticParts::new(format!(
            "{} cannot satisfy {rule} because no source supplies {names}.",
            command_sentence(command.name.as_deref())
        ));
        for option in missing {
            parts = parts.finding(option.site(command.name.as_deref(), path).named(None));
        }
        DeclarationError::new(
            rules::OPTION_WITHOUT_SOURCE,
            parts.correction(
                "Enable CLI input or bind an environment variable or configuration key.",
            ),
        )
    };
    if let Some(required) = unavailable
        .iter()
        .find(|option| option.decl.requires_presence())
    {
        return Err(fault("a required option", &[*required]));
    }
    let by_name = |name: &str| {
        unavailable
            .iter()
            .copied()
            .find(|option| option.name == name)
    };
    let missing = |name: &str| by_name(name).is_some();
    for group in &command.groups {
        let rule = match group {
            OptionGroup::OneRequired { .. } if group.members().all(missing) => "oneRequired",
            OptionGroup::RequiredTogether { .. }
                if group.members().any(missing) && !group.members().all(missing) =>
            {
                "requiredTogether"
            }
            OptionGroup::Requires { option, requires }
                if !missing(option) && requires.iter().any(|name| missing(name)) =>
            {
                "requires"
            }
            _ => continue,
        };
        let members: Vec<_> = group.members().filter_map(by_name).collect();
        return Err(fault(rule, &members));
    }
    Ok(())
}
