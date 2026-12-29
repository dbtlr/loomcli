//! Read a setting from a configuration file: `hello.json` supplies `--greeting`.

use loomcli_core::{Application, Context, Inputs, Outcome};
use loomcli_plugins::config::extension::{CONFIG_INPUT, ConfigInputFacts};
use loomcli_plugins::config::{ConfigurationSettings, Scope, configuration};
use serde::Deserialize;

/// The keys of `hello.json`.
#[derive(Deserialize)]
struct Settings {
    #[allow(dead_code)] // The linked option reads it from the file.
    greeting: Option<String>,
}

/// What the greeting reads.
#[derive(Inputs)]
struct GreetingInputs {
    /// The word to greet with.
    // The link: the file's `greeting` key can supply this option.
    #[option(
        default = "Hello",
        extensions = [CONFIG_INPUT.value(ConfigInputFacts::path("greeting"))]
    )]
    greeting: String,
}

async fn greet(context: Context<GreetingInputs>) -> Outcome {
    let greeting = &context.inputs.greeting;
    context.out.print(&format!("{greeting}, world!")).await
}

fn main() -> std::process::ExitCode {
    let config = configuration::<Settings>(
        ConfigurationSettings::new(None)
            .file("hello.json")
            // The project scope alone, so no file of yours in the home folder is read.
            // The walk stops at this project's folder.
            .scopes(&[Scope::Project {
                root: vec!["Cargo.toml".into()],
            }]),
    );
    Application::new("hello")
        .description("Print a greeting.")
        .plugins((config.plugin,))
        .inputs::<GreetingInputs>()
        .action(greet)
        .main()
}
