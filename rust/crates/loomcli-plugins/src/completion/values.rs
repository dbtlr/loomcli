//! What a value position offers from its schema or its value hint.

use loomcli_core::{ArgumentNode, CommandGraph, Error, OptionNode, TypedInputs, read_extension};

use crate::closed_set::{Schema, closed_set};

use super::answer::{
    DIRECTORIES_ONLY, FILES_OFF, FILTER_EXTENSIONS, Offer, Offers, SHELL_DEFAULT, child_offers,
};
use super::extension::{
    COMPLETION_ARGUMENT, COMPLETION_INPUT, CompletionArgumentHint, CompletionInputHint,
};

pub(super) fn option(option: &OptionNode, lead: &str, prefix: &str) -> Result<Offers, Error> {
    if let Some(values) = closed_offers(option_schema(option), lead, prefix) {
        return Ok(values);
    }
    let hint = read_extension(option, &COMPLETION_INPUT)?.map(|hint| match hint {
        CompletionInputHint::Files => CompletionArgumentHint::Files,
        CompletionInputHint::Extensions(names) => CompletionArgumentHint::Extensions(names),
        CompletionInputHint::Directories => CompletionArgumentHint::Directories,
        CompletionInputHint::Nothing => CompletionArgumentHint::Nothing,
        CompletionInputHint::Values(name) => CompletionArgumentHint::Values(name),
    });
    Ok(hinted_offers(hint, Vec::new))
}

pub(super) fn argument(
    graph: &CommandGraph,
    argument: &ArgumentNode,
    typed: &TypedInputs,
    prefix: &str,
) -> Result<Offers, Error> {
    if let Some(values) = closed_offers(argument.schema.as_ref(), "", prefix) {
        return Ok(values);
    }
    let hint = read_extension(argument, &COMPLETION_ARGUMENT)?;
    let path = typed.arguments.get(&argument.name);
    Ok(hinted_offers(hint, || {
        reached_offers(graph, path.map_or(&[], Vec::as_slice), prefix)
    }))
}

fn option_schema(option: &OptionNode) -> Option<&Schema> {
    match option {
        OptionNode::String(node) => node.schema.as_ref(),
        OptionNode::Content(node) => node.schema.as_ref(),
        OptionNode::Boolean(node) => node.schema.as_ref(),
        OptionNode::Count(node) => node.schema.as_ref(),
        _ => None,
    }
}

fn closed_offers(schema: Option<&Schema>, lead: &str, prefix: &str) -> Option<Offers> {
    let offers = closed_set(schema)?
        .into_iter()
        .filter(|value| !value.is_empty() && value.starts_with(prefix))
        .map(|value| word(format!("{lead}{value}")))
        .collect();
    Some(Offers::new(FILES_OFF, offers))
}

fn hinted_offers(
    hint: Option<CompletionArgumentHint>,
    commands: impl FnOnce() -> Vec<Offer>,
) -> Offers {
    let (directive, offers) = match hint {
        None | Some(CompletionArgumentHint::Files) => (SHELL_DEFAULT, Vec::new()),
        Some(CompletionArgumentHint::Extensions(names)) => {
            (FILTER_EXTENSIONS, names.into_iter().map(word).collect())
        }
        Some(CompletionArgumentHint::Directories) => (DIRECTORIES_ONLY, Vec::new()),
        Some(CompletionArgumentHint::Nothing) => (FILES_OFF, Vec::new()),
        Some(CompletionArgumentHint::Commands) => (FILES_OFF, commands()),
        Some(CompletionArgumentHint::Values(name)) => {
            return Offers {
                completer: Some(name),
                ..Offers::new(FILES_OFF, Vec::new())
            };
        }
    };
    Offers::new(directive, offers)
}

fn word(word: String) -> Offer {
    Offer {
        word,
        description: None,
    }
}

fn reached_offers(graph: &CommandGraph, path: &[std::ffi::OsString], prefix: &str) -> Vec<Offer> {
    let mut reached = &graph.root;
    for word in path {
        let Some(word) = word.to_str() else {
            return Vec::new();
        };
        let Some(child) = reached.children.iter().find(|child| {
            child.name.as_deref() == Some(word) || child.aliases.iter().any(|alias| alias == word)
        }) else {
            return Vec::new();
        };
        reached = child;
    }
    child_offers(reached, prefix)
}
