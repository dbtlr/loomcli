//! A root that takes arguments and installs no `help` Command, so the word `help` is an argument.
//! Its option sits in a nested help section and carries a default, an environment variable, and a
//! configuration path.
#![forbid(unsafe_code)]

use loomcli_core::{Application, Content, Context, Inputs, Outcome};
use loomcli_plugins::completion::completion;
use loomcli_plugins::config::extension::{CONFIG_INPUT, ConfigInputFacts};
use loomcli_plugins::config::{ConfigurationSettings, Scope, configuration};
use loomcli_plugins::help::extension::{
    CommandExample, HELP_COMMAND, HELP_INPUT, HelpCommandFacts, HelpInputFacts,
};
use loomcli_plugins::help::help;
use loomcli_plugins::manifest::manifest;
use loomcli_plugins::version::version;
use loomcli_validators::one_of;
use serde::Deserialize;
use serde_json::json;

/// The configuration file's settings.
#[derive(Deserialize, Default)]
struct FlatFile {
    #[allow(dead_code)]
    shape: Option<String>,
}

/// The configuration file's JSON Schema, as the reference's schema converts.
fn file_schema() -> Option<serde_json::Map<String, serde_json::Value>> {
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": { "shape": { "type": "string" } }
    })
    .as_object()
    .cloned()
}

/// What the root reads.
#[derive(Inputs)]
struct FlatInputs {
    /// The files and piped text to read. Use - to place stdin.
    #[argument(stdin, required)]
    sources: Vec<Content>,
    /// What to read the sources as.
    #[option(
        short = 'S',
        default = "lines",
        env = "PROJECTIONS_FLAT_SHAPE",
        validate = one_of(["lines", "words"]),
        extensions = [
            CONFIG_INPUT.value(ConfigInputFacts::path("shape")),
            HELP_INPUT.value(HelpInputFacts::new().section(&["Reading", "Shape"])),
        ]
    )]
    #[allow(dead_code)]
    shape: String,
}

/// Prints how many sources the root received.
async fn count_sources(context: Context<FlatInputs>) -> Outcome {
    let count = context.inputs.sources.len();
    context.out.print(&format!("{count} sources")).await
}

fn main() -> std::process::ExitCode {
    // The walk runs to the directory below home, as a lookup with no project marker does.
    let config = configuration::<FlatFile>(
        ConfigurationSettings::new(file_schema())
            .file(".projections-flat.json")
            .short('c')
            .scopes(&[Scope::Project { root: Vec::new() }, Scope::User]),
    );
    Application::new("projections-flat")
        .plugins((
            help(),
            version(),
            manifest().short('M'),
            config.plugin,
            completion(),
        ))
        .description("Read text sources at the root.")
        .version(env!("CARGO_PKG_VERSION"))
        .extend([HELP_COMMAND.value(
            HelpCommandFacts::new()
                .details("Use - to place stdin among the sources.")
                .examples(vec![CommandExample::new("one.txt -")])
                .option_sections(&[&["Reading", "Shape"]]),
        )])
        .inputs::<FlatInputs>()
        .action(count_sources)
        .main()
}
