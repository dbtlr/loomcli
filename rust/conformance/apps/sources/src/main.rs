//! Echoes each content source and the option values the run resolved.
#![forbid(unsafe_code)]

use loomcli_core::{
    Application, Content, Context, Inputs, Outcome, RowViews, RowsResult, ThemeMapping, ViewContext,
};
use loomcli_plugins::completion::completion;
use loomcli_plugins::config::extension::{CONFIG_INPUT, ConfigInputFacts};
use loomcli_plugins::config::toml::TOML;
use loomcli_plugins::config::{ConfigurationSettings, Scope, configuration};
use loomcli_plugins::format::format;
use loomcli_plugins::help::help;
use loomcli_plugins::logging::logging;
use loomcli_plugins::suggestions::suggestions;
use loomcli_plugins::table::{Alignment, Column, TableConfig, table};
use loomcli_plugins::theme::loom_theme;
use loomcli_validators::{integer, one_of};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// One source as the action received it, beside the option values the run resolved.
#[derive(Clone, Serialize)]
struct Row {
    level: String,
    limit: i64,
    mark: bool,
    source: String,
    text: String,
}

/// The configuration file's settings. Both keys are optional, and a value the type rejects is
/// dropped, not a failure. `limit` takes a number or a string, which the option's validator reads.
#[derive(Deserialize, Default)]
struct SourcesFile {
    #[allow(dead_code)]
    limit: Option<NumberOrText>,
    #[allow(dead_code)]
    mark: Option<bool>,
}

/// A number or a string, the two shapes `limit` accepts.
#[derive(Deserialize)]
#[serde(untagged)]
enum NumberOrText {
    Number(#[allow(dead_code)] f64),
    Text(#[allow(dead_code)] String),
}

/// The configuration file's JSON Schema, as the reference's schema converts.
fn file_schema() -> Option<serde_json::Map<String, Value>> {
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "limit": { "type": ["number", "string"] },
            "mark": { "type": "boolean" }
        }
    })
    .as_object()
    .cloned()
}

/// The root's inputs: the sources and three options each row repeats.
#[derive(Inputs)]
struct SourcesInputs {
    /// The files and piped text to read. Use - to place stdin.
    #[argument(stdin, required)]
    files: Vec<Content>,
    /// Show each source byte count, read raw, in the text cell.
    #[option]
    bytes: bool,
    /// A level each row repeats.
    #[option(short = 'l', default = "low", validate = one_of(["low", "medium", "high"]))]
    level: String,
    /// Show at most this many rows. `--max` is a second spelling, which binds the same option and
    /// which no listing shows.
    #[option(
        description = "Show at most this many rows.",
        short = 'm',
        aliases = ["max"],
        default = "10",
        env = "SOURCES_LIMIT",
        validate = integer().min(0),
        extensions = [CONFIG_INPUT.value(ConfigInputFacts::path("limit"))]
    )]
    limit: i64,
    /// Mark every row.
    #[option(
        short = 'k',
        env = "SOURCES_MARK",
        extensions = [CONFIG_INPUT.value(ConfigInputFacts::path("mark"))]
    )]
    mark: bool,
}

/// A marked row renders each cell in the theme's highlight token, so forced color shows it.
fn cell(value: &Value, row: &Row, context: &ViewContext) -> String {
    let text = match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    };
    marked(&text, row, context)
}

/// The text cell quotes the source as a JSON string, so a line break or an empty source shows.
fn quoted_cell(value: &Value, row: &Row, context: &ViewContext) -> String {
    marked(&value.to_string(), row, context)
}

/// The cell's text, escaped, in the highlight token when the row is marked.
fn marked(text: &str, row: &Row, context: &ViewContext) -> String {
    let style = &context.style;
    let text = style.escape(text);
    if row.mark {
        style.highlight().apply(&text)
    } else {
        text
    }
}

/// Reads each source in order, so a repeated stdin handle reads what the first one left.
async fn echo(context: Context<SourcesInputs, RowsResult<Row>>) -> Outcome {
    let Context { inputs, out, .. } = context;
    let shown = usize::try_from(inputs.limit).unwrap_or(usize::MAX);
    let mut rows = Vec::new();
    for source in inputs.files.iter().take(shown) {
        rows.push(Row {
            level: inputs.level.clone(),
            limit: inputs.limit,
            mark: inputs.mark,
            source: source.name.clone(),
            text: if inputs.bytes {
                source.bytes().await?.len().to_string()
            } else {
                source.text().await?
            },
        });
    }
    out.results(rows).await?;
    Ok(())
}

fn main() -> std::process::ExitCode {
    // The search runs from the working directory to the directory below home, with no root marker.
    let config = configuration::<SourcesFile>(
        ConfigurationSettings::new(file_schema())
            .file(".sources.{toml,json}")
            .formats(&[TOML])
            .short('c')
            .scopes(&[Scope::Project { root: Vec::new() }, Scope::User]),
    );
    Application::new("sources")
        .plugins((
            help(),
            suggestions(),
            format().short('f'),
            config.plugin,
            logging(),
            loom_theme(ThemeMapping::default()),
            completion(),
        ))
        .description("Echo each source and the options the run resolved.")
        .inputs::<SourcesInputs>()
        .rows(RowViews::<Row>::new().view(
            "table",
            table(TableConfig::new().columns(vec![
                Column::new("source").header("SOURCE").format(cell),
                Column::new("text").header("TEXT").format(quoted_cell),
                Column::new("level").header("LEVEL").format(cell),
                Column::new("limit")
                    .header("LIMIT")
                    .align(Alignment::Right)
                    .format(cell),
                Column::new("mark").header("MARK").format(cell),
            ])),
        ))
        .action(echo)
        .main()
}
