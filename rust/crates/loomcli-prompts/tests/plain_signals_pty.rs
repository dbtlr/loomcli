//! The real-terminal cases from `v0.20.0:packages/prompts/tests/plain-signals-pty.test.ts`.

#![cfg(unix)]
#![allow(clippy::unwrap_used, clippy::panic)]

#[path = "../../../test-support/pty/fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "../../../test-support/pty/mod.rs"]
mod pty;

use std::future::{Future, poll_fn};
use std::pin::pin;
use std::process;
use std::sync::Arc;
use std::task::Poll;

use loomcli_core::{
    Application, BackgroundPolicy, Context, Error, InputStream, Opt, ProcessFields,
    RenderingPolicy, RunOptions, Switch, process_handle,
};
use loomcli_prompts::{SecretSettings, TextSettings, Verbatim, secret, text};
use pty::Pty;
use serde_json::json;

const PROMPT: &str = "@@PROMPT@@ ";

/// Starts the fixture in an interactive shell so a real foreground job receives the keys.
fn shell(scenario: &str) -> Pty {
    let mut tty = fixture::shell(scenario, 80, 30, PROMPT);
    fixture::start_in_shell(&mut tty, "");
    tty
}

/// Reads the status from zsh after it has regained the terminal.
fn status(tty: &mut Pty, expected: u8) {
    fixture::expect(tty, PROMPT);
    tty.send("print -r -- \"EXIT:$?:END\"\n").unwrap();
    let result = fixture::expect(tty, "EXIT:<->:END");
    assert!(
        result.ends_with(&format!("EXIT:{expected}:END")),
        "{result:?}"
    );
}

fn interrupt(scenario: &str, row: &str) {
    let mut tty = shell(scenario);
    fixture::expect(&mut tty, row);
    tty.send([3]).unwrap();
    let result = fixture::expect(&mut tty, "SHUTDOWN raw:(true|false)");
    assert!(result.contains("· cancelled"), "{result:?}");
    assert!(result.ends_with("SHUTDOWN raw:false"), "{result:?}");
    status(&mut tty, 130);
}

#[test]
fn ctrl_c_at_a_plain_secret_cancels_restores_raw_mode_and_exits_130() {
    interrupt("plain-secret", "Token: ");
}

#[test]
fn ctrl_c_at_plain_text_cancels_restores_raw_mode_and_exits_130() {
    interrupt("plain-text", "Name: ");
}

#[test]
fn ctrl_c_at_a_redrawn_secret_cancels_restores_raw_mode_and_exits_130() {
    interrupt("redraw-secret", "Token*›");
}

#[test]
fn ctrl_c_at_redrawn_text_cancels_restores_raw_mode_and_exits_130() {
    interrupt("redraw-text", "Name*›");
}

#[test]
fn ctrl_z_restores_the_terminal_and_fg_resumes_a_plain_secret_without_echo() {
    let mut tty = shell("plain-secret");
    fixture::expect(&mut tty, "Token: ");
    tty.send([26]).unwrap();
    fixture::expect(&mut tty, "SUSPEND raw:false");
    fixture::expect(&mut tty, "suspended");
    fixture::expect(&mut tty, PROMPT);
    tty.send("fg\r").unwrap();
    fixture::expect(&mut tty, "RESUME raw:true");
    let mut result = fixture::expect(&mut tty, "Token: ");
    tty.send("hunter2\r").unwrap();
    result.push_str(&fixture::expect(&mut tty, "DONE raw:(true|false)"));
    assert!(
        result.contains("ANSWER:\"hunter2\" raw:false"),
        "{result:?}"
    );
    assert_eq!(result.matches("hunter2").count(), 1, "{result:?}");
    assert_eq!(result.matches("Token: ").count(), 1, "{result:?}");
    assert!(result.ends_with("DONE raw:false"), "{result:?}");
    status(&mut tty, 0);
}

#[test]
fn a_secret_typed_ahead_stays_hidden_and_discards_the_rest_of_its_read() {
    let mut tty = shell("plain-typed-ahead");
    fixture::expect(&mut tty, "Name: ");
    tty.send("bob\rhunter2\rlater\r").unwrap();
    let mut result = fixture::expect(&mut tty, "After: ");
    tty.send("x\r").unwrap();
    result.push_str(&fixture::expect(&mut tty, "DONE raw:(true|false)"));
    let result = result.replace("\r\n", "\n");
    assert!(result.starts_with("bob\nToken: \nAfter: "), "{result:?}");
    assert!(
        result.contains("ANSWER:[\"bob\",7,\"x\"] raw:false"),
        "{result:?}"
    );
    assert!(!result.contains("hunter2"), "{result:?}");
    assert!(!result.contains("later"), "{result:?}");
    assert!(result.ends_with("DONE raw:false"), "{result:?}");
    status(&mut tty, 0);
}

#[test]
fn abrupt_rust_exit_with_a_pending_plain_secret_leaves_the_terminal_raw() {
    let mut tty = fixture::shell("plain-exit", 80, 30, PROMPT);
    // Inspect the terminal as soon as the foreground job exits, before zsh prompts again.
    fixture::start_in_shell(
        &mut tty,
        r#"; print -r -- "EXIT:$?:END"; stty -a; print -r -- '@@MODES-END@@'"#,
    );
    // std::process::exit bypasses Loom's entry points and Rust has no process exit event.
    assert_eq!(
        fixture::expect(&mut tty, "EXIT:<->:END"),
        "Token: EXIT:0:END"
    );
    let modes = fixture::expect(&mut tty, "@@MODES-END@@");
    for flag in ["-echo", "-icanon", "-isig"] {
        assert!(
            modes
                .split([' ', '\t', '\r', '\n', ';'])
                .any(|word| word == flag),
            "Expected {flag} after exit: {modes:?}"
        );
    }
    fixture::expect(&mut tty, PROMPT);
}

#[tokio::test]
async fn terminal_fixture() {
    let Some(scenario) = fixture::scenario() else {
        return;
    };
    fixture::begin();
    let argv = if scenario.starts_with("plain-") {
        &["--plain"][..]
    } else {
        &[]
    };
    let handle = process_handle(ProcessFields::new().argv(argv.iter().copied()));
    let stdin = handle.stdin();
    let code = Application::new("signals")
        .global_option("plain", Opt::boolean().plain())
        .rendering(
            RenderingPolicy::new()
                .background(BackgroundPolicy::Dark)
                .color(Switch::Never)
                .modifiers(Switch::Never),
        )
        .action(move |ctx| ask(ctx, scenario.clone()))
        .run(RunOptions::new().process(handle))
        .await;
    assert_eq!(code.get(), 0);
    report("DONE", &stdin);
}

/// Measures raw mode after the question's signal handlers, and after each answer and run.
async fn ask(ctx: Context, scenario: String) -> Result<(), Error> {
    let stdin = ctx.host.stdin();
    let input = Arc::clone(&stdin);
    let _shutdown = ctx.on_shutdown(move |_| report("SHUTDOWN", &input));
    let input = Arc::clone(&stdin);
    let _suspend = ctx.on_suspend(move || report("SUSPEND", &input));
    let answer = if scenario.ends_with("-text") {
        let asking = text(&ctx, TextSettings::new("Name"), Verbatim);
        let input = Arc::clone(&stdin);
        let _resume = ctx.on_resume(move || report("RESUME", &input));
        json!(asking.await?)
    } else if scenario == "plain-typed-ahead" {
        let name = text(&ctx, TextSettings::new("Name"), Verbatim).await?;
        let token = secret(&ctx, SecretSettings::new("Token"), Verbatim).await?;
        let after = text(&ctx, TextSettings::new("After"), Verbatim).await?;
        json!([name, token.len(), after])
    } else {
        let asking = secret(&ctx, SecretSettings::new("Token"), Verbatim);
        let input = Arc::clone(&stdin);
        let _resume = ctx.on_resume(move || report("RESUME", &input));
        if scenario == "plain-exit" {
            // The first poll prints the asking row and leaves the question waiting for input.
            let mut asking = pin!(asking);
            poll_fn(|cx| {
                assert!(asking.as_mut().poll(cx).is_pending());
                Poll::Ready(())
            })
            .await;
            assert!(stdin.is_raw());
            process::exit(0);
        }
        json!(asking.await?)
    };
    report(&format!("ANSWER:{answer}"), &stdin);
    Ok(())
}

/// Writes directly to stderr so signal handlers can report without an async write.
fn report(label: &str, stdin: &Arc<dyn InputStream>) {
    eprintln!("{label} raw:{}", stdin.is_raw());
}
