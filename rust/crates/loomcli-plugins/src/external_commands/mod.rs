//! Runs a program from PATH for the first unknown word of an argv invocation.

pub(crate) mod messages;
mod search;
mod system_error;

use std::path::PathBuf;

use loomcli_core::{
    Activation, ChildExit, ChildStream, ExitCode, InvokedBy, LogFields, MiddlewareContext, Next,
    NoOptions, Outcome, Plugin, SpawnOptions, escape_control_characters, is_portable_name,
};

use crate::PACKAGE_NAME;

/// Lets an operator extend an application with an executable named `<application>-<word>` on
/// PATH. A declared Command takes precedence. External commands run only for the first word of
/// an argv invocation. The child receives the words after it and supplies the run's exit code.
pub fn external_commands() -> Plugin<NoOptions> {
    Plugin::new(format!("{PACKAGE_NAME}/external-commands"))
        .middleware(Activation::Always, middleware)
}

async fn middleware(ctx: MiddlewareContext<NoOptions>, next: Next) -> Outcome {
    let Some((found, rest)) = program_for(&ctx) else {
        return next.run().await.map(|_| ());
    };
    // A child starts by text, so a path with none that names it is refused.
    let Some(program) = found.to_str() else {
        return Err(ctx
            .out
            .fatal(messages::program_not_utf8(&ctx.graph.name, &found)));
    };
    // Spawn arguments are text. Never forward a display spelling as a filename.
    let rest = rest
        .iter()
        .map(|word| word.to_str())
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| loomcli_core::InputError::new(messages::UTF8_ARGUMENTS, vec![]))?;
    ctx.log.debug(
        messages::RUNNING,
        LogFields::new().field("program", escape_control_characters(program)),
    );
    let ended = ctx
        .out
        .lend_terminal(|| async {
            let options = SpawnOptions::new()
                .inherit_stdin()
                .stdout(ChildStream::Inherit)
                .stderr(ChildStream::Inherit)
                .signal(ctx.signal.token());
            let ended = ctx
                .host
                .spawn(program, rest.iter().copied(), options.clone())
                .exited()
                .await;
            let ChildExit::Unstarted { error } = &ended else {
                return ended;
            };
            if ctx.host.platform != "linux"
                || system_error::start_code(error).as_deref() != Some("ENOEXEC")
            {
                return ended;
            }

            let args = std::iter::once(program).chain(rest);
            match ctx.host.spawn("/bin/sh", args, options).exited().await {
                ChildExit::Unstarted { .. } => ended,
                shell => shell,
            }
        })
        .await;
    let code = match ended {
        ChildExit::Exited { code, .. } => u8::try_from(code).unwrap_or(1),
        ChildExit::Unstarted { error } => {
            let code = system_error::start_code(&error);
            return Err(ctx.out.fatal(messages::cannot_run(
                &ctx.graph.name,
                program,
                code.as_deref(),
            )));
        }
        _ => 1,
    };
    ctx.set_exit_code(ExitCode::new(code));
    Ok(())
}

fn program_for(ctx: &MiddlewareContext<NoOptions>) -> Option<(PathBuf, &[std::ffi::OsString])> {
    let unknown = ctx.unknown_command.as_deref()?;
    let (first, rest) = ctx.host.argv.split_first()?;
    let word = unknown.word.to_str()?;
    // The same spelling can appear first and again as an unknown word beneath a group.
    if ctx.invoked_by != InvokedBy::Argv
        || first != word
        || rest.len() != unknown.rest.len()
        || !is_portable_name(word)
    {
        return None;
    }
    let name = format!("{}-{word}", ctx.graph.name);
    let program = search::find_program(&name, &ctx.host, &ctx.log)?;
    Some((program, &unknown.rest))
}
