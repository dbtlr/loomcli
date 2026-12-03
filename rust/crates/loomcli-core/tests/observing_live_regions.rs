//! The plugin hook's span, its output channel, and its failure path through public runs.

#![allow(clippy::unwrap_used)]

mod support;

use std::io;
use std::sync::{Arc, Mutex};

use loomcli_core::LiveRegionsState::{Closed, Drawn};
use loomcli_core::{
    Activation, Application, Build, Command, Context, EndState, FatalError, InvocationOutcome,
    InvocationValues, InvokeOptions, LiveRegionsHookContext, LiveRegionsState, NoOptions, Plugin,
    ProcessSignal, RegionOptions, ReleaseFacts, ResultViews, RunOptions, StreamedMessage, View,
    ViewContext,
};
use loomcli_testing::{MockFields, MockProcess, MockTerminal, StreamName, mock_process};
use support::streaming::PollStream;
use support::streams::{Scripted, Seen, Swapped};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

fn on_terminal(fields: MockFields) -> Arc<MockProcess> {
    mock_process(fields.terminal(MockTerminal::new(80, 24).streams([StreamName::Stderr])))
}

fn over(mock: &Arc<MockProcess>) -> RunOptions {
    RunOptions::new().process(mock.clone())
}

fn literal() -> View<str> {
    View::new(|text: &str, _: &ViewContext| text.to_owned())
}

type Calls = Arc<Mutex<Vec<(LiveRegionsState, String)>>>;

fn states(calls: &Calls) -> Vec<LiveRegionsState> {
    calls
        .lock()
        .unwrap()
        .iter()
        .map(|(state, _)| *state)
        .collect()
}

fn recording(mock: &Arc<MockProcess>) -> (Plugin<NoOptions>, Calls) {
    let calls = Calls::default();
    let seen = calls.clone();
    let mock = mock.clone();
    let plugin = Plugin::new("fixture/regions").on_live_regions(move |state, _| {
        seen.lock().unwrap().push((state, mock.stderr_text()));
    });
    (plugin, calls)
}

#[tokio::test]
async fn drawn_precedes_the_first_frame_and_closed_follows_the_closing_bytes() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let seen = calls.clone();
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let seen = seen.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("frame", &literal()).await?;
                assert_eq!(states(&seen), [Drawn]);
                region.end(EndState::Ended, None).await?;
                assert_eq!(states(&seen), [Drawn, Closed]);
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(
        *calls.lock().unwrap(),
        [(Drawn, String::new()), (Closed, "frame\n".to_owned())]
    );
    assert_eq!(mock.stderr_text(), "frame\n");
    assert_eq!(mock.stdout_text(), "");
}

#[tokio::test]
async fn overlapping_regions_share_a_span_and_a_later_region_opens_another() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let seen = calls.clone();
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let seen = seen.clone();
            async move {
                let first = ctx.out.region(RegionOptions::new());
                let second = ctx.out.region(RegionOptions::new());
                first.draw("first", &literal()).await?;
                second.draw("second", &literal()).await?;
                first.end(EndState::Ended, None).await?;
                assert_eq!(states(&seen), [Drawn]);
                second.end(EndState::Ended, None).await?;
                assert_eq!(states(&seen), [Drawn, Closed]);

                let later = ctx.out.region(RegionOptions::new());
                later.draw("later", &literal()).await?;
                later.end(EndState::Ended, None).await
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(states(&calls), [Drawn, Closed, Drawn, Closed]);
    assert_eq!(
        mock.stderr_text(),
        "first\r\x1b[Jfirst\nsecond\r\x1b[1A\x1b[Jfirst\nsecond\nlater\n"
    );
}

#[tokio::test]
async fn a_middlewares_region_closes_its_span_after_the_chain_unwinds() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let seen = calls.clone();
    let around = Plugin::new("fixture/around").middleware(Activation::Always, move |ctx, next| {
        let seen = seen.clone();
        async move {
            ctx.out
                .region(RegionOptions::new())
                .draw("middleware frame", &literal())
                .await?;
            next.run().await?;
            assert_eq!(states(&seen), [Drawn]);
            Ok(())
        }
    });
    let seen = calls.clone();
    let app = Application::new("regions")
        .plugins([plugin, around])
        .action(move |_: Context| {
            assert_eq!(states(&seen), [Drawn]);
            async { Ok(()) }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(states(&calls), [Drawn, Closed]);
    assert_eq!(mock.stderr_text(), "middleware frame\n");
}

#[tokio::test]
async fn an_invoked_command_has_no_span_and_its_parent_keeps_its_span() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let seen = calls.clone();
    let inner = Command::new("inner").action(|ctx: Context| async move {
        let region = ctx.out.region(RegionOptions::new());
        assert!(!region.live());
        region.draw("inner frame", &literal()).await?;
        region.end(EndState::Ended, None).await
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .command(inner)
        .action(move |ctx: Context| {
            let seen = seen.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("outer frame", &literal()).await?;
                let outcome = ctx
                    .invoke(&["inner"], InvocationValues::new(), InvokeOptions::new())
                    .await;
                assert!(matches!(outcome, InvocationOutcome::Completed { .. }));
                assert_eq!(states(&seen), [Drawn]);
                region.end(EndState::Ended, None).await
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(states(&calls), [Drawn, Closed]);
    assert_eq!(mock.stderr_text(), "outer frame\n");
}

#[tokio::test]
async fn a_region_closed_under_an_input_region_holds_the_span_until_both_leave() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let calls = calls.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("frame", &literal()).await?;
                let question = ctx.out.region(RegionOptions::new().input());
                question.draw("question", &literal()).await?;
                region.end(EndState::Ended, None).await?;
                assert_eq!(states(&calls), [Drawn]);
                question.end(EndState::Ended, None).await?;
                assert_eq!(states(&calls), [Drawn, Closed]);
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(
        mock.stderr_text(),
        "frame\r\x1b[Jframe\nquestion\r\x1b[1A\x1b[Jframe\nquestion\n"
    );
}

#[tokio::test]
async fn a_region_closed_during_a_lend_holds_the_span_until_the_lend_ends() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let calls = calls.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("frame", &literal()).await?;
                ctx.out
                    .lend_terminal(|| async {
                        region.end(EndState::Ended, None).await?;
                        assert_eq!(states(&calls), [Drawn]);
                        Ok::<(), loomcli_core::Error>(())
                    })
                    .await?;
                assert_eq!(states(&calls), [Drawn, Closed]);
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(mock.stderr_text(), "frame\n\nframe\n");
}

#[tokio::test]
async fn an_undrawn_region_and_a_manual_draw_open_no_span() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            ctx.out.draw("drawn by hand", &literal()).await?;
            region.end(EndState::Ended, None).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert!(states(&calls).is_empty());
    assert_eq!(mock.stderr_text(), "drawn by hand");
}

#[tokio::test]
async fn a_piped_stderr_calls_no_hook() {
    let mock = mock_process(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new().input());
            region.draw("frame", &literal()).await?;
            region.end(EndState::Ended, None).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert!(states(&calls).is_empty());
    assert_eq!(mock.stderr_text(), "");
}

#[tokio::test]
async fn under_ci_only_an_input_region_opens_a_span() {
    let mock = on_terminal(MockFields::new().env("CI", "true"));
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let calls = calls.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("progress", &literal()).await?;
                region.end(EndState::Ended, None).await?;
                assert!(states(&calls).is_empty());

                let question = ctx.out.region(RegionOptions::new().input());
                question.draw("question", &literal()).await?;
                question.end(EndState::Ended, None).await?;
                assert_eq!(states(&calls), [Drawn, Closed]);
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(mock.stderr_text(), "question\n");
}

#[tokio::test]
async fn a_failing_run_closes_the_span_before_the_report() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            ctx.out
                .region(RegionOptions::new())
                .draw("frame", &literal())
                .await?;
            Err(ctx.out.fatal("The work broke."))
        });
    assert_eq!(app.run(over(&mock)).await.get(), 1);
    assert_eq!(
        *calls.lock().unwrap(),
        [(Drawn, String::new()), (Closed, "frame\n".to_owned())]
    );
    assert_eq!(mock.stderr_text(), "frame\nThe work broke.\n");
}

#[tokio::test]
async fn a_caller_cancelled_run_closes_the_span_and_keeps_130() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let caller = CancellationToken::new();
    let cancel = caller.clone();
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let cancel = cancel.clone();
            async move {
                ctx.out
                    .region(RegionOptions::new())
                    .draw("frame", &literal())
                    .await?;
                cancel.cancel();
                assert!(ctx.signal.is_cancelled());
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock).signal(caller)).await.get(), 130);
    assert_eq!(states(&calls), [Drawn, Closed]);
    assert_eq!(mock.stderr_text(), "frame\n");
}

#[tokio::test]
async fn sigquit_closes_the_span_before_the_shutdown_handlers() {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Development)));
    let calls = Calls::default();
    let seen = calls.clone();
    let recorded = mock.clone();
    // A failure at the forced close is dropped: the process dies by the signal with no report.
    let plugin = Plugin::new("fixture/regions").on_live_regions(move |state, _| {
        seen.lock().unwrap().push((state, recorded.stderr_text()));
        if state == Closed {
            return Err(FatalError::new("The close hook broke."));
        }
        Ok(())
    });
    let observed = calls.clone();
    let handled = Arc::new(Mutex::new(None));
    let from_handler = handled.clone();
    let handler_mock = mock.clone();
    let (ready, waiting) = oneshot::channel();
    let ready = Mutex::new(Some(ready));
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let ready = ready.lock().unwrap().take().unwrap();
            let observed = observed.clone();
            let handler_mock = handler_mock.clone();
            let from_handler = from_handler.clone();
            async move {
                let _registration = ctx.on_shutdown(move |_| {
                    *from_handler.lock().unwrap() =
                        Some((states(&observed), handler_mock.stderr_text()));
                });
                ctx.out
                    .region(RegionOptions::new())
                    .draw("frame", &literal())
                    .await?;
                ready.send(()).unwrap();
                ctx.signal.cancelled().await;
                Ok(())
            }
        });
    let (exit, ()) = tokio::join!(app.run(over(&mock)), async {
        waiting.await.unwrap();
        mock.raise(ProcessSignal::Quit);
        assert_eq!(states(&calls), [Drawn, Closed]);
        assert_eq!(mock.ended_by(), Some(ProcessSignal::Quit));
    });
    assert_eq!(exit.get(), 131);
    assert_eq!(
        *handled.lock().unwrap(),
        Some((vec![Drawn, Closed], "frame\n\x1b[?25h".to_owned()))
    );
    assert_eq!(mock.stderr_text(), "frame\n\x1b[?25h");
}

#[tokio::test]
async fn a_failed_stderr_closes_the_span_before_run_resolves() {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Distributed)));
    let writes = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::new(Mutex::new(Vec::new()));
    let mut handle = Swapped::new(mock.clone());
    handle.stderr = Some(Scripted::refusing(
        1,
        io::ErrorKind::BrokenPipe,
        writes.clone(),
    ));
    let recorded_writes = writes.clone();
    let recorded_states = seen.clone();
    let plugin = Plugin::new("fixture/regions").on_live_regions(move |state, _| {
        recorded_states
            .lock()
            .unwrap()
            .push((state, recorded_writes.lock().unwrap().len()));
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            region.draw("frame", &literal()).await?;
            assert!(region.end(EndState::Ended, None).await.is_err());
            Ok(())
        });
    assert_eq!(
        app.run(RunOptions::new().process(Arc::new(handle)))
            .await
            .get(),
        1
    );
    assert_eq!(*seen.lock().unwrap(), [(Drawn, 0), (Closed, 3)]);
    assert_eq!(
        *writes.lock().unwrap(),
        [
            Seen::Wrote("frame".to_owned()),
            Seen::Refused("\n".to_owned()),
            Seen::Refused("regions: Something went wrong.\n".to_owned()),
        ]
    );
}

#[tokio::test]
async fn a_runs_context_keeps_its_identity_and_concurrent_runs_get_their_own() {
    let first = on_terminal(MockFields::new());
    let second = on_terminal(MockFields::new());
    let contexts = Arc::new(Mutex::new(Vec::new()));
    let seen = contexts.clone();
    let both = Arc::new(tokio::sync::Barrier::new(2));
    let plugin = Plugin::new("fixture/regions").on_live_regions(move |state, context| {
        seen.lock().unwrap().push((state, Arc::clone(context)));
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let both = both.clone();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("frame", &literal()).await?;
                both.wait().await;
                region.end(EndState::Ended, None).await
            }
        });
    let (a, b) = tokio::join!(app.run(over(&first)), app.run(over(&second)));
    assert_eq!((a.get(), b.get()), (0, 0));
    let seen = contexts.lock().unwrap();
    assert_eq!(
        seen.iter().map(|(state, _)| *state).collect::<Vec<_>>(),
        [Drawn, Drawn, Closed, Closed]
    );
    assert!(!Arc::ptr_eq(&seen[0].1, &seen[1].1));
    for (_, drawn) in &seen[..2] {
        assert_eq!(
            seen[2..]
                .iter()
                .filter(|(_, closed)| Arc::ptr_eq(drawn, closed))
                .count(),
            1
        );
    }
    assert_eq!(first.stderr_text(), "frame\n");
    assert_eq!(second.stderr_text(), "frame\n");
}

#[tokio::test]
async fn a_message_through_the_contexts_out_writes_above_the_frame() {
    let mock = on_terminal(MockFields::new());
    let (noted, waiting) = oneshot::channel();
    let noted = Mutex::new(Some(noted));
    let waiting = Mutex::new(Some(waiting));
    let plugin = Plugin::new("fixture/regions").on_live_regions(
        move |state, context: &Arc<LiveRegionsHookContext>| {
            if state == Drawn {
                let mut noted = noted.lock().unwrap().take();
                let mut first = Some("A note from the hook.\n".to_owned());
                let source = PollStream(move |_: &mut std::task::Context<'_>| {
                    if let Some(text) = first.take() {
                        return std::task::Poll::Ready(Some(Ok(text)));
                    }
                    noted.take().unwrap().send(()).unwrap();
                    std::task::Poll::Ready(None)
                });
                drop(context.out.warn(StreamedMessage::new(source)));
            } else if state == Closed {
                drop(
                    context
                        .out
                        .print(support::streaming::chunks(["A print from the hook."])),
                );
            }
        },
    );
    let app = Application::new("regions")
        .plugins([plugin])
        .result(
            ResultViews::new().view("text", View::new(|value: &String, _| format!("{value}\n"))),
        )
        .action(move |ctx| {
            let waiting = waiting.lock().unwrap().take().unwrap();
            async move {
                let region = ctx.out.region(RegionOptions::new());
                region.draw("frame", &literal()).await?;
                waiting.await.unwrap();
                ctx.out.results("result".to_owned()).await?;
                region.end(EndState::Ended, None).await
            }
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(mock.stdout_text(), "result\nA print from the hook.\n");
    assert_eq!(
        mock.stderr_text(),
        "frame\r\x1b[J⚠ A note from the hook.\nframe\r\x1b[Jframe\n"
    );
}

#[tokio::test]
async fn a_failing_hook_stays_installed_runs_before_the_later_hook_and_reports_once() {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Development)));
    let calls = Arc::new(Mutex::new(Vec::new()));
    let earlier = calls.clone();
    let later = calls.clone();
    let faults = Arc::new(Mutex::new(Vec::new()));
    let logged = faults.clone();
    let failing = Plugin::new("fixture/failing").on_live_regions(move |state, _| {
        earlier.lock().unwrap().push(("failing", state));
        Err(FatalError::new(if state == Drawn {
            "The draw hook broke."
        } else {
            "The close hook broke."
        }))
    });
    let working = Plugin::new("fixture/later")
        .on_live_regions(move |state, _| {
            later.lock().unwrap().push(("later", state));
        })
        .on_log(move |event, _| {
            logged
                .lock()
                .unwrap()
                .push(event.defect.as_ref().unwrap().message.clone());
        });
    let app = Application::new("regions")
        .plugins([failing, working])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            region.draw("frame", &literal()).await?;
            region.end(EndState::Ended, None).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 1);
    assert_eq!(
        *calls.lock().unwrap(),
        [
            ("failing", Drawn),
            ("later", Drawn),
            ("failing", Closed),
            ("later", Closed)
        ]
    );
    assert_eq!(*faults.lock().unwrap(), ["The draw hook broke."]);
    let stderr = mock.stderr_text();
    assert!(stderr.starts_with("frame\n"), "{stderr}");
    assert_eq!(
        stderr.matches("@loomcli/core/foreign-throw").count(),
        1,
        "{stderr}"
    );
}

#[tokio::test]
async fn a_failing_hook_in_a_cancelled_run_reports_its_error_and_keeps_130() {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Distributed)));
    let caller = CancellationToken::new();
    let cancel = caller.clone();
    let plugin = Plugin::new("fixture/failing")
        .on_live_regions(|_, _| Err(FatalError::new("The hook broke.")));
    let app = Application::new("regions")
        .plugins([plugin])
        .action(move |ctx: Context| {
            let cancel = cancel.clone();
            async move {
                ctx.out
                    .region(RegionOptions::new())
                    .draw("frame", &literal())
                    .await?;
                cancel.cancel();
                Ok(())
            }
        });
    assert_eq!(app.run(over(&mock).signal(caller)).await.get(), 130);
    assert_eq!(
        mock.stderr_text(),
        "frame\nregions: Something went wrong.\n"
    );
}

#[tokio::test]
#[allow(clippy::panic)]
async fn a_panicking_hook_unwinds_before_the_first_frames_bytes() {
    let mock = on_terminal(MockFields::new());
    let options = over(&mock);
    let plugin = Plugin::new("fixture/panic").on_live_regions(|_, _| -> loomcli_core::Outcome {
        panic!("A hook invariant broke.");
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            ctx.out
                .region(RegionOptions::new())
                .draw("frame", &literal())
                .await
        });
    let error = tokio::spawn(async move { app.run(options).await })
        .await
        .unwrap_err();
    assert_eq!(
        *error.into_panic().downcast::<&str>().unwrap(),
        "A hook invariant broke."
    );
    assert_eq!(mock.stderr_text(), "");
}

#[tokio::test]
async fn a_note_of_whole_lines_written_at_closed_writes_once() {
    let mock = on_terminal(MockFields::new());
    let closes = Arc::new(Mutex::new(0));
    let counted = closes.clone();
    let plugin = Plugin::new("fixture/regions").on_live_regions(move |state, context| {
        if state == Closed {
            *counted.lock().unwrap() += 1;
            drop(
                context
                    .out
                    .warn(support::streaming::chunks(["A note\n", "at the close.\n"])),
            );
        }
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            region.draw("frame", &literal()).await?;
            region.end(EndState::Ended, None).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert_eq!(*closes.lock().unwrap(), 1);
    assert_eq!(mock.stderr_text(), "frame\n⚠ A note\n  at the close.\n");
    assert_eq!(mock.stdout_text(), "");
}

#[tokio::test]
async fn a_hook_failing_only_at_closed_fails_the_run_with_the_report() {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Distributed)));
    let plugin = Plugin::new("fixture/regions").on_live_regions(|state, _| {
        if state == Closed {
            return Err(FatalError::new("The close hook broke."));
        }
        Ok(())
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            region.draw("frame", &literal()).await?;
            region.end(EndState::Ended, None).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 1);
    assert_eq!(
        mock.stderr_text(),
        "frame\nregions: Something went wrong.\n"
    );
}

#[tokio::test]
async fn a_hook_failing_at_the_close_of_a_region_the_action_left_open_fails_the_run_with_the_report()
 {
    let mock = on_terminal(MockFields::new().release(ReleaseFacts::new(Build::Distributed)));
    let plugin = Plugin::new("fixture/regions").on_live_regions(|state, _| {
        if state == Closed {
            return Err(FatalError::new("The close hook broke."));
        }
        Ok(())
    });
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let region = ctx.out.region(RegionOptions::new());
            region.draw("frame", &literal()).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 1);
    assert_eq!(
        mock.stderr_text(),
        "frame\nregions: Something went wrong.\n"
    );
    assert_eq!(mock.stdout_text(), "");
}

#[tokio::test]
async fn a_streamed_message_of_whole_lines_opens_no_span() {
    let mock = on_terminal(MockFields::new());
    let (plugin, calls) = recording(&mock);
    let app = Application::new("regions")
        .plugins([plugin])
        .action(|ctx: Context| async move {
            let mut part = 0;
            let message =
                StreamedMessage::new(PollStream(move |_: &mut std::task::Context<'_>| {
                    part += 1;
                    std::task::Poll::Ready(match part {
                        1 => Some(Ok("one\n".to_owned())),
                        2 => Some(Ok("two\n".to_owned())),
                        _ => None,
                    })
                }));
            ctx.out.info(message).await
        });
    assert_eq!(app.run(over(&mock)).await.get(), 0);
    assert!(states(&calls).is_empty());
    assert_eq!(mock.stderr_text(), "ℹ one\n  two\n");
    assert_eq!(mock.stdout_text(), "");
}
