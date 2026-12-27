//! Cargo inserts the subcommand name before the operator's arguments.
fn main() -> std::process::ExitCode {
    let mut args = std::env::args_os().skip(1).peekable();
    args.next_if(|word| word == "loom");
    loomcli::launch(args)
}
