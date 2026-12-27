//! Release facts, the installation record, and the application's directories.
//!
//! A build bakes its release facts at compile time: `loom build` sets `LOOM_RELEASE` for the
//! compilation, core's build script validates it and bakes the normalized facts, and a build without
//! it is a `source` build. [`ReleaseFacts::baked`] reads them; the real process handle reports them.

// The build script reads most of the module; the crate reads its channel and asset helpers.
#[allow(dead_code)]
mod baked;
mod installation;

pub use installation::package_manager_installation;

use std::ffi::OsStr;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::host::{Env, Host, NativeEnv, exact_value, normalized};
use crate::output::LogDestination;

/// How the running copy was built. `Source` and `Development` are development builds, which render
/// a defect as its Developer Diagnostic; `Distributed` renders the generic defect message.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Build {
    /// No release facts were baked: a source run or a plain `cargo build`.
    Source,
    /// `loom build --build development`.
    Development,
    /// `loom build`, with or without `--release`.
    Distributed,
}

/// The release a distributed build was cut from. Its JSON form holds the members in the order the
/// reference's frozen facts hold them: `asset` when present, `repository`, `tagPrefix` when
/// present, `channel`, `version`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct Release {
    /// The release asset name of a compiled binary.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    /// The repository, as `owner/name`.
    pub repository: String,
    /// The text before `v<version>` in the tag of each of the package's releases, such as `sync/`,
    /// present only when the build's `loom.config.json` sets `tagPrefix`.
    #[serde(rename = "tagPrefix", skip_serializing_if = "Option::is_none")]
    pub tag_prefix: Option<String>,
    /// The channel core derives from the version, such as `stable` or `next`.
    pub channel: String,
    /// The semantic version.
    pub version: String,
}

impl Release {
    /// A release of `version` from `repository`, with the channel derived from the version: its
    /// first prerelease identifier, so `1.1.0-next.3` reads `next`, or `stable` when it has none. A
    /// version that is not a semantic version reads `stable`.
    pub fn new(version: impl Into<String>, repository: impl Into<String>) -> Self {
        let version = version.into();
        let channel = baked::channel_of(&version).unwrap_or_else(|| "stable".to_owned());
        Self {
            version,
            channel,
            repository: repository.into(),
            asset: None,
            tag_prefix: None,
        }
    }

    /// Sets the tag prefix, the text before `v<version>` in the tag of each release, such as
    /// `sync/`.
    #[must_use]
    pub fn tag_prefix(self, tag_prefix: impl Into<String>) -> Self {
        Self {
            tag_prefix: Some(tag_prefix.into()),
            ..self
        }
    }

    /// Sets the release asset name.
    #[must_use]
    pub fn asset(self, asset: impl Into<String>) -> Self {
        Self {
            asset: Some(asset.into()),
            ..self
        }
    }
}

/// How the running copy was installed, recorded by an installer or inferred from its realpath.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct Installation {
    /// The crate that provided this binary, for a Cargo installation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cargo: Option<CargoPackage>,
    /// The binary's recorded digest, as `sha256:<hex>`, absent for a derived installation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    /// The formula for a Homebrew installation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<String>,
    /// The installer that owns this binary, such as `script`, `brew`, or `cargo`.
    pub method: String,
    /// The installed binary's path.
    pub path: String,
}

impl Installation {
    /// An installation record's facts.
    pub fn new(
        method: impl Into<String>,
        path: impl Into<String>,
        digest: impl Into<String>,
    ) -> Self {
        Self {
            cargo: None,
            method: method.into(),
            path: path.into(),
            digest: Some(digest.into()),
            formula: None,
        }
    }

    /// A Homebrew installation identified by its formula and the binary's realpath.
    #[must_use]
    pub fn brew(path: impl Into<String>, formula: impl Into<String>) -> Self {
        Self {
            cargo: None,
            digest: None,
            formula: Some(formula.into()),
            method: "brew".to_owned(),
            path: path.into(),
        }
    }

    /// A Cargo installation identified by its crate, the version and source Cargo recorded, and the
    /// binary's realpath.
    #[must_use]
    pub fn cargo(
        path: impl Into<String>,
        name: impl Into<String>,
        version: impl Into<String>,
        source: impl Into<String>,
    ) -> Self {
        Self {
            cargo: Some(CargoPackage {
                name: name.into(),
                version: version.into(),
                source: source.into(),
            }),
            digest: None,
            formula: None,
            method: "cargo".to_owned(),
            path: path.into(),
        }
    }
}

/// The crate, its version, and its source from Cargo's installation record.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct CargoPackage {
    /// The crate's package name, which may differ from the binary's name.
    pub name: String,
    /// The version Cargo recorded for the crate.
    pub version: String,
    /// The source identifier Cargo recorded for the crate.
    pub source: String,
}

impl CargoPackage {
    /// Whether the crate came from the crates.io registry, via the Git or sparse index.
    #[must_use]
    pub fn is_crates_io(&self) -> bool {
        matches!(
            self.source.as_str(),
            "registry+https://github.com/rust-lang/crates.io-index"
                | "sparse+https://index.crates.io/"
        )
    }
}

/// How a run was built, captured with the host once per run.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[non_exhaustive]
pub struct ReleaseFacts {
    /// The build kind.
    pub build: Build,
    /// The release, for a build cut from one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release: Option<Release>,
    /// The installation an installer recorded or that core derived from the running path.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installation: Option<Installation>,
}

impl ReleaseFacts {
    /// The facts this build baked in, or a `source` build's when none were baked. The build script
    /// validated them, so they are never malformed; they carry no installation, which only a run's
    /// host capture reads.
    #[must_use]
    pub fn baked() -> Self {
        let build = match env!("LOOM_RELEASE_BUILD") {
            "development" => Build::Development,
            "distributed" => Build::Distributed,
            _ => Build::Source,
        };
        let version = env!("LOOM_RELEASE_VERSION");
        let release = (!version.is_empty()).then(|| {
            let release = Release::new(version, env!("LOOM_RELEASE_REPOSITORY"));
            let release = match decoded_asset(env!("LOOM_RELEASE_ASSET")) {
                Some(asset) => release.asset(asset),
                None => release,
            };
            match env!("LOOM_RELEASE_TAG_PREFIX") {
                "" => release,
                prefix => release.tag_prefix(prefix),
            }
        });
        Self {
            build,
            release,
            installation: None,
        }
    }

    /// A build of the given kind with no release, as a test supplies facts.
    #[must_use]
    pub fn new(build: Build) -> Self {
        Self {
            build,
            release: None,
            installation: None,
        }
    }

    /// Sets the release.
    #[must_use]
    pub fn release(self, release: Release) -> Self {
        Self {
            release: Some(release),
            ..self
        }
    }

    /// Sets the installation.
    #[must_use]
    pub fn installation(self, installation: Installation) -> Self {
        Self {
            installation: Some(installation),
            ..self
        }
    }

    /// Whether the build renders defects as Developer Diagnostics: `source` or `development`.
    #[must_use]
    pub fn is_development(&self) -> bool {
        self.build != Build::Distributed
    }

    /// Adds a matching record or a derived package-manager installation to these facts.
    /// Core reads `install.json` only for a release that carries an asset.
    pub(crate) fn with_installation(
        self,
        application: &str,
        directories: &DirectoryFacts,
        executable: &Path,
    ) -> Self {
        let carries_asset = self
            .release
            .as_ref()
            .is_some_and(|release| release.asset.is_some());
        let Ok(running) = executable.canonicalize() else {
            return self;
        };
        let recorded = carries_asset
            .then(|| recorded_installation(application, directories, &running))
            .flatten();
        match recorded.or_else(|| installation::from_realpath(directories, &running)) {
            Some(installation) => self.installation(installation),
            None => self,
        }
    }
}

/// The asset name the build script baked as the hexadecimal of its UTF-8 bytes, or `None` for none.
fn decoded_asset(hex: &str) -> Option<String> {
    if hex.is_empty() {
        return None;
    }
    let bytes: Option<Vec<u8>> = (0..hex.len())
        .step_by(2)
        .map(|at| {
            hex.get(at..at + 2)
                .and_then(|pair| u8::from_str_radix(pair, 16).ok())
        })
        .collect();
    bytes.and_then(|bytes| String::from_utf8(bytes).ok())
}

/// The largest record core reads, 1 MiB; a larger file is no record.
const RECORD_LIMIT: u64 = 1024 * 1024;

/// The installation the record's `install.json` holds, trusted only when its path and `executable`
/// resolve through symbolic links to the same path. A variable the directory needs, a missing or
/// unreadable file, a file that is not regular or exceeds 1 MiB, content that is not the record's
/// object, an unknown `format`, and another path each answer `None`, and nothing is reported. It
/// never hashes the binary.
fn recorded_installation(
    application: &str,
    directories: &DirectoryFacts,
    running: &Path,
) -> Option<Installation> {
    let DirectoryLookup::Path(directory) =
        application_directory(ApplicationDirectory::Installation, application, directories)
    else {
        return None;
    };
    let text = read_small_file(&directory.join("install.json"), RECORD_LIMIT)?;
    let installation = installation_of(&serde_json::from_str(&text).ok()?)?;
    let recorded = std::fs::canonicalize(&installation.path).ok()?;
    (recorded == running).then_some(installation)
}

/// The installation one parsed `install.json` holds, or `None` when it is not that object: `format`
/// 1, a nonempty `method`, an absolute `path`, and a `sha256:` digest of 64 lowercase hexadecimal
/// digits. Every other member is ignored.
fn installation_of(value: &serde_json::Value) -> Option<Installation> {
    let members = value.as_object()?;
    let format = members.get("format")?.as_f64()?;
    let method = members.get("method")?.as_str()?;
    let path = members.get("path")?.as_str()?;
    let digest = members.get("digest")?.as_str()?;
    let hex = digest.strip_prefix("sha256:")?;
    let known = format == 1.0
        && !method.is_empty()
        && Path::new(path).is_absolute()
        && hex.len() == 64
        && hex
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
    known.then(|| Installation::new(method, path, digest))
}

/// A regular file's text when it is no larger than `limit` bytes, read synchronously and decoded
/// as UTF-8 with a replacement character for each invalid sequence, or `None` for any other path
/// and for any failure. The path's type is checked through its links before anything opens it, as
/// the reference's `statSync` is, so a FIFO or a device is refused without waiting on a writer.
pub(crate) fn read_small_file(path: &Path, limit: u64) -> Option<String> {
    read_small_bytes(path, limit).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn read_small_bytes(path: &Path, limit: u64) -> Option<Vec<u8>> {
    let metadata = std::fs::metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > limit {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (u64::try_from(bytes.len()).ok()? <= limit).then_some(bytes)
}

/// A per-application directory.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ApplicationDirectory {
    /// The installation record's directory.
    Installation,
    /// The log directory.
    Logs,
    /// The cache directory.
    Cache,
}

/// The facts a directory lookup reads.
#[derive(Clone, Debug)]
#[must_use]
pub struct DirectoryFacts {
    pub(crate) env: Env,
    pub(crate) native_env: NativeEnv,
    pub(crate) home: PathBuf,
    pub(crate) platform: String,
    pub(crate) uid: Option<u32>,
}

impl DirectoryFacts {
    /// The facts a lookup reads: the environment, the home folder, and the platform.
    pub fn new(env: Env, home: impl Into<PathBuf>, platform: impl Into<String>) -> Self {
        Self {
            env,
            native_env: NativeEnv::new(),
            home: home.into(),
            platform: platform.into(),
            uid: None,
        }
    }

    /// Adds the user ID of the run, `None` on a platform with none. A directory lookup does not read
    /// it; the logging plugin gives it to an author's `place`. `new` holds none.
    pub fn with_uid(self, uid: Option<u32>) -> Self {
        Self { uid, ..self }
    }

    /// Adds the exact values of the variables in `env` whose values are outside UTF-8, as a
    /// [`ProcessHandle`](crate::ProcessHandle) reports them. `new` holds none.
    pub fn with_native_env(self, native_env: NativeEnv) -> Self {
        Self { native_env, ..self }
    }

    /// The environment a directory lookup uses.
    #[must_use]
    pub fn env(&self) -> &Env {
        &self.env
    }

    /// The exact value of one variable, as [`Host::env_os`] answers it for a run. Read a path
    /// through it, because the replacement characters in `env` can name another file.
    #[must_use]
    pub fn env_os(&self, name: &str) -> Option<&OsStr> {
        exact_value(&self.native_env, &self.env, name)
    }

    /// The captured home directory, which can be unset or relative.
    #[must_use]
    pub fn home(&self) -> &Path {
        &self.home
    }

    /// The platform, such as `linux` or `darwin`.
    #[must_use]
    pub fn platform(&self) -> &str {
        &self.platform
    }

    /// The user ID of the run, or `None` when the facts hold none.
    #[must_use]
    pub fn uid(&self) -> Option<u32> {
        self.uid
    }
}

impl From<&Host> for DirectoryFacts {
    /// A run's facts: its environment, `home`, `platform`, and `uid`, as the reference passes the
    /// host itself.
    fn from(host: &Host) -> Self {
        Self::new(host.env.clone(), host.home.clone(), host.platform.clone())
            .with_native_env(host.native_env.clone())
            .with_uid(host.uid)
    }
}

impl From<&LogDestination> for DirectoryFacts {
    /// The outermost run's facts, as a log hook receives them.
    fn from(destination: &LogDestination) -> Self {
        Self::new(
            destination.env.clone(),
            destination.home.clone(),
            destination.platform.clone(),
        )
        .with_native_env(destination.native_env.clone())
        .with_uid(destination.uid)
    }
}

/// Where a directory is, or the variable it needs.
#[derive(Clone, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum DirectoryLookup {
    /// The absolute directory.
    Path(PathBuf),
    /// The variable it needs that is unset, empty, or not absolute; `HOME` for the home folder.
    Variable(String),
}

/// The directory of `kind` for `application`, resolved from `env`, `home`, and `platform` alone.
///
/// | Platform | `Installation` | `Logs` | `Cache` |
/// | --- | --- | --- | --- |
/// | `darwin` | `<home>/Library/Application Support/<app>/installation` | `<home>/Library/Logs/<app>` | `<home>/Library/Caches/<app>` |
/// | any other | `$XDG_STATE_HOME/<app>/installation` | `$XDG_STATE_HOME/<app>` | `$XDG_CACHE_HOME/<app>` |
///
/// `<home>` is `from.home`, a run's `host.home`, never `HOME` in `env`. An `XDG_STATE_HOME` that
/// is unset, empty, or not absolute stands for `<home>/.local/state`, and such an `XDG_CACHE_HOME`
/// for `<home>/.cache`. A home that is empty or not absolute cannot give the directory, and the
/// lookup answers [`DirectoryLookup::Variable`] with `HOME`. It reads no file and creates nothing.
#[must_use]
pub fn application_directory(
    kind: ApplicationDirectory,
    application: &str,
    from: &DirectoryFacts,
) -> DirectoryLookup {
    let mut segments = vec![application];
    if kind == ApplicationDirectory::Installation {
        segments.push("installation");
    }
    if from.platform == "darwin" {
        let folder = match kind {
            ApplicationDirectory::Installation => "Application Support",
            ApplicationDirectory::Logs => "Logs",
            ApplicationDirectory::Cache => "Caches",
        };
        return under_home(
            &from.home,
            &[&["Library", folder], segments.as_slice()].concat(),
        );
    }
    let (variable, fallback): (&str, &[&str]) = match kind {
        ApplicationDirectory::Cache => ("XDG_CACHE_HOME", &[".cache"]),
        ApplicationDirectory::Installation | ApplicationDirectory::Logs => {
            ("XDG_STATE_HOME", &[".local", "state"])
        }
    };
    match absolute_variable(from.env_os(variable)) {
        Some(base) => DirectoryLookup::Path(joined(base, &segments)),
        None => under_home(&from.home, &[fallback, segments.as_slice()].concat()),
    }
}

/// A variable's exact value as a path, when it is absolute by the running process's rules.
pub(crate) fn absolute_variable(value: Option<&OsStr>) -> Option<&Path> {
    value.map(Path::new).filter(|path| path.is_absolute())
}

/// The directory under the home, or `HOME` when the home is empty or not absolute.
fn under_home(home: &Path, segments: &[&str]) -> DirectoryLookup {
    if home.is_absolute() {
        DirectoryLookup::Path(joined(home, segments))
    } else {
        DirectoryLookup::Variable("HOME".to_owned())
    }
}

/// `base` with each segment joined in order and the result normalized, as the reference's
/// `path.join` normalizes it, so an operator's `XDG_STATE_HOME` of `/srv/../state//` gives
/// `/state/notes`.
fn joined(base: &Path, segments: &[&str]) -> PathBuf {
    normalized(
        &segments
            .iter()
            .fold(base.to_path_buf(), |path, segment| path.join(segment)),
    )
}

#[cfg(test)]
mod tests {
    //! The installation record's reader, under `installation-record.md`'s Reading the installation.
    #![allow(clippy::expect_used)]

    use std::path::{Path, PathBuf};

    use super::*;

    fn read_installation(
        application: &str,
        directories: &DirectoryFacts,
        executable: &Path,
    ) -> Option<Installation> {
        recorded_installation(application, directories, &executable.canonicalize().ok()?)
    }

    /// A fresh directory for one case, removed when the case ends.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("loomcli-record-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).expect("the scratch directory is created");
            Self(root)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    const DIGEST: &str = "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

    /// A scratch home with a binary at `bin/notes` and the record `install.json` holding `record`,
    /// with `{binary}` replaced by the binary's path.
    fn recorded(name: &str, record: &str) -> (Scratch, DirectoryFacts, PathBuf) {
        let scratch = Scratch::new(name);
        let binary = scratch.0.join("bin").join("notes");
        std::fs::create_dir_all(binary.parent().expect("a parent")).expect("bin is created");
        std::fs::write(&binary, "test").expect("the binary is written");
        let state = scratch.0.join("state");
        let directory = state.join("notes").join("installation");
        std::fs::create_dir_all(&directory).expect("the record directory is created");
        let text = record.replace("{binary}", &binary.to_string_lossy());
        std::fs::write(directory.join("install.json"), text).expect("the record is written");
        let mut env = Env::new();
        env.insert(
            "XDG_STATE_HOME".to_owned(),
            state.to_string_lossy().into_owned(),
        );
        let facts = DirectoryFacts::new(env, scratch.0.join("home"), "linux");
        (scratch, facts, binary)
    }

    fn record(path: &str) -> String {
        format!(r#"{{"format":1,"method":"script","path":"{path}","digest":"{DIGEST}"}}"#) + "\n"
    }

    fn cargo_binary(root: &Path) -> PathBuf {
        let bin = root.join("bin");
        std::fs::create_dir_all(&bin).expect("Cargo bin exists");
        std::fs::write(
            root.join(".crates2.json"),
            r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]}}}"#,
        )
        .expect("Cargo's record exists");
        let binary = bin.join("notes");
        std::fs::write(&binary, "test").expect("binary exists");
        binary
    }

    #[cfg(unix)]
    fn cwd_relative(path: &Path) -> PathBuf {
        // Reach the scratch path from the test's cwd without installing any fixtures there.
        std::env::current_dir()
            .expect("the test has a working directory")
            .ancestors()
            .skip(1)
            .map(|_| "..")
            .collect::<PathBuf>()
            .join(
                path.strip_prefix("/")
                    .expect("the scratch path is absolute"),
            )
    }

    #[test]
    fn a_release_writes_its_tag_prefix_after_its_repository_as_the_reference_orders_it() {
        let release = Release::new("1.5.0", "acme/tools")
            .asset("sync-linux-x64")
            .tag_prefix("sync/");
        assert_eq!(release.tag_prefix.as_deref(), Some("sync/"));
        assert_eq!(
            serde_json::to_string(&release).expect("JSON"),
            r#"{"asset":"sync-linux-x64","repository":"acme/tools","tagPrefix":"sync/","channel":"stable","version":"1.5.0"}"#
        );
        assert_eq!(
            serde_json::to_string(&Release::new("1.5.0", "acme/notes")).expect("JSON"),
            r#"{"repository":"acme/notes","channel":"stable","version":"1.5.0"}"#
        );
    }

    #[test]
    fn a_record_naming_the_running_executable_is_the_installation() {
        let (_scratch, facts, binary) = recorded("own", &record("{binary}"));
        assert_eq!(
            read_installation("notes", &facts, &binary),
            Some(Installation::new(
                "script",
                binary.to_string_lossy(),
                DIGEST
            ))
        );
    }

    #[test]
    fn a_homebrew_cellar_supplies_the_nearest_complete_formula_and_no_digest() {
        let (scratch, facts, _) = recorded("cellar", "invalid record");
        for (layout, formula) in [
            ("p/Cellar/f/v/x", Some("f")),
            ("p/Cellar/outer/1/Cellar/f/v/x", Some("f")),
            ("p/Cellar/f/x", None),
            ("Cellar/notes-cli/1.5.0/bin/notes", Some("notes-cli")),
            (
                "Cellar/outer/1/Cellar/notes@2/non-semver/libexec/lib/node_modules/notes",
                Some("notes@2"),
            ),
            (
                "Cellar/notes-cli/1.5.0/Cellar/partial/notes",
                Some("notes-cli"),
            ),
        ] {
            let executable = scratch.0.join(layout);
            std::fs::create_dir_all(executable.parent().expect("a parent")).expect("bin exists");
            std::fs::write(&executable, "test").expect("binary exists");
            let real = executable.canonicalize().expect("the executable resolves");
            for platform in ["linux", "darwin", "win32"] {
                let facts = DirectoryFacts::new(facts.env.clone(), &facts.home, platform);
                let found = ReleaseFacts::new(Build::Source)
                    .with_installation("notes", &facts, &executable)
                    .installation;
                let expected = match (platform, formula) {
                    ("win32", _) | (_, None) => serde_json::Value::Null,
                    (_, Some(formula)) => {
                        serde_json::json!({"formula": formula, "method": "brew", "path": real})
                    }
                };
                assert_eq!(
                    serde_json::to_value(found).expect("JSON"),
                    expected,
                    "{layout} on {platform}"
                );
            }
        }
    }

    #[test]
    fn cargo_identifies_the_crate_version_and_source_only_for_a_listed_binary() {
        let (scratch, _, _) = recorded("cargo", "invalid record");
        let home = scratch.0.join("home");
        for (folder, variable, bin, contents, expected) in [
            (
                ".cargo",
                None,
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (registry+https://github.com/rust-lang/crates.io-index)":{"bins":["notes","notes-admin"]}}}"#,
                ),
                Some((
                    "notes-cli",
                    "1.5.0",
                    "registry+https://github.com/rust-lang/crates.io-index",
                )),
            ),
            (
                "binstall",
                Some("CARGO_HOME"),
                "notes",
                // cargo-binstall's `e2e-tests/crates2-json.sh` checks this entry shape.
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (registry+https://github.com/rust-lang/crates.io-index)":{"all_features":false,"bins":["notes"],"features":[],"no_default_features":false,"profile":"release","rustc":null,"target":null,"version_req":null}},"future":1}"#,
                ),
                Some((
                    "notes-cli",
                    "1.5.0",
                    "registry+https://github.com/rust-lang/crates.io-index",
                )),
            ),
            (
                "cargo-home",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"],"version_req":"1.5.0","target":null,"profile":"release","features":[],"all_features":false,"no_default_features":false,"rustc":null}}}"#,
                ),
                Some(("notes-cli", "1.5.0", "sparse+https://index.crates.io/")),
            ),
            (
                "install-root",
                Some("CARGO_INSTALL_ROOT"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 2.0.0 (git+https://example.com/client?branch=main#123abc)":{"bins":["notes"]}}}"#,
                ),
                Some((
                    "notes-cli",
                    "2.0.0",
                    "git+https://example.com/client?branch=main#123abc",
                )),
            ),
            (
                "path-root",
                Some("CARGO_INSTALL_ROOT"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 2.0.0 (path+file:///src/notes)":{"bins":["notes"]}}}"#,
                ),
                Some(("notes-cli", "2.0.0", "path+file:///src/notes")),
            ),
            ("missing", Some("CARGO_HOME"), "notes", None, None),
            ("garbled", Some("CARGO_HOME"), "notes", Some("{"), None),
            (
                "not-listed",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes-admin"]}}}"#,
                ),
                None,
            ),
            (
                "damaged-entry",
                Some("CARGO_HOME"),
                "notes",
                Some(r#"{"installs":{"notes-cli":{"bins":["notes"]}}}"#),
                None,
            ),
            (
                "missing-version-field",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli (sparse+https://index.crates.io/)":{"bins":["notes"]}}}"#,
                ),
                None,
            ),
            (
                "unterminated-source",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/":{"bins":["notes"]}}}"#,
                ),
                None,
            ),
            (
                "damaged-unrelated-entry",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]},"other":{"bins":["other"]},"another":null}}"#,
                ),
                Some(("notes-cli", "1.5.0", "sparse+https://index.crates.io/")),
            ),
            (
                "opaque-version-and-source",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli future-version (future-source)":{"bins":["notes"]}}}"#,
                ),
                Some(("notes-cli", "future-version", "future-source")),
            ),
            (
                "ambiguous-owner",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]},"other 1.5.0 (path+file:///src/other)":{"bins":["notes"]}}}"#,
                ),
                None,
            ),
            (
                "array-entry",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":[["notes"]]}}"#,
                ),
                None,
            ),
            (
                "array-record",
                Some("CARGO_HOME"),
                "notes",
                Some(
                    r#"[{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]}}]"#,
                ),
                None,
            ),
        ] {
            let root = home.join(folder);
            let path = root.join("bin").join(bin);
            std::fs::create_dir_all(root.join("bin")).expect("bin exists");
            std::fs::write(&path, "test").expect("binary exists");
            if let Some(contents) = contents {
                std::fs::write(root.join(".crates2.json"), contents)
                    .expect("Cargo's record exists");
            }
            let env = variable.map_or_else(Env::new, |variable| {
                Env::from([(variable.to_owned(), root.to_string_lossy().into_owned())])
            });
            let facts = DirectoryFacts::new(env, &home, "linux");
            let found = ReleaseFacts::new(Build::Source)
                .with_installation("notes", &facts, &path)
                .installation;
            let expected = expected.map(|(name, version, source)| {
                serde_json::json!({
                    "cargo": {"name": name, "version": version, "source": source},
                    "method": "cargo",
                    "path": path.canonicalize().expect("the executable resolves"),
                })
            });
            assert_eq!(
                serde_json::to_value(found).expect("JSON"),
                expected.unwrap_or_default(),
                "{folder}",
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn cargo_ignores_relative_install_roots_and_cargo_homes() {
        let scratch = Scratch::new("cargo-relative-roots");
        let home = scratch.0.join("home");
        let root = scratch.0.join("relative-root");
        let binary = cargo_binary(&root);
        let default_binary = cargo_binary(&home.join(".cargo"));
        let relative = cwd_relative(&root);
        assert_eq!(
            relative.canonicalize().expect("the relative root resolves"),
            root.canonicalize().expect("the root resolves")
        );

        for variable in ["CARGO_INSTALL_ROOT", "CARGO_HOME"] {
            let env = Env::from([(variable.to_owned(), relative.to_string_lossy().into_owned())]);
            let facts = DirectoryFacts::new(env, &home, "linux");
            assert_eq!(
                package_manager_installation(&facts, &binary),
                None,
                "{variable}"
            );
            assert!(
                package_manager_installation(&facts, &default_binary).is_some(),
                "{variable}"
            );
        }
    }

    #[test]
    fn an_absolute_cargo_home_hides_the_default_cargo_root() {
        let scratch = Scratch::new("cargo-home-override");
        let home = scratch.0.join("home");
        let default_binary = cargo_binary(&home.join(".cargo"));
        let root = scratch.0.join("cargo");
        let binary = cargo_binary(&root);
        let env = Env::from([("CARGO_HOME".to_owned(), root.to_string_lossy().into_owned())]);
        let facts = DirectoryFacts::new(env, &home, "linux");
        assert!(package_manager_installation(&facts, &binary).is_some());
        assert_eq!(package_manager_installation(&facts, &default_binary), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_relative_or_unset_home_gives_no_default_cargo_root() {
        let scratch = Scratch::new("cargo-unusable-home");
        let home = scratch.0.join("home");
        let binary = cargo_binary(&home.join(".cargo"));
        for invalid_home in [cwd_relative(&home), PathBuf::new()] {
            let facts = DirectoryFacts::new(Env::new(), invalid_home, "linux");
            assert_eq!(package_manager_installation(&facts, &binary), None);
        }
    }

    #[test]
    fn a_cargo_listing_does_not_apply_outside_its_bin_directory() {
        let scratch = Scratch::new("cargo-root-mismatch");
        cargo_binary(&scratch.0.join(".cargo"));
        let outside = scratch.0.join("notes");
        std::fs::write(&outside, "test").expect("binary exists");
        let facts = DirectoryFacts::new(Env::new(), &scratch.0, "linux");
        assert_eq!(package_manager_installation(&facts, &outside), None);
    }

    #[cfg(unix)]
    #[test]
    fn the_running_realpath_falls_back_to_its_manager_unless_a_matching_record_supplies_facts() {
        let (scratch, facts, _) = recorded("managed", "");
        let cargo = facts.home.join(".cargo");
        std::fs::create_dir_all(cargo.join("bin")).expect("Cargo bin exists");
        std::fs::write(cargo.join(".crates2.json"), r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]}}}"#)
            .expect("Cargo's record exists");
        let directory = scratch.0.join("state/notes/installation");
        let install_json = directory.join("install.json");
        let compiled = ReleaseFacts::new(Build::Distributed)
            .release(Release::new("1.5.0", "acme/notes").asset("notes-linux-x64"));
        for (path, method) in [
            (scratch.0.join("Cellar/notes-cli/1.5.0/bin/notes"), "brew"),
            (cargo.join("bin/notes"), "cargo"),
        ] {
            std::fs::create_dir_all(path.parent().expect("a parent")).expect("bin exists");
            std::fs::write(&path, "test").expect("binary exists");
            let link = scratch.0.join(format!("{method}-link"));
            std::os::unix::fs::symlink(&path, &link).expect("the executable has a link");
            let capture = |executable: &Path| {
                compiled
                    .clone()
                    .with_installation("notes", &facts, executable)
                    .installation
            };

            std::fs::write(&install_json, record(link.to_str().expect("a UTF-8 path")))
                .expect("the matching record exists");
            assert_eq!(
                capture(&path),
                Some(Installation::new(
                    "script",
                    link.to_str().expect("a UTF-8 path"),
                    DIGEST
                ))
            );

            for invalid in [record("/fixture/a-missing-path"), "{".to_owned()] {
                std::fs::write(&install_json, invalid).expect("the bad record exists");
                let detected = capture(&link).expect("manager owns the resolved executable");
                assert_eq!(detected.method, method);
                assert_eq!(
                    Path::new(&detected.path),
                    path.canonicalize().expect("binary resolves")
                );
                assert_eq!(detected.digest, None);
            }
        }
    }

    #[test]
    fn an_outside_path_an_incomplete_cellar_and_an_oversize_cargo_record_give_no_installation() {
        let (scratch, facts, _) = recorded("unsupported", "");
        let with_installation = |path: &Path| {
            ReleaseFacts::new(Build::Source)
                .with_installation("notes", &facts, path)
                .installation
        };
        assert_eq!(with_installation(&scratch.0.join("missing")), None);
        for layout in [
            "bin/notes",
            "notCellar/notes/1/bin/notes",
            "Cellar/notes/notes",
            "opt/mise/installs/notes/1.5/bin/notes",
            "nix/store/pkg-notes-1.5/bin/notes",
            "usr/bin/notes",
            "prefix/lib/node_modules/notes/bin/notes",
            "home/.cargo/bin/notes",
        ] {
            let path = scratch.0.join(layout);
            std::fs::create_dir_all(path.parent().expect("a parent")).expect("bin exists");
            std::fs::write(&path, "test").expect("binary exists");
            let cargo_record = facts.home.join(".cargo/.crates2.json");
            if path.ends_with(".cargo/bin/notes") {
                let mut content = r#"{"installs":{"notes-cli 1.5.0 (sparse+https://index.crates.io/)":{"bins":["notes"]}}}"#.to_owned();
                content.push_str(&" ".repeat(RECORD_LIMIT as usize));
                std::fs::write(cargo_record, content).expect("the large record exists");
            }
            assert_eq!(with_installation(&path), None, "{layout}");
        }
    }

    #[test]
    fn a_record_naming_another_path_is_no_installation() {
        let (scratch, facts, binary) = recorded("other", &record("/loom-test/elsewhere/notes"));
        assert_eq!(read_installation("notes", &facts, &binary), None);
        let copy = scratch.0.join("copy");
        std::fs::write(&copy, "test").expect("the copy is written");
        let (_scratch, facts, _) = recorded("copy", &record("{binary}"));
        assert_eq!(read_installation("notes", &facts, &copy), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_the_running_executable_resolves_to_it() {
        let (scratch, _, binary) = recorded("link", "");
        let link = scratch.0.join("link");
        std::os::unix::fs::symlink(&binary, &link).expect("the link is made");
        let directory = scratch.0.join("state").join("notes").join("installation");
        std::fs::write(
            directory.join("install.json"),
            record(&link.to_string_lossy()),
        )
        .expect("the record is rewritten");
        let mut env = Env::new();
        env.insert(
            "XDG_STATE_HOME".to_owned(),
            scratch.0.join("state").to_string_lossy().into_owned(),
        );
        let facts = DirectoryFacts::new(env, "/loom-test/home", "linux");
        assert!(read_installation("notes", &facts, &binary).is_some());
    }

    #[test]
    fn malformed_content_and_an_unknown_format_are_no_installation() {
        let cases = [
            "not json".to_owned(),
            "[]".to_owned(),
            record("{binary}").replace(r#""format":1"#, r#""format":2"#),
            record("{binary}").replace(r#""method":"script""#, r#""method":"""#),
            record("{binary}").replace(DIGEST, "sha256:ABC"),
            record("{binary}").replace(DIGEST, &DIGEST.to_uppercase()),
            record("{binary}").replace(r#""path":"{binary}""#, r#""path":"bin/notes""#),
        ];
        for (index, content) in cases.iter().enumerate() {
            let (_scratch, facts, binary) = recorded(&format!("malformed-{index}"), content);
            assert_eq!(
                read_installation("notes", &facts, &binary),
                None,
                "{content}"
            );
        }
    }

    #[test]
    fn members_in_any_order_and_unknown_members_still_read() {
        let content = format!(
            r#"{{"digest":"{DIGEST}","extra":true,"path":"{{binary}}","method":"script","format":1}}"#
        );
        let (_scratch, facts, binary) = recorded("order", &content);
        assert!(read_installation("notes", &facts, &binary).is_some());
    }

    #[test]
    fn a_missing_file_or_a_needed_variable_is_no_installation() {
        let (scratch, _, binary) = recorded("missing", "");
        let facts = DirectoryFacts::new(Env::new(), scratch.0.join("nowhere"), "linux");
        assert_eq!(read_installation("notes", &facts, &binary), None);
        let homeless = DirectoryFacts::new(Env::new(), "", "linux");
        assert_eq!(read_installation("notes", &homeless, &binary), None);
    }

    #[test]
    fn a_record_over_one_mebibyte_is_no_installation() {
        let padded = record("{binary}").replace(
            r#""format":1"#,
            &format!(r#""format":1,"pad":"{}""#, "x".repeat(1024 * 1024)),
        );
        let (_scratch, facts, binary) = recorded("large", &padded);
        assert_eq!(read_installation("notes", &facts, &binary), None);
    }

    #[test]
    fn only_a_release_with_an_asset_reads_the_record() {
        let (_scratch, facts, binary) = recorded("asset", &record("{binary}"));
        let bare = ReleaseFacts::new(Build::Distributed);
        assert_eq!(
            bare.clone().with_installation("notes", &facts, &binary),
            bare
        );
        let unasseted =
            ReleaseFacts::new(Build::Distributed).release(Release::new("1.0.0", "acme/notes"));
        assert_eq!(
            unasseted
                .clone()
                .with_installation("notes", &facts, &binary)
                .installation,
            None
        );
        let compiled = ReleaseFacts::new(Build::Distributed)
            .release(Release::new("1.0.0", "acme/notes").asset("notes-linux-x64"));
        assert_eq!(
            compiled
                .with_installation("notes", &facts, &binary)
                .installation,
            Some(Installation::new(
                "script",
                binary.to_string_lossy(),
                DIGEST
            ))
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_record_that_is_a_fifo_is_no_installation_and_is_never_opened() {
        let (scratch, facts, binary) = recorded("fifo", "");
        let record = scratch
            .0
            .join("state")
            .join("notes")
            .join("installation")
            .join("install.json");
        std::fs::remove_file(&record).expect("the record is removed");
        // The mkfifo program, because rustix offers no mkfifo on Apple targets.
        assert!(
            std::process::Command::new("mkfifo")
                .arg(&record)
                .status()
                .expect("mkfifo runs")
                .success(),
            "the FIFO is made"
        );
        let (done, finished) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = done.send(read_installation("notes", &facts, &binary));
        });
        assert_eq!(
            finished.recv_timeout(std::time::Duration::from_secs(5)),
            Ok(None),
            "the reader answers at once, without waiting for a writer"
        );
    }

    #[test]
    fn a_small_file_decodes_an_invalid_byte_as_a_replacement_character() {
        let scratch = Scratch::new("lossy");
        let file = scratch.0.join("text");
        std::fs::write(&file, b"a\xffb").expect("the file is written");
        assert_eq!(read_small_file(&file, 10).as_deref(), Some("a\u{fffd}b"));
        assert_eq!(read_small_file(&file, 2), None);
    }

    #[test]
    fn a_small_file_read_refuses_a_directory() {
        let scratch = Scratch::new("directory");
        assert_eq!(read_small_file(Path::new(&scratch.0), 10), None);
    }
}
