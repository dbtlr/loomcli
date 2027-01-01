//! Option groups at run time: which members an exclusive group withdraws by input tier, and the
//! problems a group reports after every input has validated.

use crate::inspection::{OptionGroup, OptionGroupKind};
use crate::invocation::parse::OptionValues;

use super::messages;
use super::{InputIdentity, InputKind, InputProblem, InputSubject, OptionFix};

/// The trigger and the needed options, in the order a group call judges them.
pub(crate) fn requirement_members<'a>(option: &'a str, needed: &[&'a str]) -> Vec<&'a str> {
    std::iter::once(option)
        .chain(needed.iter().copied())
        .collect()
}

/// A group that cannot hold without one of its removed members.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct GroupNeeds {
    pub(crate) member: String,
    pub(crate) kind: OptionGroupKind,
}

/// The one member a removal left a `oneRequired` group, which every run must supply.
pub(crate) fn sole_required(group: &OptionGroup) -> Option<&str> {
    match group {
        OptionGroup::OneRequired { options } => match options.as_slice() {
            [only] => Some(only),
            _ => None,
        },
        _ => None,
    }
}

/// The groups left once each member `removed` answers for is gone, or the first group no
/// invocation could satisfy any more, with the removed member it needs.
pub(crate) fn without_removed(
    groups: &[OptionGroup],
    removed: &dyn Fn(&str) -> bool,
) -> Result<Vec<OptionGroup>, GroupNeeds> {
    let needs = |member: &str, kind| GroupNeeds {
        member: member.to_owned(),
        kind,
    };
    let mut kept = Vec::new();
    // Each `oneRequired` group a removal left one member, with the member that left first.
    let mut narrowed: Vec<(String, &str)> = Vec::new();
    for group in groups {
        let Some(gone) = group.members().find(|name| removed(name)) else {
            kept.push(group.clone());
            continue;
        };
        let left: Vec<String> = group
            .members()
            .filter(|name| !removed(name))
            .map(str::to_owned)
            .collect();
        match group {
            OptionGroup::Exclusive { .. } => {
                if left.len() > 1 {
                    kept.push(OptionGroup::Exclusive { options: left });
                }
            }
            OptionGroup::OneRequired { .. } => {
                match left.as_slice() {
                    [] => return Err(needs(gone, group.kind())),
                    [only] => narrowed.push((only.clone(), gone)),
                    _ => {}
                }
                kept.push(OptionGroup::OneRequired { options: left });
            }
            OptionGroup::RequiredTogether { .. } => {
                if !left.is_empty() {
                    return Err(needs(gone, group.kind()));
                }
            }
            OptionGroup::Requires { option, .. } => {
                if !removed(option) {
                    return Err(needs(gone, group.kind()));
                }
            }
        }
    }
    // Every exclusive group kept has another member, which the required one would shut out.
    for (only, gone) in narrowed {
        let shared = kept.iter().any(|group| {
            group.kind() == OptionGroupKind::Exclusive && group.members().any(|name| name == only)
        });
        if shared {
            return Err(needs(gone, OptionGroupKind::OneRequired));
        }
    }
    Ok(kept)
}

/// The input tier that supplied an option's value, argv highest.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Tier {
    Argv,
    Environment,
    Configuration,
}

impl Tier {
    fn rank(self) -> u8 {
        match self {
            Tier::Argv => 3,
            Tier::Environment => 2,
            Tier::Configuration => 1,
        }
    }
}

/// Whether one member claims its exclusive group: a tier supplied it, and it is not a Boolean at
/// its absent value. Such a Boolean neither wins the group nor conflicts, and stays supplied.
pub(crate) fn claims(values: &OptionValues, name: &str, absent: &[(String, bool)]) -> bool {
    let absent_value = absent
        .iter()
        .find(|(known, _)| known == name)
        .map(|(_, value)| *value);
    values.is_supplied(name)
        && match values.boolean(name) {
            Some(value) => Some(value) != absent_value,
            None => true,
        }
}

/// The members that lose their exclusive group: those a lower tier claimed beside a sibling a
/// higher tier claimed, and those whose variable is outside its grammar beside a sibling argv
/// claimed. Every group reads the tiers as the input-source stage left them, so a member of two
/// groups loses when either holds a higher tier. A group of another kind has no loser.
pub(crate) fn losing_members(
    groups: &[OptionGroup],
    rejected: &[String],
    tier_of: &dyn Fn(&str) -> Option<Tier>,
) -> Vec<String> {
    let mut losers: Vec<String> = Vec::new();
    for group in groups
        .iter()
        .filter(|group| group.kind() == OptionGroupKind::Exclusive)
    {
        let ranked: Vec<(&str, u8)> = group
            .members()
            .map(|name| (name, tier_of(name).map_or(0, Tier::rank)))
            .collect();
        let top = ranked.iter().map(|(_, rank)| *rank).max().unwrap_or(0);
        for (name, rank) in ranked {
            let loses = if rank > 0 {
                rank < top
            } else {
                rejected.iter().any(|known| known == name) && top == Tier::Argv.rank()
            };
            if loses && !losers.iter().any(|known| known == name) {
                losers.push(name.to_owned());
            }
        }
    }
    losers
}

/// What the group checks read after validation.
pub(crate) struct GroupContext<'a> {
    /// Each local Boolean option's absent value, at which a member claims no exclusive group.
    pub(crate) absent: &'a [(String, bool)],
    pub(crate) groups: &'a [OptionGroup],
    pub(crate) excluded: &'a [String],
    /// The members withdrawn as the losers of an exclusive group. `oneRequired` counts each, and a
    /// `requiredTogether` group or requirement that holds one is not checked.
    pub(crate) withdrawn: &'a [String],
    pub(crate) values: &'a OptionValues,
    /// The spelling a problem names each option by.
    pub(crate) spelling: &'a dyn Fn(&str) -> String,
    pub(crate) labels: &'a [(String, String)],
    /// The members a skipped configuration source would have been asked about.
    pub(crate) unanswered: &'a [String],
    /// What supplies a missing member.
    pub(crate) fix: &'a dyn Fn(&str) -> OptionFix,
}

/// Whether one member counts toward its group's report.
fn counts_for(kind: OptionGroupKind, name: &str, context: &GroupContext<'_>) -> bool {
    match kind {
        OptionGroupKind::Exclusive => claims(context.values, name, context.absent),
        OptionGroupKind::OneRequired => {
            context.values.is_supplied(name) || context.withdrawn.iter().any(|known| known == name)
        }
        OptionGroupKind::RequiredTogether | OptionGroupKind::Requires => {
            context.values.is_supplied(name)
        }
    }
}

fn lacking(kind: OptionGroupKind, name: &str, context: &GroupContext<'_>) -> bool {
    !counts_for(kind, name, context) && !context.unanswered.iter().any(|known| known == name)
}

/// The members a broken group's sentence names. A skipped configuration answer suppresses only
/// the part of a failure that depends on that answer.
fn sentence_members<'a>(
    group: &'a OptionGroup,
    context: &GroupContext<'_>,
) -> Option<Vec<&'a str>> {
    let kind = group.kind();
    let withdrawn = |name: &str| context.withdrawn.iter().any(|known| known == name);
    let supplied = |name: &str| counts_for(kind, name, context);
    let lacking = |name: &str| lacking(kind, name, context);
    let broken = match group {
        OptionGroup::Exclusive { .. } => {
            group
                .members()
                .filter(|name| supplied(name))
                .take(2)
                .count()
                == 2
        }
        OptionGroup::OneRequired { .. } => group.members().all(lacking),
        OptionGroup::RequiredTogether { .. } => {
            group.members().any(supplied)
                && !group.members().any(withdrawn)
                && group.members().any(lacking)
        }
        OptionGroup::Requires { option, requires } => {
            if !claims(context.values, option, context.absent) || group.members().any(withdrawn) {
                return None;
            }
            let mut needed = requires
                .iter()
                .map(String::as_str)
                .filter(|name| lacking(name))
                .peekable();
            needed.peek()?;
            return Some(std::iter::once(option.as_str()).chain(needed).collect());
        }
    };
    broken.then(|| group.members().collect())
}

fn host_source_line(name: &str, fix: OptionFix) -> Option<crate::MessageText> {
    let OptionFix::Host {
        variable,
        configuration,
    } = fix
    else {
        return None;
    };
    Some(
        match (variable.as_deref(), configuration) {
            (Some(variable), true) => {
                messages::group_host_environment_or_configuration(name, variable)
            }
            (Some(variable), false) => messages::group_host_environment(name, variable),
            (None, true) => messages::group_host_configuration(name),
            (None, false) => return None,
        }
        .into(),
    )
}

/// Separate the options a caller can supply from those that require a host value.
/// Keep the labels and source lines in declaration order.
fn group_lines(
    group: &OptionGroup,
    members: &super::GroupMembers,
    context: &GroupContext<'_>,
) -> Vec<crate::MessageText> {
    if let Some(only) = sole_required(group) {
        let subject = InputSubject::new(InputKind::Option, &(context.spelling)(only), None);
        let fix = match (context.fix)(only) {
            // No source of the host fills an option this call excludes.
            OptionFix::Host { .. } if context.excluded.iter().any(|name| name == only) => {
                OptionFix::Host {
                    variable: None,
                    configuration: false,
                }
            }
            fix => fix,
        };
        return vec![messages::required_option(&subject, false, &fix).into()];
    }
    let kind = group.kind();
    let mut caller = Vec::new();
    let mut host = Vec::new();
    let mut sources = Vec::new();
    if kind != OptionGroupKind::Exclusive {
        for name in group.members().filter(|name| lacking(kind, name, context)) {
            // Keep the declared members, but offer only choices available in this call.
            let excluded = context.excluded.iter().any(|key| key == name);
            if excluded && kind == OptionGroupKind::OneRequired {
                continue;
            }
            let fix = (context.fix)(name);
            if matches!(fix, OptionFix::Host { .. }) {
                host.push(name.to_owned());
                if !excluded {
                    sources.extend(host_source_line(name, fix));
                }
            } else {
                caller.push((context.spelling)(name));
            }
        }
    }
    let sentence =
        if host.is_empty() || (kind == OptionGroupKind::OneRequired && !caller.is_empty()) {
            messages::group_sentence(kind, members)
        } else {
            messages::host_group_sentence(kind, members, &caller, &host)
        };
    let mut lines = vec![sentence.into()];
    lines.extend(sources);
    lines
}

/// The reports of every broken group, each with its lines of text and its problem.
pub(crate) fn group_reports(
    context: &GroupContext<'_>,
) -> Vec<(Vec<crate::MessageText>, InputProblem)> {
    context
        .groups
        .iter()
        .filter_map(|group| {
            let kind = group.kind();
            let described = sentence_members(group, context)?;
            let members: super::GroupMembers = described
                .into_iter()
                .map(|name| {
                    let label = context
                        .labels
                        .iter()
                        .find(|(known, _)| known == name)
                        .map(|(_, label)| label.clone());
                    ((context.spelling)(name), label)
                })
                .collect();
            let spellings: Vec<String> = group.members().map(context.spelling).collect();
            let supplied = group
                .members()
                .zip(&spellings)
                .filter(|(name, _)| counts_for(kind, name, context))
                .map(|(_, spelling)| spelling.clone())
                .collect();
            let lines = group_lines(group, &members, context);
            Some((
                lines,
                InputProblem::Group {
                    reason: kind,
                    inputs: group
                        .members()
                        .map(|name| InputIdentity {
                            global: false,
                            kind: InputKind::Option,
                            name: name.to_owned(),
                        })
                        .collect(),
                    spellings,
                    supplied,
                },
            ))
        })
        .collect()
}
