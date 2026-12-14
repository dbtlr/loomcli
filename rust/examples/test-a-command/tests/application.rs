//! Tests for the lesson application: its assembly, and one run on a mock process.

use loomcli_core::RunOptions;
use loomcli_testing::{MockFields, assert_assembles, mock_process};
use test_a_command::application;

#[test]
fn the_application_assembles() {
    // The helper panics with each fault's diagnostic, so no panic is the assertion.
    assert_assembles(&application());
}

#[tokio::test(flavor = "current_thread")]
async fn hello_greets_the_name_it_is_given() {
    // The mock supplies the arguments an operator would type, and reads nothing from the real process.
    let process = mock_process(MockFields::new().argv(["hello", "Ada"]));

    let code = application()
        .run(RunOptions::new().process(process.clone()))
        .await;

    assert_eq!(code.get(), 0);
    assert_eq!(process.stdout_text(), "Hello, Ada!\n");
}
