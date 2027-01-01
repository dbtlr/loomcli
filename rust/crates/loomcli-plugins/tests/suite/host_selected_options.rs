//! Values the host selects for a run that opens through providers
//! (docs/core/options.md#options-supplied-by-the-host and docs/core/providers.md).
//!
//! Acceptance plan. One application holds a restricted required option of its own, and a plugin's
//! restricted global option and Command, beside the formatter.
//!
//! - One application value reads its bindings again on each run, and no run keeps an earlier choice.
//! - A command line that spells a restricted option, or a run whose host sets no value for the
//!   required option, opens nothing.
//! - The application's option and the plugin's global each read their own variable.

use std::sync::{Arc, Mutex};

use loomcli_core::{
    Application, Command, Context, Error, GroupApplication, Inputs, Opt, Plugin, ProcessHandle,
    Provider, ProviderContext, RowViews, RowsResult, RunOptions, View, ViewContext,
};
use loomcli_plugins::format::format;
use loomcli_testing::{MockFields, mock_process};
use serde::Serialize;

const REGION: &str = "@acme/region";

/// What each provider opened, in order.
type Opened = Arc<Mutex<Vec<String>>>;

#[derive(Inputs)]
struct RegionOptions {
    /// The region to answer from.
    #[option(env = "ACME_REGION")]
    region: Option<String>,
}

#[derive(Serialize)]
struct Row {
    account: String,
}

fn directory(opened: &Opened) -> Provider<Opened> {
    let opened = Arc::clone(opened);
    Provider::new("directory", move |_: ProviderContext| {
        let opened = Arc::clone(&opened);
        async move { Ok::<_, Error>(opened) }
    })
}

fn zone(opened: &Opened) -> Provider<String> {
    let opened = Arc::clone(opened);
    Provider::new("zone", move |context: ProviderContext| {
        let opened = Arc::clone(&opened);
        async move {
            let region = context
                .globals::<RegionOptions>()?
                .region
                .unwrap_or_default();
            opened.lock().unwrap().push(format!("region {region}"));
            Ok::<_, Error>(region)
        }
    })
    .plugin(REGION)
}

/// An application and the record of every connection its two providers opened.
fn kit() -> (GroupApplication, Opened) {
    let opened = Opened::default();
    let ping_zone = zone(&opened);
    let ping = Command::new("ping")
        .uses([&ping_zone])
        .action(move |context: Context| {
            let zone = ping_zone.clone();
            async move {
                let region = context.provided(&zone)?;
                context.out.print(region.as_str()).await
            }
        });
    let regions: Plugin<RegionOptions> = Plugin::new(REGION)
        .options::<RegionOptions>()
        .commands([ping]);

    let accounts = directory(&opened);
    let list = Command::new("list")
        .option(
            "account",
            Opt::string().cli(false).required().env(["ACME_ACCOUNT"]),
        )
        .uses([&accounts])
        .rows(RowViews::new().view(
            "text",
            View::new(|rows: &[Row], _: &ViewContext| {
                rows.iter()
                    .map(|row| format!("{}\n", row.account))
                    .collect::<String>()
            }),
        ))
        .action(move |context: Context<_, RowsResult<Row>>| {
            let directory = accounts.clone();
            async move {
                let account = context
                    .option::<Option<String>>("account")?
                    .unwrap_or_default();
                let opened = context.provided(&directory)?;
                opened.lock().unwrap().push(format!("account {account}"));
                context.out.results(vec![Row { account }]).await
            }
        });

    let app = Application::new("kit")
        .plugins((
            format(),
            regions.with_options(|edits| {
                edits.region.cli(false);
            }),
        ))
        .command(list);
    (app, opened)
}

fn taken(opened: &Opened) -> Vec<String> {
    std::mem::take(&mut *opened.lock().unwrap())
}

/// The exit status, stdout, and stderr of one run.
async fn run(app: &GroupApplication, argv: &[&str], env: &[(&str, &str)]) -> (u8, String, String) {
    let mut fields = MockFields::new().argv(argv.iter().copied());
    for (name, value) in env {
        fields = fields.env(name, value);
    }
    let process = mock_process(fields);
    let handle = Arc::clone(&process) as Arc<dyn ProcessHandle>;
    let code = app.run(RunOptions::new().process(handle)).await;
    (code.get(), process.stdout_text(), process.stderr_text())
}

const HOST: [(&str, &str); 2] = [("ACME_ACCOUNT", "first"), ("ACME_REGION", "north")];

#[tokio::test]
async fn one_application_value_follows_the_host_from_run_to_run() {
    let (app, opened) = kit();
    let printed = |text: &str| (0, format!("{text}\n"), String::new());
    assert_eq!(run(&app, &["list"], &HOST).await, printed("first"));
    assert_eq!(
        run(&app, &["list"], &[("ACME_ACCOUNT", "second")]).await,
        printed("second")
    );
    assert_eq!(run(&app, &["list"], &[]).await.0, 2);
    assert_eq!(taken(&opened), ["account first", "account second"]);
}

#[tokio::test]
async fn a_command_line_that_spells_a_restricted_option_opens_nothing() {
    let (app, opened) = kit();
    for (argv, word) in [
        (["list", "--account", "other"], "--account"),
        (["ping", "--region", "other"], "--region"),
    ] {
        let (status, stdout, stderr) = run(&app, &argv, &HOST).await;
        assert_eq!((status, stdout.as_str()), (2, ""), "{word}: {stderr}");
        assert!(
            stderr.starts_with(&format!("kit: Unknown option \"{word}\"")),
            "{stderr}"
        );
    }
    assert!(taken(&opened).is_empty());
}

#[tokio::test]
async fn a_missing_required_binding_names_the_variable_and_opens_nothing() {
    let (app, opened) = kit();
    let (status, stdout, stderr) = run(&app, &["list"], &[("ACME_REGION", "north")]).await;
    assert_eq!((status, stdout.as_str()), (2, ""));
    assert!(
        stderr.starts_with(
            "kit: Option \"account\" is required. Set \"ACME_ACCOUNT\" in the environment.\n"
        ),
        "{stderr}"
    );
    assert!(taken(&opened).is_empty());
}

#[tokio::test]
async fn the_application_option_and_the_plugin_global_each_read_their_own_variable() {
    let (app, opened) = kit();
    assert_eq!(
        run(&app, &["ping"], &HOST).await,
        (0, "north\n".to_owned(), String::new())
    );
    assert_eq!(
        run(&app, &["list", "--format", "json"], &HOST).await,
        (
            0,
            "[\n  {\n    \"account\": \"first\"\n  }\n]\n".to_owned(),
            String::new()
        )
    );
    assert_eq!(taken(&opened), ["region north", "account first"]);
}
