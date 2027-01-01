//! Calls `list` from code, and names the connection in the call.

use host_selected_connection::{application, report_calls};
use loomcli_core::{InvocationOutcome, InvocationValues, InvokeOptions};

#[tokio::main(flavor = "current_thread")]
async fn main() {
    // Code that calls the application names the connection itself. This is not command-line input.
    let values = InvocationValues::new().option("connection", "billing");
    let outcome = application()
        .invoke(&["list"], values, InvokeOptions::new(), None)
        .await;
    if let InvocationOutcome::Completed { output, .. } = outcome {
        print!("{output}");
    }
    report_calls();
}
