//! The answer the hidden `completion __complete` Command writes, in Cobra's line protocol: one line
//! per offered word in graph order with repeats removed, then `:` and the directive.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use loomcli_core::{
    CommandGraph, CommandNode, Context, Error, OptionGroupKind, OptionNode, Polarity, WordPosition,
};

use super::completer::CompleterContext;
use super::named::{self, Completers};
use super::values;
use crate::aliases::alias_spellings;

/// Cobra's directive numbers. Filters are instructions to the shell instead of words to insert.
pub(super) const SHELL_DEFAULT: u8 = 0;
const ERROR_DIRECTIVE: u8 = 1;
pub(super) const FILES_OFF: u8 = 4;
pub(super) const FILTER_EXTENSIONS: u8 = 8;
pub(super) const DIRECTORIES_ONLY: u8 = 16;

/// One offered word and the display text shown beside it, if any.
pub(super) struct Offer {
    pub(super) word: String,
    pub(super) description: Option<String>,
}

/// The offered words of one position and the directive the answer ends with.
pub(super) struct Offers {
    pub(super) offers: Vec<Offer>,
    pub(super) directive: u8,
    pub(super) completer: Option<String>,
}

impl Offers {
    pub(super) fn new(directive: u8, offers: Vec<Offer>) -> Self {
        Self {
            offers,
            directive,
            completer: None,
        }
    }
}

/// The marker Cobra's scripts read as help text rather than as a word.
const ACTIVE_HELP_MARKER: &str = "_activeHelp_ ";

/// Every control character and line separator: U+0000-U+001F, U+007F-U+009F, U+2028, U+2029.
fn is_control(character: char) -> bool {
    character.is_control() || character == '\u{2028}' || character == '\u{2029}'
}

/// Whether a shell inserts the word exactly as the graph holds it. A control character or line
/// separator would be cut or reinterpreted, a word starting with the ActiveHelp marker would print
/// as help, and a word starting with `~` inserts unescaped in Bash 3.2 and Fish and would expand
/// when the line runs, so each is left out. (A Rust string holds no lone surrogate.)
fn is_exact(word: &str) -> bool {
    !word.is_empty()
        && !word.starts_with('~')
        && !word.chars().any(is_control)
        && !word.starts_with(ACTIVE_HELP_MARKER)
}

/// A text with each line break turned into one space: CRLF or one of LF, VT, FF, CR, NEL, LS, PS.
fn single_line(text: &str) -> String {
    let mut reduced = String::with_capacity(text.len());
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '\r' => {
                if characters.peek() == Some(&'\n') {
                    characters.next();
                }
                reduced.push(' ');
            }
            '\n' | '\u{b}' | '\u{c}' | '\u{85}' | '\u{2028}' | '\u{2029}' => reduced.push(' '),
            other => reduced.push(other),
        }
    }
    reduced
}

/// A description as display text: each line break read as a space, as help reads it, then every
/// control character removed.
fn display_text(description: Option<&str>) -> String {
    single_line(description.unwrap_or_default())
        .chars()
        .filter(|character| !is_control(*character))
        .collect()
}

/// Whether a member is offered: hidden and deprecated members route but are never listed.
fn is_listed(hidden: bool, deprecated: Option<&str>) -> bool {
    !hidden && deprecated.is_none()
}

/// Offer matching visible aliases in a member's place if none of its own words match.
fn in_place(
    own: &[&str],
    aliases: impl Iterator<Item = String>,
    prefix: &str,
    description: Option<String>,
) -> Vec<Offer> {
    let offer = |word| Offer {
        word,
        description: description.clone(),
    };
    if own.iter().any(|word| word.starts_with(prefix)) {
        own.iter().map(|word| offer((*word).to_owned())).collect()
    } else {
        aliases
            .filter(|word| word.starts_with(prefix))
            .map(offer)
            .collect()
    }
}

/// The names and matching visible aliases of a Command's listed children.
pub(super) fn child_offers(command: &CommandNode, prefix: &str) -> Vec<Offer> {
    command
        .children
        .iter()
        .filter(|child| is_listed(child.hidden, child.deprecated.as_deref()))
        .filter_map(|child| child.name.as_deref().map(|name| (child, name)))
        .flat_map(|(child, name)| {
            in_place(
                &[name],
                child.visible_aliases.iter().cloned(),
                prefix,
                child.description.clone(),
            )
        })
        .collect()
}

/// Whether another occurrence of an option adds anything. A counted option adds one, until a
/// verbose-marked count reaches 2 or a quiet-marked count reaches 1. A multiple string option
/// collects another value. Any other option adds only its first occurrence.
fn adds_occurrence(option: &OptionNode, given: u32) -> bool {
    match option {
        OptionNode::Count(count) => {
            if count.verbose {
                given < 2
            } else if count.quiet {
                given < 1
            } else {
                true
            }
        }
        OptionNode::String(string) => string.multiple || string.last_wins || given == 0,
        OptionNode::Content(content) => content.multiple || given == 0,
        OptionNode::Boolean(_) => given == 0,
        _ => given == 0,
    }
}

/// The earlier words' view of the options, which `optionOffers` judges repeats against.
struct Given<'a> {
    supplied: &'a [String],
    counts: &'a [(String, u32)],
    booleans: &'a [(String, bool)],
}

impl Given<'_> {
    /// How many times the earlier words gave an option: a counted option's count, and for any other
    /// option 1 when they supplied it, which is all a repeat is judged against.
    fn times(&self, option: &OptionNode) -> u32 {
        if matches!(option, OptionNode::Count(_)) {
            return self
                .counts
                .iter()
                .find(|(name, _)| name == option.name())
                .map_or(0, |(_, count)| *count);
        }
        u32::from(self.supplied.iter().any(|name| name == option.name()))
    }
}

/// The spellings of the options in scope that the word may still name: each long spelling, a
/// Boolean's negative spelling, and the short spelling when the word is exactly `-`. An option's
/// visible aliases are offered when no own spelling matches. An option the earlier words gave is
/// left out unless another occurrence still adds anything.
fn option_offers(
    graph: &CommandGraph,
    command: &Arc<CommandNode>,
    prefix: &str,
    given: &Given<'_>,
) -> Vec<Offer> {
    let scope: Vec<&Arc<OptionNode>> = graph.globals.iter().chain(command.options.iter()).collect();
    // A Boolean an earlier word gave its absent value claims no exclusive group, so it hides no sibling.
    let absent: HashMap<&str, bool> = command
        .options
        .iter()
        .filter_map(|option| match option.as_ref() {
            OptionNode::Boolean(boolean) => Some((
                boolean.name.as_str(),
                boolean.polarity == Polarity::Negative,
            )),
            _ => None,
        })
        .collect();
    let supplied = |name: &str| given.supplied.iter().any(|supplied| supplied == name);
    let claimed = |name: &str| {
        let value = given
            .booleans
            .iter()
            .find(|(each, _)| each == name)
            .map(|(_, value)| *value);
        supplied(name) && (value.is_none() || value != absent.get(name).copied())
    };
    let excluded: HashSet<&str> = command
        .option_groups
        .iter()
        .filter(|group| group.kind() == OptionGroupKind::Exclusive && group.members().any(claimed))
        .flat_map(|group| group.members())
        .filter(|name| !supplied(name))
        .collect();
    scope
        .into_iter()
        .filter(|option| {
            is_listed(option.hidden(), option.deprecated())
                && !excluded.contains(option.name())
                && adds_occurrence(option, given.times(option))
        })
        .flat_map(|option| {
            let mut spellings: Vec<&str> = Vec::new();
            spellings.extend(option.long());
            if let OptionNode::Boolean(boolean) = option.as_ref() {
                spellings.extend(boolean.negative.as_deref());
            }
            if prefix == "-" {
                spellings.extend(option.short());
            }
            let aliases = option
                .visible_aliases()
                .iter()
                .flat_map(|alias| alias_spellings(option, alias));
            in_place(&spellings, aliases, prefix, description_of(option))
        })
        .collect()
}

fn description_of(option: &OptionNode) -> Option<String> {
    match option {
        OptionNode::String(node) => node.description.clone(),
        OptionNode::Content(node) => node.description.clone(),
        OptionNode::Boolean(node) => node.description.clone(),
        OptionNode::Count(node) => node.description.clone(),
        _ => None,
    }
}

fn filters_files(directive: u8) -> bool {
    matches!(directive, FILTER_EXTENSIONS | DIRECTORIES_ONLY)
}

/// What one position offers before the prefix filter and the exactness rule apply.
fn offers_at(graph: &CommandGraph, position: &WordPosition) -> Result<Offers, Error> {
    Ok(match position {
        WordPosition::Command {
            command,
            argument,
            prefix,
            typed,
            ..
        } => {
            let mut children = child_offers(command, prefix);
            let Some(argument) = argument else {
                return Ok(Offers::new(FILES_OFF, children));
            };
            let values = values::argument(graph, argument, typed, prefix)?;
            if filters_files(values.directive) && !children.is_empty() {
                return Ok(Offers::new(FILES_OFF, children));
            }
            children.extend(values.offers);
            Offers {
                offers: children,
                ..values
            }
        }
        WordPosition::Option {
            command,
            prefix,
            supplied,
            counts,
            booleans,
            ..
        } => Offers::new(
            FILES_OFF,
            option_offers(
                graph,
                command,
                prefix,
                &Given {
                    supplied,
                    counts,
                    booleans,
                },
            ),
        ),
        WordPosition::Value {
            option,
            lead,
            prefix,
            ..
        } => values::option(option, lead, prefix)?,
        WordPosition::Argument {
            argument,
            prefix,
            typed,
            ..
        } => values::argument(graph, argument, typed, prefix)?,
        WordPosition::Passthrough { .. } => Offers::new(SHELL_DEFAULT, Vec::new()),
        // The word sits nowhere the grammar reads, so the answer reports an error.
        _ => Offers::new(ERROR_DIRECTIVE, Vec::new()),
    })
}

/// The part of the word being completed, which every offered word must start with.
fn typed_prefix(position: &WordPosition) -> String {
    match position {
        WordPosition::Value { lead, prefix, .. } => format!("{lead}{prefix}"),
        WordPosition::Command { prefix, .. }
        | WordPosition::Option { prefix, .. }
        | WordPosition::Argument { prefix, .. }
        | WordPosition::Passthrough { prefix, .. } => prefix.clone(),
        _ => String::new(),
    }
}

/// One answer line: the word, then a tab and the description when display text is left.
fn line(offer: &Offer) -> String {
    let text = display_text(offer.description.as_deref());
    if text.is_empty() {
        format!("{}\n", offer.word)
    } else {
        format!("{}\t{text}\n", offer.word)
    }
}

/// The answer `__complete` writes for one located word, in Cobra's line protocol. A file answer
/// can start with the lead of an attached option value. The following lines hold exact words in
/// graph order with repeats removed, then `:` and the directive. File filters skip prefix matching.
///
/// # Errors
///
/// A hint stored under an incompatible descriptor is an ordinary declaration failure.
pub fn answer(graph: &CommandGraph, position: &WordPosition) -> Result<String, Error> {
    Ok(render(position, offers_at(graph, position)?))
}

/// Resolves the named part of the offers in the run before rendering the answer.
pub(super) async fn answer_with(
    run: &Context,
    mut position: WordPosition,
    completers: &Completers,
) -> Result<String, Error> {
    let mut offers = offers_at(&run.graph, &position)?;
    if let Some(name) = offers.completer.take() {
        let (lead, word, typed) = match &mut position {
            WordPosition::Value {
                lead,
                prefix,
                typed,
                ..
            } => (lead.as_str(), prefix, typed),
            WordPosition::Argument { prefix, typed, .. }
            | WordPosition::Command { prefix, typed, .. } => ("", prefix, typed),
            _ => return Ok(render(&position, offers)),
        };
        let context = CompleterContext {
            word: word.clone(),
            typed: std::mem::take(typed),
            host: Arc::clone(&run.host),
            signal: run.signal.clone(),
        };
        if let Some(named) = named::offers(completers, &name, lead, context, run).await {
            offers.offers.extend(named);
        } else if offers.offers.is_empty() {
            offers.directive = ERROR_DIRECTIVE;
        }
    }
    Ok(render(&position, offers))
}

fn render(position: &WordPosition, answer: Offers) -> String {
    let Offers {
        directive, offers, ..
    } = answer;
    let prefix = if filters_files(directive) {
        String::new()
    } else {
        typed_prefix(position)
    };
    let mut seen: HashSet<String> = HashSet::new();
    let mut text = String::new();
    if let WordPosition::Value { lead, prefix, .. } = position
        && !lead.is_empty()
        && (filters_files(directive) || (directive == SHELL_DEFAULT && !prefix.is_empty()))
    {
        text.push_str(lead);
        text.push('\n');
    }
    for offer in &offers {
        if !offer.word.starts_with(&prefix)
            || !is_exact(&offer.word)
            || !seen.insert(offer.word.clone())
        {
            continue;
        }
        text.push_str(&line(offer));
    }
    format!("{text}:{directive}\n")
}
