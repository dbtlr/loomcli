//! Suggestions for rejected closed-set values.

use loomcli_core::{
    FailureFacts, FailureHookContext, InputError, InputIdentity, InputKind, InputProblem, Issue,
    MessageText, OptionNode, PathSegment, SuppliedValue,
};

use crate::closed_set::closed_set;

use super::{Spelled, messages, nearest, offered_option};

/// The rejected word of an issue, using its index to select a collected input's element.
fn received_at<'a>(raw: &'a SuppliedValue, path: &[PathSegment]) -> Option<&'a str> {
    match (raw, path) {
        (SuppliedValue::One(value), []) => Some(value),
        (SuppliedValue::Many(values), [PathSegment::Index(index)]) => {
            values.get(*index).map(String::as_str)
        }
        _ => None,
    }
}

fn accepted_values(input: &InputIdentity, context: &FailureHookContext) -> Option<Vec<String>> {
    let schema = match input.kind {
        InputKind::Argument => {
            &context
                .command
                .arguments
                .iter()
                .find(|argument| argument.name == input.name)?
                .schema
        }
        InputKind::Option => {
            let options = if input.global {
                &context.graph.globals
            } else {
                &context.command.options
            };
            let option = options
                .iter()
                .find(|option| option.name() == input.name && offered_option(option))?;
            let OptionNode::String(option) = option.as_ref() else {
                return None;
            };
            &option.schema
        }
        _ => return None,
    };
    closed_set(schema.as_ref())
}

/// Replaces the issue inside core's line, preserving the subject and every other phrase.
fn replace_issue(
    line: &MessageText,
    issue: &Issue,
    raw: &SuppliedValue,
    candidates: &[Vec<String>],
) -> Option<MessageText> {
    let value = received_at(raw, &issue.path)?;
    if candidates
        .iter()
        .flatten()
        .any(|accepted| accepted == value)
        || issue.message.contains('\n')
    {
        return None;
    }
    let names = nearest(value, candidates, Spelled::Name);
    let fix = match names.as_slice() {
        [] => return None,
        [name] => messages::value_suggestion(name),
        _ => messages::value_suggestions(&names),
    };
    let original = issue
        .phrase()
        .map_or_else(|| (&issue.message).into(), MessageText::from);
    line.phrase()?.replace_value(original, fix).map(Into::into)
}

/// A failure keeps one line per issue or other problem, even when a line contains a newline.
pub(super) fn input_suggestion(
    failure: &InputError,
    context: &FailureHookContext,
) -> Option<Vec<MessageText>> {
    let mut lines = failure.lines()?.to_vec();
    let mut offset = 0;
    let mut changed = false;
    for problem in failure.problems() {
        let InputProblem::Invalid { input, issues, .. } = problem else {
            offset += 1;
            continue;
        };
        let end = offset + issues.len();
        let problem_lines = lines.get_mut(offset..end)?;
        offset = end;
        let Some(raw) = context.received(problem) else {
            continue;
        };
        let Some(accepted) = accepted_values(input, context) else {
            continue;
        };
        let candidates: Vec<_> = accepted.into_iter().map(|value| vec![value]).collect();
        for (line, issue) in problem_lines.iter_mut().zip(issues) {
            if let Some(replacement) = replace_issue(line, issue, &raw, &candidates) {
                *line = replacement;
                changed = true;
            }
        }
    }
    (changed && offset == lines.len()).then_some(lines)
}
