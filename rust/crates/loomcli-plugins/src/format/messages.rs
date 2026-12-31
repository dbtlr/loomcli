//! The sentences of the format plugin.

use loomcli_core::escape_control_characters;

use crate::wording::shown;

#[loomcli_core::messages(module = "format")]
mod sentences {
    pub(super) const FIELDS_ISSUE: &str =
        "Supply field names separated by commas, such as name,size.";

    pub(super) fn format_issue(names: &[String]) -> String {
        format!(
            "Supply one of {}.",
            joined(names.iter().map(String::as_str), ", ")
        )
    }

    fn joined<'a>(names: impl Iterator<Item = &'a str>, separator: &str) -> String {
        names
            .map(escape_control_characters)
            .collect::<Vec<_>>()
            .join(separator)
    }

    fn quoted(name: &str) -> String {
        format!("\"{}\"", escape_control_characters(name))
    }

    pub(super) fn fields_need_encoding(spelling: &str, format: &str, views: &[String]) -> String {
        let fields = quoted(spelling);
        let view_list = || views.iter().map(String::as_str);
        let named = joined(view_list(), " and ");
        let choices = joined(view_list(), " or ");
        let format = quoted(format);
        format!(
            "Option {fields} applies only to the {named} output the formatter provides. Remove the option, or select {choices} with {format}."
        )
    }

    pub(super) fn fields_without_selector(spelling: &str, views: &[String]) -> String {
        let fields = quoted(spelling);
        let named = joined(views.iter().map(String::as_str), " and ");
        format!(
            "Option {fields} applies only to the {named} output the formatter provides. Remove the option."
        )
    }

    /// The fields an operator named, each quoted, joined as a list.
    fn shown_fields(fields: &[&str]) -> String {
        fields
            .iter()
            .map(|name| format!("\"{}\"", shown(name)))
            .collect::<Vec<_>>()
            .join(", ")
    }

    /// The opening of the warnings below, naming the fields the output or the first row lacks.
    fn named_fields(spelling: &str, unknown: &[&str]) -> String {
        let option = shown(spelling);
        let fields = shown_fields(unknown);
        format!("Option \"{option}\" names {fields}")
    }

    /// The keys an output or a row holds, as the warnings below list them.
    fn held_names(available: &[&str]) -> String {
        available
            .iter()
            .map(|name| shown(name))
            .collect::<Vec<_>>()
            .join(", ")
    }

    /// The warning for `--fields` naming keys the output does not hold, with the keys it does
    /// hold. The action has already run, so it asks for no correction, which would invite a repeat
    /// of the effect.
    pub(super) fn unknown_fields(spelling: &str, unknown: &[&str], available: &[&str]) -> String {
        let named = named_fields(spelling, unknown);
        let held = held_names(available);
        format!("{named}, which the output does not hold. The output holds {held}.")
    }

    /// The warning for `--fields` naming keys of an output that holds no keys at all.
    pub(super) fn no_fields_held(spelling: &str, unknown: &[&str]) -> String {
        let named = named_fields(spelling, unknown);
        format!("{named}, but the output holds no fields.")
    }

    /// The `unknown_fields` warning under rows, where the first row alone is judged.
    pub(super) fn unknown_row_fields(
        spelling: &str,
        unknown: &[&str],
        available: &[&str],
    ) -> String {
        let named = named_fields(spelling, unknown);
        let held = held_names(available);
        format!("{named}, which the first row does not hold. The first row holds {held}.")
    }

    /// The `no_fields_held` warning under rows, where the first row alone is judged.
    pub(super) fn no_row_fields_held(spelling: &str, unknown: &[&str]) -> String {
        let named = named_fields(spelling, unknown);
        format!("{named}, but the first row holds no fields.")
    }

    /// The warning for `--fields` over a value, an element, or a row that is not an object.
    pub(super) fn fields_need_objects(spelling: &str, kind: &str) -> String {
        let fields = shown(spelling);
        let kind = shown(kind);
        format!(
            "Option \"{fields}\" selects fields of objects, but the output holds {kind}, which is printed unchanged."
        )
    }
}
