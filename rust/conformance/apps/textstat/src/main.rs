//! The textstat binary.
#![forbid(unsafe_code)]

fn main() -> std::process::ExitCode {
    textstat::textstat().main()
}
