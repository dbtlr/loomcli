use cookbook::stream::{rows, stream};
fn main() -> std::process::ExitCode {
    stream(rows).main()
}
