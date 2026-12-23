//! The formatter selects a result view and projects the requested fields.
//!
//! The `format` feature is the plugin. The `format-views` feature is the machine views alone,
//! which install nothing and render as ordinary views.

#[cfg(feature = "format")]
mod fields;
#[cfg(feature = "format")]
pub(crate) mod messages;
#[cfg(feature = "format")]
mod name;
#[cfg(feature = "format-views")]
pub mod views;

#[cfg(feature = "format")]
mod plugin {
    use std::pin::pin;

    use loomcli_core::{
        Activation, AnyPlugin, AttachedCommand, AttachedViews, Error, FailureForm,
        MiddlewareContext, Next, NoOptions, Opt, Out, Outcome, Phrase, Plugin, ResultKindName,
        ResultNode, encode_failure,
    };
    use serde::Serialize;
    use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

    use super::fields::{FieldList, PROVIDED_VIEWS, select_fields};
    use super::name::FormatName;
    use super::views::{json, jsonl, jsonl_rows};
    use crate::PACKAGE_NAME;
    use crate::encode::{escape_controls, stringify};

    /// The formatter's settings builder.
    #[must_use]
    pub struct Format {
        short: Option<char>,
    }

    /// The formatter declares `--format` on Commands with results and `--fields` where it
    /// adds a missing `json` or `jsonl` view. It hides both options on groups and supplies
    /// failure encoders for both media types.
    pub fn format() -> Format {
        Format { short: None }
    }

    impl Format {
        /// Gives `--format` a short spelling, one ASCII letter. Any other character is the
        /// `option-config` fault when the hook declares the option at graph build.
        pub fn short(self, letter: char) -> Self {
            Format {
                short: Some(letter),
            }
        }

        /// The plugin, with the chosen short spelling for `--format`.
        pub fn plugin(self) -> Plugin {
            let short = self.short;
            Plugin::new(format!("{PACKAGE_NAME}/format"))
                .failure_encoders([
                    encode_failure("application/json", error_line),
                    encode_failure("application/jsonl", error_line),
                ])
                .middleware(Activation::Always, select_view)
                .on_command_attach(move |command| attach(command, short))
        }
    }

    impl From<Format> for AnyPlugin {
        fn from(settings: Format) -> Self {
            settings.plugin().into()
        }
    }

    /// The failure line's shape: `{"error": <form>}`.
    #[derive(Serialize)]
    struct ErrorLine<'a> {
        error: &'a FailureForm,
    }

    /// One line on stderr: `{"error":{"code":..,"exitCode":..,"message":..,"hints":[..]}}` and a
    /// newline, with DEL and the C1 controls escaped as the views escape them.
    fn error_line(form: &FailureForm) -> Result<String, Error> {
        let text = stringify(&ErrorLine { error: form }, false)?;
        Ok(format!("{}\n", escape_controls(&text)))
    }

    /// Adds missing machine views and remembers their names for field selection.
    fn attach(command: &mut AttachedCommand, short: Option<char>) -> Result<(), Error> {
        let Some(result) = command.result() else {
            if !command.has_action() {
                let names = ["json", "jsonl"].map(str::to_owned).to_vec();
                declare_format(command, names, "Select the output format.", short, true)?;
                declare_fields(command, true)?;
            }
            return Ok(());
        };
        let description = format_description(&result);
        let mut names = result.views;
        let mut provided = Vec::new();
        let mut added = AttachedViews::new();
        if !names.iter().any(|name| name == "json") {
            added = added.view("json", json::<serde_json::Value>());
            provided.push("json".to_owned());
        }
        if !names.iter().any(|name| name == "jsonl") {
            added = if result.kind == ResultKindName::Rows {
                added.view("jsonl", jsonl_rows::<serde_json::Value>())
            } else {
                added.view("jsonl", jsonl::<serde_json::Value>())
            };
            provided.push("jsonl".to_owned());
        }
        let with_fields = !provided.is_empty();
        if with_fields {
            command.views(added)?;
        }
        names.extend(provided.iter().cloned());
        command.extend([PROVIDED_VIEWS.value(provided)])?;
        declare_format(command, names, &description, short, false)?;
        if with_fields {
            declare_fields(command, false)?;
        }
        Ok(())
    }

    /// The `--format` line: the one default when a terminal and a pipe render the same view, and
    /// both views otherwise, so help, the references, the man page, completion, and the manifest
    /// say one sentence.
    fn format_description(result: &ResultNode) -> String {
        let default = loomcli_core::escape_control_characters(&result.default);
        if result.piped == result.default {
            return format!("Select the output format, {default} by default.");
        }
        let piped = loomcli_core::escape_control_characters(&result.piped);
        format!("Select the output format, {default} on a terminal and {piped} otherwise.")
    }

    fn declare_format(
        command: &mut AttachedCommand,
        names: Vec<String>,
        description: &str,
        short: Option<char>,
        hidden: bool,
    ) -> Result<(), Error> {
        let mut option = Opt::string()
            .control()
            .description(description)
            .validate(FormatName::over(names));
        if let Some(letter) = short {
            option = option.short(letter);
        }
        if hidden {
            option = option.hidden();
        }
        command.option("format", option)?;
        Ok(())
    }

    fn declare_fields(command: &mut AttachedCommand, hidden: bool) -> Result<(), Error> {
        let mut fields = Opt::string()
            .control()
            .multiple()
            .description("Select top-level fields of json and jsonl output, as a comma list.")
            .validate(FieldList);
        if hidden {
            fields = fields.hidden();
        }
        command.option("fields", fields)?;
        Ok(())
    }

    /// Copies a supplied `--format` into the run's view. The option is hook-declared and
    /// `own_options` holds it whenever it validated, a held fault on another input included, so the
    /// selection stands for the failure too.
    async fn select_view(context: MiddlewareContext<NoOptions>, next: Next) -> Outcome {
        let selected = if context.unknown_command.is_some()
            && (!context.command.has_action || context.command.result.is_some())
        {
            context.routing_option::<Option<String>>("format")?
        } else if context.own_options.validated("format") {
            context.own_options.option::<Option<String>>("format")?
        } else {
            None
        };
        if let Some(name) = selected {
            if context.view().is_some() {
                context.select_view(&name);
            } else if let Some(media_type) = match name.as_str() {
                "json" => Some("application/json"),
                "jsonl" => Some("application/jsonl"),
                _ => None,
            } {
                context.set_media_type(media_type);
            }
        }
        // With both views already declared, a local `fields` belongs to the author.
        if context.own_options.validated("fields") {
            let (sender, warnings) = unbounded_channel();
            select_fields(&context, sender)?;
            return run_with_warnings(&context.out, next, warnings).await;
        }
        next.run().await?;
        Ok(())
    }

    /// Continues the run and writes each warning as the field selection sends it, so a warning
    /// about the first row is on stderr while the source is still open.
    async fn run_with_warnings(
        out: &Out,
        next: Next,
        mut warnings: UnboundedReceiver<Phrase>,
    ) -> Outcome {
        let mut rest = pin!(next.run());
        let settled = loop {
            tokio::select! {
                biased;
                Some(warning) = warnings.recv() => write_warning(out, &warning).await,
                settled = &mut rest => break settled,
            }
        };
        while let Ok(warning) = warnings.try_recv() {
            write_warning(out, &warning).await;
        }
        settled?;
        Ok(())
    }

    /// Lets a failed write go: the run reports a stream that refused it as any failed write.
    async fn write_warning(out: &Out, warning: &Phrase) {
        let _ = out.warn(warning).await;
    }
}

#[cfg(feature = "format")]
pub use plugin::{Format, format};
#[cfg(feature = "format-views")]
pub use views::{json, json_mapped, jsonl, jsonl_mapped, jsonl_rows, jsonl_rows_mapped};
