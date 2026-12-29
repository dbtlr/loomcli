//! Test an action in isolation: the action, apart from the entry point so a test can call it.

use loomcli_core::{Context, Inputs, Outcome};

/// The input `slugify` reads.
#[derive(Inputs)]
pub struct Title {
    /// The title to convert.
    #[argument]
    pub title: String,
}

/// Prints the words of the title in lowercase, joined with hyphens.
pub async fn slugify(context: Context<Title>) -> Outcome {
    let title = context.inputs.title.to_lowercase();
    let words: Vec<&str> = title
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    context.out.print(&words.join("-")).await
}
