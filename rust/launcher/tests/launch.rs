//! Exercise the installed command boundary. Only a real exec can prove native arguments,
//! inherited streams, signal status and working directory. A private curl supplies releases.
#![cfg(unix)]
#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::Path;
use std::process::Command;
use tempfile::TempDir;

const DIRECT: &str = env!("CARGO_BIN_EXE_loom");
const CARGO: &str = env!("CARGO_BIN_EXE_cargo-loom");

fn launch(binary: &str, root: &Path) -> Command {
    let mut cmd = Command::new(binary);
    cmd.env_clear()
        .env("HOME", root)
        .env("PATH", root)
        .current_dir(root);
    if binary == CARGO {
        cmd.arg("loom");
    }
    cmd
}

#[test]
fn a_bad_pin_stops_both_commands_before_a_download() {
    let dir = TempDir::new().unwrap();
    fs::write(
        dir.path().join("Cargo.toml"),
        "[package]\nname='notes'\n[package.metadata.loom]\ncli-version='^0.22'\n",
    )
    .unwrap();
    for binary in [DIRECT, CARGO] {
        let output = launch(binary, dir.path()).output().unwrap();
        assert_eq!(output.status.code(), Some(1));
        assert!(output.stdout.is_empty());
        assert_eq!(
            String::from_utf8(output.stderr).unwrap(),
            "loom: Set package.metadata.loom.cli-version in Cargo.toml to an exact CLI version such as \"0.22.0\".\n"
        );
    }
}

const TOOL: &str = r#"#!/bin/sh
if [ "$1" = signal ]; then kill -TERM $$; fi
if [ "$1" = stdin ]; then read -r word; printf '%s' "$word"; exit; fi
printf '%s\n' "$PWD" "$@"
printf 'diagnostic\n' >&2
exit 23
"#;

fn release(root: &Path) {
    use sha2::{Digest, Sha256};
    use std::os::unix::fs::PermissionsExt;
    // The stand-in has no network access and runs with only its own directory on PATH.
    let curl = root.join("curl");
    let script = format!(
        r#"#!/bin/sh
for url do :; done
echo "$url" >> "$HOME/requests"
case "$url" in
  https://github.com/dbtlr/loomcli/releases/download/*/v*/SHA256SUMS)
    for host in linux-x64 linux-arm64 linux-x64-musl linux-arm64-musl darwin-x64 darwin-arm64; do
      printf '{} *loom-%s\n' "$host"
    done ;;
  https://github.com/dbtlr/loomcli/releases/download/*/v*/loom-*) printf '%s' '{tool}' ;;
  *) exit 2 ;;
esac
"#,
        Sha256::digest(TOOL)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
        tool = TOOL.replace('\'', "'\\''")
    );
    fs::write(&curl, script).unwrap();
    fs::set_permissions(curl, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn both_commands_replace_themselves_with_the_same_verified_tool_offline() {
    use std::os::unix::{ffi::OsStrExt, process::ExitStatusExt};
    let dir = TempDir::new().unwrap();
    let root = dir.path().canonicalize().unwrap();
    release(&root);
    for binary in [DIRECT, CARGO] {
        let output = launch(binary, &root)
            .args(["loom", "two words", "", "--"])
            .arg(std::ffi::OsStr::from_bytes(b"native-\xff"))
            .output()
            .unwrap();
        assert_eq!(output.stderr, b"diagnostic\n");
        assert_eq!(output.status.code(), Some(23));
        assert_eq!(
            output.stdout,
            [
                root.as_os_str().as_bytes(),
                b"\nloom\ntwo words\n\n--\nnative-\xff\n"
            ]
            .concat()
        );
        if binary == DIRECT {
            fs::remove_file(root.join("curl")).unwrap();
        }
        let status = launch(binary, &root).arg("signal").status().unwrap();
        assert_eq!(status.signal(), Some(15));
    }
    let urls = fs::read_to_string(root.join("requests")).unwrap();
    assert_eq!(urls.lines().count(), 2);
    assert!(
        urls.lines()
            .all(|url| url.contains(concat!("/v", env!("CARGO_PKG_VERSION"), "/")))
    );
}

fn selected(root: &Path, cwd: &Path, tag: &str) {
    let requests = root.join("requests");
    fs::write(&requests, "").unwrap();
    for binary in [DIRECT, CARGO] {
        let output = launch(binary, root).current_dir(cwd).output().unwrap();
        assert_eq!(output.status.code(), Some(23), "{output:?}");
    }
    let urls = fs::read_to_string(requests).unwrap();
    assert_eq!(urls.lines().count(), 2);
    assert!(
        urls.lines()
            .all(|url| url.contains(&format!("/releases/download/{tag}/"))),
        "{urls}"
    );
}

#[test]
fn nested_members_follow_the_workspace_while_excluded_packages_keep_their_pin() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    fs::write(root.join("Cargo.toml"), "[workspace]\nmembers=['crates/*']\nexclude=['tools']\n[workspace.metadata.loom]\ncli-version='0.21.0'\n").unwrap();
    for name in ["crates/app", "tools/other"] {
        let project = root.join(name);
        fs::create_dir_all(project.join("src")).unwrap();
        fs::write(
            project.join("Cargo.toml"),
            "[package]\nname='app'\n[package.metadata.loom]\ncli-version='0.23.0-rc.1'\n",
        )
        .unwrap();
    }
    selected(root, &root.join("crates/app/src"), "typescript/v0.21.0");
    selected(root, &root.join("tools/other/src"), "loom/v0.23.0-rc.1");
    assert_eq!(
        launch(CARGO, root).output().unwrap().status.code(),
        Some(23)
    );
}

// Through 0.22.0 the tool shipped on the TypeScript libraries' releases.
#[test]
fn a_version_is_fetched_from_the_release_that_carries_it() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    for (version, tag) in [
        ("0.22.0", "typescript/v0.22.0"),
        ("0.22.1", "loom/v0.22.1"),
        ("0.23.0", "loom/v0.23.0"),
    ] {
        fs::write(
            root.join("Cargo.toml"),
            format!("[package]\nname='app'\nmetadata.loom.cli-version='{version}'\n"),
        )
        .unwrap();
        selected(root, root, tag);
    }
}

#[test]
fn promoting_a_package_to_a_workspace_needs_an_explicit_move() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    fs::write(
        root.join("Cargo.toml"),
        "[package]\nname='app'\nmetadata.loom.cli-version='0.21.0'\n[workspace]\n",
    )
    .unwrap();
    let output = launch(DIRECT, root).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(output.stderr, b"loom: Move package.metadata.loom.cli-version to [workspace.metadata.loom] in the workspace root's Cargo.toml so all members use the same CLI version.\n");
}

#[test]
fn an_explicit_workspace_can_live_outside_the_package_ancestors() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    fs::create_dir(root.join("workspace")).unwrap();
    fs::create_dir(root.join("app")).unwrap();
    fs::write(
        root.join("workspace/Cargo.toml"),
        "[workspace]\nmetadata.loom.cli-version='1.0.0'\n",
    )
    .unwrap();
    fs::write(
        root.join("app/Cargo.toml"),
        "[package]\nname='app'\nworkspace='../workspace'\n",
    )
    .unwrap();
    selected(root, &root.join("app"), "loom/v1.0.0");
}

#[test]
fn no_bad_or_partial_download_can_be_run_or_reused() {
    for fault in ["missing", "conflict", "partial", "mismatch"] {
        let dir = TempDir::new().unwrap();
        let root = dir.path();
        release(root);
        let script = fs::read_to_string(root.join("curl")).unwrap();
        let faulty = match fault {
            "missing" => script.replace(" *loom-", " *other-"),
            "conflict" => script.replace(
                "    done",
                &format!(
                    "    printf '{}  loom-%s\\n' \"$host\"\n    done",
                    "0".repeat(64)
                ),
            ),
            "partial" => script.replace(";;\n  *)", "; exit 18 ;;\n  *)"),
            _ => script.replace("exit 23", "exit 42"),
        };
        fs::write(root.join("curl"), faulty).unwrap();
        let output = launch(DIRECT, root).output().unwrap();
        assert_eq!(output.status.code(), Some(1), "{fault}: {output:?}");
        let error = String::from_utf8(output.stderr).unwrap();
        assert!(
            error.starts_with(if fault == "partial" {
                "loom: Cannot download"
            } else {
                "loom: Cannot verify"
            }),
            "{error}"
        );
        fs::remove_file(root.join("curl")).unwrap();
        assert_eq!(launch(CARGO, root).output().unwrap().status.code(), Some(1));
        release(root);
        assert_eq!(
            launch(DIRECT, root).output().unwrap().status.code(),
            Some(23)
        );
    }
}

#[test]
fn corrupt_cache_requires_a_new_verified_download() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    let cache = root.join("cache");
    let run = || {
        launch(DIRECT, root)
            .env("XDG_CACHE_HOME", &cache)
            .output()
            .unwrap()
    };
    assert_eq!(run().status.code(), Some(23));
    let entry = fs::read_dir(cache.join("loomcli").join(env!("CARGO_PKG_VERSION")))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    // A read-only user of a prefilled cache needs to read the digest as well as the tool.
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(
        entry
            .join("sha256")
            .metadata()
            .unwrap()
            .permissions()
            .mode()
            & 0o444,
        0o444
    );
    fs::write(entry.join("loom"), "#!/bin/sh\nexit 42\n").unwrap();
    fs::remove_file(root.join("curl")).unwrap();
    let output = run();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        output.stderr,
        b"loom: Cannot start curl. Install curl and put it on PATH to download the Loom CLI.\n"
    );
    release(root);
    assert_eq!(run().status.code(), Some(23));
}

#[test]
fn no_relative_cache_is_created_in_the_checkout() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    let output = launch(DIRECT, root)
        .env("HOME", "relative")
        .env("XDG_CACHE_HOME", ".")
        .output()
        .unwrap();
    assert_eq!(
        output.stderr,
        b"loom: Set HOME or XDG_CACHE_HOME to an absolute path for the Loom CLI cache.\n"
    );
    assert_eq!(fs::read_dir(root).unwrap().count(), 0);
}

#[test]
fn invalid_workspace_pins_and_malformed_manifests_never_use_the_default() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    for pin in [
        "true",
        "'latest'",
        "'v0.22.0'",
        "'0.22'",
        "'1.2.3+build'",
        "'1.2.3-01'",
        "'0.22.0 '",
    ] {
        fs::write(
            root.join("Cargo.toml"),
            format!("[workspace.metadata.loom]\ncli-version = {pin}\n"),
        )
        .unwrap();
        let output = launch(CARGO, root).output().unwrap();
        assert_eq!(output.status.code(), Some(1));
        assert_eq!(output.stderr,b"loom: Set workspace.metadata.loom.cli-version in Cargo.toml to an exact CLI version such as \"0.22.0\".\n");
    }
    for manifest in [
        "[package",
        "[package]\nworkspace = 'missing'\n",
        "[package]\nmetadata.loom = false\n",
    ] {
        fs::write(root.join("Cargo.toml"), manifest).unwrap();
        let output = launch(DIRECT, root).output().unwrap();
        assert_eq!(output.status.code(), Some(1));
        assert!(
            String::from_utf8(output.stderr)
                .unwrap()
                .contains("Cargo.toml")
        );
    }
}

#[test]
fn simultaneous_first_runs_share_one_download_and_keep_stdin() {
    use std::io::Write;
    use std::process::Stdio;
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    let children = [DIRECT, CARGO].map(|bin| {
        launch(bin, root)
            .arg("stdin")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap()
    });
    for mut child in children {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(b"two words\n")
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, b"two words");
    }
    assert_eq!(
        fs::read_to_string(root.join("requests"))
            .unwrap()
            .lines()
            .count(),
        2
    );
}

#[test]
fn a_manifest_error_keeps_literal_quotes_and_escapes_controls() {
    let dir = TempDir::new().unwrap();
    let cwd = dir.path().join("it's\nmine");
    fs::create_dir(&cwd).unwrap();
    fs::write(cwd.join("Cargo.toml"), "[package").unwrap();
    let output = launch(DIRECT, dir.path())
        .current_dir(cwd)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("it's\\u000amine/Cargo.toml")
    );
}

#[cfg(target_os = "linux")]
#[test]
fn linux_uses_the_hosts_libc_for_the_asset() {
    use std::os::unix::fs::PermissionsExt;
    for (output, suffix) in [("musl libc", "-musl"), ("ldd (GNU libc)", "")] {
        let dir = TempDir::new().unwrap();
        let root = dir.path();
        release(root);
        let ldd = root.join("ldd");
        fs::write(&ldd, format!("#!/bin/sh\necho '{output}' >&2\n")).unwrap();
        fs::set_permissions(&ldd, fs::Permissions::from_mode(0o755)).unwrap();
        let result = launch(DIRECT, root).output().unwrap();
        assert_eq!(result.status.code(), Some(23));
        let requests = fs::read_to_string(root.join("requests")).unwrap();
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        assert!(
            requests.ends_with(&format!("loom-linux-{arch}{suffix}\n")),
            "{requests}"
        );
    }
}

#[test]
fn a_download_write_error_points_to_cache_space_and_permissions() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    fs::write(root.join("curl"), "#!/bin/sh\nexit 23\n").unwrap();
    let output = launch(DIRECT, root).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("permissions and free space")
    );
}

#[test]
fn retry_reclaims_the_files_of_an_interrupted_download() {
    use std::os::unix::process::ExitStatusExt;
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    release(root);
    let script = fs::read_to_string(root.join("curl")).unwrap();
    fs::write(
        root.join("curl"),
        script.replace(";;\n  *)", "; kill -TERM \"$PPID\" ;;\n  *)"),
    )
    .unwrap();
    for binary in [DIRECT, CARGO] {
        let output = launch(binary, root).output().unwrap();
        assert_eq!(output.status.signal(), Some(15));
    }
    release(root);
    assert_eq!(
        launch(DIRECT, root).output().unwrap().status.code(),
        Some(23)
    );
    let entry = fs::read_dir(root.join(".cache/loomcli").join(env!("CARGO_PKG_VERSION")))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    for item in fs::read_dir(entry).unwrap() {
        let name = item.unwrap().file_name();
        assert!(
            matches!(name.to_str(), Some("loom" | "lock" | "sha256")),
            "{name:?}"
        );
    }
}

#[test]
fn a_closed_stderr_reader_does_not_turn_a_bad_pin_into_a_panic() {
    let dir = TempDir::new().unwrap();
    fs::write(
        dir.path().join("Cargo.toml"),
        "[package]\nname='notes'\nmetadata.loom.cli-version='latest'\n",
    )
    .unwrap();
    for binary in [DIRECT, CARGO] {
        let (reader, writer) = std::io::pipe().unwrap();
        drop(reader);
        let status = launch(binary, dir.path()).stderr(writer).status().unwrap();
        assert_eq!(status.code(), Some(1));
    }
}
