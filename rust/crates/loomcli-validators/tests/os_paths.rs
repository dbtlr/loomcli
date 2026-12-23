//! Only a fresh process exercises the OS boundary. Run the same executable as the
//! fixture so libtest never decodes the child's argv before Loom sees it. The child's own
//! environment carries the same bytes, which only the real process handle reads.

#![allow(clippy::unwrap_used)]

mod support;

use std::ffi::{OsStr, OsString};
use std::fs;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::process::{Command as Process, ExitCode, Output};

use loomcli_core::{Application, Arg, Command, Content, Context, Opt};
use loomcli_validators::path;

fn probe() -> ExitCode {
    Application::new("probe")
        .global_option(
            "config",
            Opt::string()
                .short('c')
                .env(["NOTES_CONFIG"])
                .validate(path()),
        )
        .command(
            Command::new("serve")
                .argument("file", Arg::string().validate(path()))
                .action(|ctx: Context| async move {
                    let file = ctx
                        .option::<Option<PathBuf>>("config")?
                        .or(ctx.argument::<Option<PathBuf>>("file")?)
                        .unwrap();
                    if std::env::var_os("LOOM_TEST_PATH_BYTES").is_some() {
                        let name = file.file_name().unwrap();
                        return ctx.out.print(format!("{:?}", name.as_bytes())).await;
                    }
                    ctx.out.print(fs::read_to_string(file)?).await
                }),
        )
        .command(
            Command::new("read")
                .argument("source", Arg::content().required())
                .action(|ctx: Context| async move {
                    let content = ctx.argument::<Option<Content>>("source")?.unwrap();
                    ctx.out.print(content.text().await?).await
                }),
        )
        .command(
            Command::new("label")
                .option("title", Opt::string().env(["NOTES_TITLE"]))
                .action(|ctx: Context| async move {
                    ctx.out
                        .print(ctx.option::<Option<String>>("title")?.unwrap())
                        .await
                }),
        )
        .main()
}

fn run(dir: &Path, words: &[&OsStr], bytes: bool) -> Output {
    run_with(dir, words, &[], bytes)
}

fn run_with(dir: &Path, words: &[&OsStr], variables: &[(&str, &OsStr)], bytes: bool) -> Output {
    let mut child = Process::new(std::env::current_exe().unwrap());
    child.env_clear();
    if bytes {
        child.env("LOOM_TEST_PATH_BYTES", "1");
    }
    child
        .env("LOOM_TEST_PATH_CHILD", "1")
        .envs(variables.iter().copied())
        .current_dir(dir)
        .args(words)
        .output()
        .unwrap()
}

fn main() -> ExitCode {
    if std::env::var_os("LOOM_TEST_PATH_CHILD").is_some() {
        return probe();
    }
    let dir = support::TempDir::new("argv");
    let files = [
        (OsString::from_vec(b"bad\xff".to_vec()), "first"),
        (OsString::from_vec(b"bad\xfe".to_vec()), "second"),
        (OsString::from("bad�"), "literal"),
    ];
    // Some macOS file systems cannot store non-Unicode filenames. Still check
    // the bytes reaching the action there, without requiring a directory entry.
    let mut bytes = false;
    for (name, value) in &files {
        if let Err(error) = fs::write(dir.path().join(name), value) {
            if cfg!(target_os = "macos")
                && name.to_str().is_none()
                && matches!(
                    rustix::io::Errno::from_io_error(&error),
                    Some(rustix::io::Errno::ILSEQ | rustix::io::Errno::INVAL)
                )
            {
                bytes = true;
                break;
            }
            panic!("writing {name:?}: {error}");
        }
    }
    let serve = OsStr::new("serve");
    let config = OsStr::new("--config");
    for (name, value) in &files {
        let mut attached = OsString::from("--config=");
        attached.push(name);
        let mut short = OsString::from("-c");
        short.push(name);
        let expected = if bytes {
            format!("{:?}\n", name.as_bytes())
        } else {
            format!("{value}\n")
        };
        for argv in [
            &[serve, config, name][..],
            &[config, name, serve],
            &[&attached, serve],
            &[serve, &attached],
            &[serve, &short],
            &[serve, name],
        ] {
            let output = run(dir.path(), argv, bytes);
            assert!(output.status.success(), "{argv:?}: {output:?}");
            assert_eq!(output.stdout, expected.as_bytes(), "{argv:?}");
        }
        let bound = run_with(dir.path(), &[serve], &[("NOTES_CONFIG", name)], bytes);
        assert!(bound.status.success(), "{name:?}: {bound:?}");
        assert_eq!(bound.stdout, expected.as_bytes(), "NOTES_CONFIG={name:?}");
        if !bytes {
            let output = run(dir.path(), &[OsStr::new("read"), name], false);
            assert!(output.status.success(), "{output:?}");
            assert_eq!(output.stdout, expected.as_bytes());
        }
    }
    fs::write(dir.path().join("-settings.toml"), "hyphen").unwrap();
    let attached = run(
        dir.path(),
        &[serve, OsStr::new("--config=-settings.toml")],
        false,
    );
    assert_eq!(attached.stdout, b"hyphen\n");
    let separate = run(
        dir.path(),
        &[serve, config, OsStr::new("-settings.toml")],
        false,
    );
    assert_eq!(separate.status.code(), Some(2));

    let label = OsStr::new("label");
    let title = OsStr::new("--title");
    let rejected = run(dir.path(), &[label, title, &files[0].0], false);
    assert_eq!(rejected.status.code(), Some(2));
    assert!(rejected.stdout.is_empty());
    let diagnostic = String::from_utf8(rejected.stderr).unwrap();
    assert_eq!(
        diagnostic,
        "probe: Option \"--title\": Supply valid UTF-8 text.\n"
    );
    let bound = run_with(dir.path(), &[label], &[("NOTES_TITLE", &files[0].0)], false);
    assert_eq!(bound.status.code(), Some(2));
    assert!(bound.stdout.is_empty());
    assert_eq!(
        String::from_utf8(bound.stderr).unwrap(),
        "probe: Option \"--title\" (from NOTES_TITLE): Supply valid UTF-8 text.\n"
    );
    let text = run(dir.path(), &[label, title, OsStr::new("München �")], false);
    assert!(text.status.success());
    assert_eq!(text.stdout, "München �\n".as_bytes());
    ExitCode::SUCCESS
}
