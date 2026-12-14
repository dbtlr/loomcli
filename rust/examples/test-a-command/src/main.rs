//! Test a command in process: the entry point runs the application on the current process.

fn main() -> std::process::ExitCode {
    test_a_command::application().main()
}
