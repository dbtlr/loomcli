//! The sentences of the format plugin.

use loomcli_core::escape_control_characters;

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
        if views.is_empty() {
            return format!(
                "Option {fields} applies only to output the formatter provides, and the formatter provides none here. Remove the option."
            );
        }
        let view_list = || views.iter().map(String::as_str);
        let named = joined(view_list(), " and ");
        let choices = joined(view_list(), " or ");
        let format = quoted(format);
        format!(
            "Option {fields} applies only to the {named} output the formatter provides. Remove the option, or select {choices} with {format}."
        )
    }

    pub(super) fn unknown_fields(spelling: &str, unknown: &[&str], available: &[&str]) -> String {
        let fields = quoted(spelling);
        let unknown = escape_control_characters(
            &unknown
                .iter()
                .map(|name| quoted(name))
                .collect::<Vec<_>>()
                .join(", "),
        );
        if available.is_empty() {
            return format!(
                "Option {fields} names {unknown}, but the output holds no fields. Remove the option."
            );
        }
        let available = joined(available.iter().copied(), ", ");
        format!(
            "Option {fields} names {unknown}, which the output does not hold. Supply fields from {available}."
        )
    }

    pub(super) fn fields_need_objects(spelling: &str, kind: &str) -> String {
        let fields = quoted(spelling);
        let kind = escape_control_characters(kind);
        format!(
            "Option {fields} selects fields of objects, but the output holds {kind}. Remove the option."
        )
    }
}
