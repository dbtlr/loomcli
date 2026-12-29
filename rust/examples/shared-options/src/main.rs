//! Shared options: `list` and `search` take one option set, and `add` does not.

use loomcli_core::{Application, Command, Context, Inputs};
use loomcli_plugins::help::help;

/// The one declaration of the shared options. A Command has them only when its inputs flatten it.
#[derive(Inputs)]
#[inputs(option_set)]
struct Filter {
    /// Include finished tasks.
    #[option]
    done: bool,
    /// Only tasks of this person.
    #[option]
    owner: Option<String>,
}

#[derive(Inputs)]
struct ListInputs {
    #[inputs(flatten)]
    filter: Filter,
}

#[derive(Inputs)]
struct SearchInputs {
    /// The word to look for.
    #[argument]
    word: String,
    #[inputs(flatten)]
    filter: Filter,
}

#[derive(Inputs)]
struct AddInputs {
    /// What to do.
    #[argument]
    title: String,
}

fn main() -> std::process::ExitCode {
    let list = Command::new("list")
        .description("List tasks.")
        .inputs::<ListInputs>()
        .action(|context: Context<ListInputs>| async move {
            let Filter { done, owner } = &context.inputs.filter;
            let owner = owner.as_deref().unwrap_or("anyone");
            context
                .out
                .print(&format!("List tasks: owner={owner}, done={done}"))
                .await
        });

    let search = Command::new("search")
        .description("Search tasks.")
        .inputs::<SearchInputs>()
        .action(|context: Context<SearchInputs>| async move {
            let word = &context.inputs.word;
            let Filter { done, owner } = &context.inputs.filter;
            let owner = owner.as_deref().unwrap_or("anyone");
            context
                .out
                .print(&format!("Search for {word}: owner={owner}, done={done}"))
                .await
        });

    let add = Command::new("add")
        .description("Add a task.")
        .inputs::<AddInputs>()
        .action(|context: Context<AddInputs>| async move {
            context
                .out
                .print(&format!("Added task: {}", context.inputs.title))
                .await
        });

    Application::new("tasks")
        .description("Keep a task list.")
        .plugins((help(),))
        .command(list)
        .command(search)
        .command(add)
        .main()
}
