//! The direct Loom command.
fn main() -> std::process::ExitCode {
    loomcli::launch(std::env::args_os().skip(1))
}
