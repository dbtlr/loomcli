//! Test an action in isolation: the entry point declares the application and runs it.

use loomcli_core::Application;
use test_an_action::{Title, slugify};

fn main() -> std::process::ExitCode {
    Application::new("slugify")
        .description("Make a slug from a title.")
        .inputs::<Title>()
        .action(slugify)
        .main()
}
