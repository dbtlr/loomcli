//! Give command-line and MCP callers different choices: each Command of `desk` decides who may
//! supply its connection and its workspace.

mod app;
mod service;

fn main() -> std::process::ExitCode {
    let code = app::application().main();
    service::report_calls();
    code
}
