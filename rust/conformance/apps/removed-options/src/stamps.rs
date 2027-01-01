//! A plugin that knows nothing of edits. Its Command prints what it reads of its own options.

use loomcli_core::{Activation, Command, Context, Inputs, MiddlewareContext, Plugin};

#[derive(Inputs)]
pub struct StampsOptions {
    /// Record this run.
    #[option]
    pub audit: bool,
    /// Show each step.
    #[option(count)]
    pub trace: u32,
    /// Choose a mode.
    #[option(default = "plain", env = "STAMPS_MODE")]
    pub mode: String,
    /// Skip the cache.
    #[option(polarity = "negative")]
    pub cache: bool,
    /// Stop after this many.
    #[option(env = "STAMPS_LIMIT")]
    pub limit: Option<String>,
}

/// The options the plugin attaches to each Command.
#[derive(Inputs)]
#[inputs(option_set, requires("group", "stamp"))]
pub struct StampOptions {
    /// Label this run.
    #[option]
    pub stamp: Option<String>,
    /// Group runs.
    #[option]
    pub group: Option<String>,
}

pub fn stamps() -> Plugin<StampsOptions, StampOptions> {
    let show = Command::new("stamps")
        .description("Show what the plugin reads.")
        .action(|ctx: Context| async move {
            let own: StampsOptions = ctx.globals()?;
            let lines = [
                format!("audit={}", own.audit),
                format!("trace={}", own.trace),
                format!("mode={}", own.mode),
                format!("cache={}", own.cache),
                format!("limit={}", own.limit.as_deref().unwrap_or("none")),
            ];
            ctx.out.print(&lines.join("\n")).await
        });
    Plugin::typed("@fixture/stamps")
        .commands([show])
        .middleware(
            Activation::options(["audit", "trace"]),
            |ctx: MiddlewareContext<StampsOptions>, next| async move {
                let trace: u32 = ctx.option("trace")?;
                ctx.out.info(&format!("stamps: trace {trace}")).await?;
                next.run().await?;
                Ok(())
            },
        )
}
