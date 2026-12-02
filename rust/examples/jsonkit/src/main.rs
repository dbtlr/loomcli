//! The jsonkit binary.
#![forbid(unsafe_code)]

fn main() -> std::process::ExitCode {
    jsonkit::jsonkit().main()
}
