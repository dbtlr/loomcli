//! A bound variable outside UTF-8: the path an option takes keeps its bytes, and an option that
//! takes text rejects them. No case stores such a name except the ones Linux gates, so the rest run
//! on macOS too.

use std::ffi::{OsStr, OsString};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::PathBuf;
use std::sync::Arc;

use loomcli_core::{
    Application, Command, Context, EnvironmentAdditions, EnvironmentContext, Issue, Opt, Plugin,
    RunOptions, State, ValidationContext, Validator,
};
use loomcli_testing::{MockFields, mock_process};

use crate::support::{Ran, usage};

/// Accepts any word as the path its bytes name.
struct Native;

impl Validator for Native {
    type Output = PathBuf;

    fn validate(&self, input: &str, _: &ValidationContext) -> Result<PathBuf, Vec<Issue>> {
        Ok(input.into())
    }

    fn validate_os(&self, input: &OsStr, _: &ValidationContext) -> Result<PathBuf, Vec<Issue>> {
        Ok(input.into())
    }
}

fn native(bytes: &[u8]) -> OsString {
    OsString::from_vec(bytes.to_vec())
}

async fn ran<I, R, S: State>(app: &Application<I, R, S>, fields: MockFields) -> Ran {
    let process = mock_process(fields);
    let code = app
        .run(RunOptions::new().process(Arc::clone(&process) as _))
        .await;
    Ran {
        status: code.get(),
        stdout: process.stdout_text(),
        stderr: process.stderr_text(),
    }
}

fn printed(stdout: &str) -> Ran {
    Ran {
        status: 0,
        stdout: format!("{stdout}\n"),
        stderr: String::new(),
    }
}

/// Each path's bytes as Rust escapes them, so three names that look alike print apart.
fn bytes_of(paths: &[PathBuf]) -> String {
    let names: Vec<String> = paths
        .iter()
        .map(|path| path.as_os_str().as_bytes().escape_ascii().to_string())
        .collect();
    names.join(" ")
}

/// One Command for each kind of option a variable fills with a path.
fn paths() -> Application<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Group> {
    Application::new("notes")
        .command(
            Command::new("one")
                .option(
                    "config",
                    Opt::string()
                        .env(["NOTES_CONFIG", "NOTES_OLD_CONFIG"])
                        .validate(Native),
                )
                .action(|ctx: Context| async move {
                    let config: Option<PathBuf> = ctx.option("config")?;
                    ctx.out.print(bytes_of(config.as_slice())).await
                }),
        )
        .command(
            Command::new("list")
                .option(
                    "file",
                    Opt::string()
                        .multiple()
                        .env(["NOTES_FILES"])
                        .env_delimiter("\u{fffd}")
                        .validate(Native),
                )
                .action(|ctx: Context| async move {
                    let files: Vec<PathBuf> = ctx.option("file")?;
                    ctx.out.print(bytes_of(&files)).await
                }),
        )
        .command(
            Command::new("pair")
                .option(
                    "move",
                    Opt::string()
                        .arity(2)
                        .env(["NOTES_MOVE"])
                        .env_delimiter(":")
                        .validate(Native),
                )
                .action(|ctx: Context| async move {
                    let pair: Option<Vec<PathBuf>> = ctx.option("move")?;
                    ctx.out.print(bytes_of(&pair.unwrap_or_default())).await
                }),
        )
}

#[tokio::test]
async fn a_path_option_receives_the_bytes_its_variable_holds() {
    for (value, expected) in [
        (native(b"bad\xff"), r"bad\xff"),
        (native(b"bad\xfe"), r"bad\xfe"),
        (OsString::from("bad\u{fffd}"), r"bad\xef\xbf\xbd"),
    ] {
        let fields = MockFields::new()
            .argv(["one"])
            .env_os("NOTES_CONFIG", value);
        assert_eq!(ran(&paths(), fields).await, printed(expected));
    }
}

#[tokio::test]
async fn native_values_keep_the_order_of_names_and_tiers() {
    let app = paths();
    let first = MockFields::new()
        .argv(["one"])
        .env_os("NOTES_CONFIG", native(b"new\xff"))
        .env_os("NOTES_OLD_CONFIG", native(b"old\xff"));
    assert_eq!(ran(&app, first.clone()).await, printed(r"new\xff"));
    assert_eq!(
        ran(&app, first.clone().env("NOTES_CONFIG", "")).await,
        printed(r"old\xff")
    );
    assert_eq!(
        ran(&app, first.argv(["one", "--config", "typed"])).await,
        printed("typed")
    );
}

#[tokio::test]
async fn a_delimiter_splits_a_native_value_into_native_words() {
    // The delimiter is the replacement character itself, so decoding the value first would split
    // it at the bytes that name a file.
    let mut files = native(b"a\xff");
    files.push("\u{fffd}");
    files.push(native(b"\xfeb"));
    files.push("\u{fffd}");
    let fields = MockFields::new()
        .argv(["list"])
        .env_os("NOTES_FILES", files);
    assert_eq!(ran(&paths(), fields).await, printed(r"a\xff \xfeb "));

    let fields = MockFields::new()
        .argv(["pair"])
        .env_os("NOTES_MOVE", native(b"a\xff:b\xfe"));
    assert_eq!(ran(&paths(), fields).await, printed(r"a\xff b\xfe"));

    let fields = MockFields::new()
        .argv(["pair"])
        .env_os("NOTES_MOVE", native(b"a\xff"));
    assert_eq!(
        ran(&paths(), fields).await,
        usage("notes: Option \"--move\" (from NOTES_MOVE): Use 2 values separated by \":\".")
    );
}

#[tokio::test]
async fn an_option_that_takes_text_rejects_a_variable_outside_utf8_as_it_rejects_a_word() {
    let app = Application::new("notes")
        .option("title", Opt::string().env(["NOTES_TITLE"]))
        .option(
            "tag",
            Opt::string()
                .multiple()
                .env(["NOTES_TAGS"])
                .env_delimiter(","),
        )
        .option(
            "size",
            Opt::string()
                .arity(2)
                .env(["NOTES_SIZE"])
                .env_delimiter("x"),
        )
        .option("draft", Opt::boolean().env(["NOTES_DRAFT"]))
        .option("depth", Opt::count().env(["NOTES_DEPTH"]))
        .action(|ctx: Context| async move {
            let title: Option<String> = ctx.option("title")?;
            ctx.out.print(title.unwrap_or_default()).await
        });
    for (variable, value, message) in [
        (
            "NOTES_TITLE",
            native(b"bad\xff"),
            "Option \"--title\" (from NOTES_TITLE): Supply valid UTF-8 text.",
        ),
        (
            "NOTES_TAGS",
            native(b"good,bad\xff"),
            "Option \"--tag\" (from NOTES_TAGS) at 1: Supply valid UTF-8 text.",
        ),
        (
            "NOTES_SIZE",
            native(b"800x\xff"),
            "Option \"--size\" (from NOTES_SIZE) at 1: Supply valid UTF-8 text.",
        ),
        (
            "NOTES_DRAFT",
            native(b"true\xff"),
            "Option \"--draft\" (from NOTES_DRAFT): Use true, false, yes, no, y, n, on, off, 1, or 0.",
        ),
        (
            "NOTES_DEPTH",
            native(b"3\xff"),
            "Option \"--depth\" (from NOTES_DEPTH): Use a whole number of 0 or more.",
        ),
    ] {
        let fields = MockFields::new().env_os(variable, value);
        assert_eq!(
            ran(&app, fields).await,
            usage(&format!("notes: {message}")),
            "{variable}"
        );
    }
    let literal = MockFields::new().env_os("NOTES_TITLE", "M\u{fc}nchen \u{fffd}");
    assert_eq!(ran(&app, literal).await, printed("M\u{fc}nchen \u{fffd}"));
}

#[tokio::test]
async fn a_variable_outside_utf8_fails_no_run_that_does_not_read_it() {
    let app = Application::new("notes")
        .command(
            Command::new("add")
                .option("title", Opt::string().env(["NOTES_TITLE"]))
                .action(|ctx: Context| async move {
                    let title: Option<String> = ctx.option("title")?;
                    ctx.out.print(title.unwrap_or_default()).await
                }),
        )
        .command(
            Command::new("list")
                .action(|ctx: Context| async move { ctx.out.print("listed").await }),
        );
    let fields = || {
        MockFields::new()
            .env_os("NOTES_TITLE", native(b"bad\xff"))
            .env_os("UNRELATED", native(b"bad\xff"))
    };
    assert_eq!(ran(&app, fields().argv(["list"])).await, printed("listed"));
    assert_eq!(
        ran(&app, fields().argv(["add", "--title", "typed"])).await,
        printed("typed")
    );
}

// Linux stores a name outside UTF-8 beside the literal U+FFFD spelling.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_content_option_opens_the_file_its_variable_names() {
    use loomcli_core::Content;

    let folder = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("native-env-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let files = [
        (native(b"bad\xff"), "first"),
        (native(b"bad\xfe"), "second"),
        (OsString::from("bad\u{fffd}"), "literal"),
    ];
    for (name, text) in &files {
        std::fs::write(folder.join(name), text).unwrap();
    }
    let app = Application::new("notes")
        .option("source", Opt::content().env(["NOTES_SOURCE"]))
        .action(|ctx: Context| async move {
            let source: Option<Content> = ctx.option("source")?;
            ctx.out.print(source.unwrap().text().await?).await
        });
    for (name, text) in &files {
        let fields = MockFields::new().cwd(&folder).env_os("NOTES_SOURCE", name);
        assert_eq!(ran(&app, fields).await, printed(text), "{name:?}");
    }
    std::fs::remove_dir_all(&folder).unwrap();
}

/// Prints the program words as text, then their bytes.
fn program_words() -> Application<loomcli_core::NoInputs, loomcli_core::NoResult, loomcli_core::Done>
{
    Application::new("notes").action(|ctx: Context| async move {
        let words: Vec<PathBuf> = ctx.host.program_os().iter().map(PathBuf::from).collect();
        ctx.out.print(ctx.host.program.join(" ")).await?;
        ctx.out.print(bytes_of(&words)).await
    })
}

#[tokio::test]
async fn a_program_path_outside_utf8_keeps_its_bytes_beside_its_text() {
    let path = native(b"/opt/bin-\xfd/notes");
    assert_eq!(
        ran(&program_words(), MockFields::new().program_os([path])).await,
        printed("/opt/bin-\u{fffd}/notes\n/opt/bin-\\xfd/notes"),
    );
    // A literal replacement character is the path's own text.
    let spelled = MockFields::new().program(["/opt/bin-\u{fffd}/notes"]);
    assert_eq!(
        ran(&program_words(), spelled).await,
        printed("/opt/bin-\u{fffd}/notes\n/opt/bin-\\xef\\xbf\\xbd/notes"),
    );
}

#[tokio::test]
async fn an_environment_hook_reads_a_variables_exact_bytes() {
    let app = Application::new("notes")
        .plugins([Plugin::new("@acme/bytes").on_environment(
            |context: EnvironmentContext| async move {
                let shown = |name: &str| {
                    context
                        .env_os(name)
                        .map_or("unset".to_owned(), |value| bytes_of(&[value.into()]))
                };
                Ok(EnvironmentAdditions::from([(
                    "SEEN".to_owned(),
                    format!("{} {} {}", shown("DATA"), shown("PLAIN"), shown("NONE")),
                )]))
            },
        )])
        .action(|ctx: Context| async move { ctx.out.print(ctx.host.env["SEEN"].clone()).await });
    let fields = MockFields::new()
        .env_os("DATA", native(b"/data-\xff"))
        .env("PLAIN", "/data-\u{fffd}");
    assert_eq!(
        ran(&app, fields).await,
        printed("/data-\\xff /data-\\xef\\xbf\\xbd unset"),
    );
}
