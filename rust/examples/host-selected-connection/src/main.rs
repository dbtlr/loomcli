//! Runs `desk` on the current process.

use host_selected_connection::{application, report_calls};

fn main() -> std::process::ExitCode {
    let code = application().main();
    report_calls();
    code
}
