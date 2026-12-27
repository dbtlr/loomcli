//! Cache an exact release by platform. Keep staging files beside the destination
//! so the final rename cannot expose a partially written executable.
use std::env;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use sha2::{Digest, Sha256};
use tempfile::NamedTempFile;

use crate::messages;

fn directory() -> Result<PathBuf, String> {
    let absolute = |key| {
        env::var_os(key)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };
    absolute("XDG_CACHE_HOME")
        .or_else(|| absolute("HOME").map(|home| home.join(".cache")))
        .map(|base| base.join("loomcli"))
        .ok_or_else(|| messages::HOME.to_owned())
}

// A static musl launcher also runs on glibc. Follow install.sh and check the
// host, including ldd implementations that print their version to stderr.
fn musl_host() -> bool {
    Command::new("ldd")
        .arg("--version")
        .output()
        .is_ok_and(|output| {
            [output.stdout, output.stderr]
                .iter()
                .any(|text| text.windows(4).any(|word| word == b"musl"))
        })
}

fn asset(os: &str, arch: &str) -> Result<String, String> {
    let cpu = match arch {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        _ => return Err(messages::PLATFORM.into()),
    };
    match os {
        "macos" => Ok(format!("loom-darwin-{cpu}")),
        "linux" => {
            let suffix = if musl_host() { "-musl" } else { "" };
            Ok(format!("loom-linux-{cpu}{suffix}"))
        }
        _ => Err(messages::PLATFORM.into()),
    }
}

// Only the lock holder creates staging files. A signal can skip their destructors.
// Unlink the previous attempt before retrying so even a surviving curl can only
// write to its old inode, and repeated interruptions cannot accumulate files.
fn staging(dir: &Path, name: &str) -> io::Result<NamedTempFile> {
    if let Err(error) = fs::remove_file(dir.join(name))
        && error.kind() != io::ErrorKind::NotFound
    {
        return Err(error);
    }
    tempfile::Builder::new()
        .prefix(name)
        .rand_bytes(0)
        .tempfile_in(dir)
}

/// The tag of the release that carries a CLI version. Through 0.22.0 the TypeScript libraries' releases did.
fn tag(version: &str) -> String {
    let shared = semver::Version::parse(version)
        .is_ok_and(|parsed| parsed <= semver::Version::new(0, 22, 0));
    let unit = if shared { "typescript" } else { "loom" };
    format!("{unit}/v{version}")
}

fn download(dir: &Path, version: &str, name: &str) -> Result<NamedTempFile, String> {
    let url = format!(
        "https://github.com/dbtlr/loomcli/releases/download/{}/{name}",
        tag(version)
    );
    let file = staging(dir, ".download").map_err(|_| messages::cache(dir))?;
    let out = file.reopen().map_err(|_| messages::cache(dir))?;
    let status = Command::new("curl")
        .args([
            "-q",
            "--fail",
            "--silent",
            "--location",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "--tlsv1.2",
        ])
        .arg(&url)
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(Stdio::null())
        .status()
        .map_err(|_| messages::CURL)?;
    if status.code() == Some(23) {
        return Err(messages::cache(dir));
    }
    if !status.success() {
        return Err(messages::download(&url));
    }
    Ok(file)
}

/// Accept the release format shared with the installer, including binary-mode listings.
fn checksum<'a>(sums: &'a str, asset: &str) -> Option<&'a str> {
    let mut found = None;
    for line in sums.lines() {
        let Some((digest, rest)) = line.split_at_checked(64) else {
            continue;
        };
        if !digest
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            || rest.strip_prefix("  ").or_else(|| rest.strip_prefix(" *")) != Some(asset)
        {
            continue;
        }
        if found.is_some_and(|previous| previous != digest) {
            return None;
        }
        found = Some(digest);
    }
    found
}

fn digest(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn verified(tool: &Path, saved: &Path) -> bool {
    fs::read_to_string(saved).is_ok_and(|expected| {
        tool.metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o100 != 0)
            && digest(tool).is_ok_and(|actual| actual == expected)
    })
}

pub fn resolve(version: &str) -> Result<PathBuf, String> {
    let asset = asset(env::consts::OS, env::consts::ARCH)?;
    let dir = directory()?.join(version).join(&asset);
    let tool = dir.join("loom");
    let saved = dir.join("sha256");
    if verified(&tool, &saved) {
        return Ok(tool);
    }

    // Another invocation can fill this entry while we wait. A warm hit needs no write access.
    let failure = |_| messages::cache(&dir);
    fs::create_dir_all(&dir).map_err(failure)?;
    let lock = File::options()
        .create(true)
        .append(true)
        .open(dir.join("lock"))
        .map_err(failure)?;
    lock.lock().map_err(failure)?;
    if verified(&tool, &saved) {
        return Ok(tool);
    }
    let invalid = || messages::checksum(&asset, version);
    let sums = download(&dir, version, "SHA256SUMS")?;
    let listing = fs::read_to_string(sums.path()).map_err(|_| invalid())?;
    drop(sums);
    let expected = checksum(&listing, &asset).ok_or_else(invalid)?;
    let file = download(&dir, version, &asset)?;
    if file.as_file().metadata().map_err(failure)?.len() == 0
        || digest(file.path()).map_err(failure)? != expected
    {
        return Err(invalid());
    }
    file.as_file()
        .set_permissions(fs::Permissions::from_mode(0o755))
        .map_err(failure)?;
    let mut receipt = staging(&dir, ".digest").map_err(failure)?;
    receipt.write_all(expected.as_bytes()).map_err(failure)?;
    receipt
        .as_file()
        .set_permissions(fs::Permissions::from_mode(0o644))
        .map_err(failure)?;
    receipt.persist(&saved).map_err(|_| messages::cache(&dir))?;
    file.persist(&tool).map_err(|_| messages::cache(&dir))?;
    Ok(tool)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_asset_for_an_unsupported_os_or_cpu() {
        for (os, arch) in [("freebsd", "x86_64"), ("linux", "riscv64")] {
            assert_eq!(asset(os, arch), Err(messages::PLATFORM.into()));
        }
    }
}
