//! A folder core locates from an environment variable is named by the variable's exact bytes. Each
//! case puts a folder whose name ends in byte 0xFF beside one whose name ends in U+FFFD, the
//! spelling the text copy of the environment holds for the first. The folders need a file system
//! that accepts such a name, which macOS's does not.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use loomcli_core::{
    Application, ApplicationDirectory, Context, DetachedSpawnOptions, DirectoryFacts,
    DirectoryLookup, Env, NativeEnv, ProcessFields, RunOptions, SpawnOptions,
    application_directory, package_manager_installation, process_handle,
};

/// A fresh folder for one case, removed when the case ends.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!(
            "native-folders-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Self(root.canonicalize().unwrap())
    }

    /// The selected folder, whose name ends in byte 0xFF, and the one its text spells.
    fn pair(&self, name: &str) -> (PathBuf, PathBuf) {
        let mut bytes = name.as_bytes().to_vec();
        bytes.push(0xff);
        let selected = self.0.join(OsString::from_vec(bytes));
        let spelled = self.0.join(format!("{name}\u{fffd}"));
        fs::create_dir(&selected).unwrap();
        fs::create_dir(&spelled).unwrap();
        (selected, spelled)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The facts of a Linux run whose variables hold these folders, as the process reports them.
fn facts(variables: &[(&str, &Path)]) -> DirectoryFacts {
    let mut env = Env::new();
    let mut native = NativeEnv::new();
    for (name, value) in variables {
        env.insert((*name).to_owned(), value.to_string_lossy().into_owned());
        native.insert((*name).to_owned(), value.as_os_str().to_owned());
    }
    DirectoryFacts::new(env, "/home/me", "linux").with_native_env(native)
}

#[test]
fn the_state_and_cache_directories_are_under_the_folder_the_variable_names() {
    let scratch = Scratch::new();
    for (kind, variable, below) in [
        (
            ApplicationDirectory::Installation,
            "XDG_STATE_HOME",
            "notes/installation",
        ),
        (ApplicationDirectory::Logs, "XDG_STATE_HOME", "notes"),
        (ApplicationDirectory::Cache, "XDG_CACHE_HOME", "notes"),
    ] {
        let name = format!("{kind:?}");
        let (selected, spelled) = scratch.pair(&name);
        for (base, mark) in [(&selected, "selected"), (&spelled, "spelled")] {
            fs::create_dir_all(base.join(below)).unwrap();
            fs::write(base.join(below).join("mark"), mark).unwrap();
        }
        let DirectoryLookup::Path(directory) =
            application_directory(kind, "notes", &facts(&[(variable, &selected)]))
        else {
            panic!("the variable names the directory");
        };
        assert_eq!(directory, selected.join(below));
        assert_eq!(
            fs::read_to_string(directory.join("mark")).unwrap(),
            "selected"
        );
    }
}

#[test]
fn the_cargo_roots_are_the_folders_the_variables_name() {
    for variable in ["CARGO_INSTALL_ROOT", "CARGO_HOME"] {
        let scratch = Scratch::new();
        // Both roots share one `bin`, so the executable's own path is UTF-8 and only the record
        // each root holds tells them apart.
        let bin = scratch.0.join("bin");
        fs::create_dir(&bin).unwrap();
        fs::write(bin.join("notes"), "").unwrap();
        let (selected, spelled) = scratch.pair("cargo");
        for (root, version) in [(&selected, "1.0.0"), (&spelled, "2.0.0")] {
            symlink(&bin, root.join("bin")).unwrap();
            fs::write(
                root.join(".crates2.json"),
                format!(r#"{{"installs":{{"notes {version} (path)":{{"bins":["notes"]}}}}}}"#),
            )
            .unwrap();
        }
        let installation =
            package_manager_installation(&facts(&[(variable, &selected)]), &bin.join("notes"));
        assert_eq!(
            installation
                .and_then(|installation| installation.cargo)
                .map(|package| package.version),
            Some("1.0.0".to_owned()),
            "{variable}"
        );
    }
}

/// Set in the child that reports the real handle's folders.
const REPORTS: &str = "LOOM_TEST_REPORTS_FOLDERS";

/// The child of [`the_real_handle_reads_home_and_tmpdir_by_their_bytes`]: it reads the file in
/// each folder its handle names.
#[test]
fn folders_child() {
    if std::env::var_os(REPORTS).is_none() {
        return;
    }
    let handle = process_handle(ProcessFields::new());
    for folder in [handle.home(), handle.tmpdir()] {
        println!(
            "FOLDER:{}:{}",
            folder.as_os_str().as_bytes().escape_ascii(),
            fs::read_to_string(folder.join("mark")).unwrap()
        );
    }
}

// Only a real process has an environment the real handle reads by its bytes, so this binary starts
// again with `HOME` and `TMPDIR` under its own scratch folder.
#[test]
fn the_real_handle_reads_home_and_tmpdir_by_their_bytes() {
    let scratch = Scratch::new();
    let home = scratch.pair("home");
    let tmpdir = scratch.pair("tmp");
    for (selected, spelled) in [&home, &tmpdir] {
        fs::write(selected.join("mark"), "selected").unwrap();
        fs::write(spelled.join("mark"), "spelled").unwrap();
    }
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "native_folders::folders_child", "--nocapture"])
        .env_clear()
        .env(REPORTS, "1")
        .env("HOME", &home.0)
        .env("TMPDIR", &tmpdir.0)
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&child.stdout);
    let reported: Vec<&str> = stdout
        .lines()
        .filter_map(|line| Some(line.split_once("FOLDER:")?.1))
        .collect();
    let expected = |folder: &Path| {
        let name: &OsStr = folder.as_os_str();
        format!("{}:selected", name.as_bytes().escape_ascii())
    };
    assert_eq!(
        reported,
        [expected(&home.0), expected(&tmpdir.0)],
        "{child:?}"
    );
}

/// Set in the child that starts children of its own. It names the folder a changed value points at.
const STARTS: &str = "LOOM_TEST_STARTS_CHILDREN";

/// What the started shell does: it marks the folder `XDG_CACHE_HOME` names, then the folder its
/// first word names with what `HOME` holds.
const MARK: &str =
    r#"printf %s "$1" > "$XDG_CACHE_HOME/$1" && printf %s "${HOME-unset}" > "$2/$1.home""#;

/// The child of [`a_child_program_receives_an_unchanged_variable_by_its_bytes`]: from a run on the
/// real handle, it starts an attached and a detached child with the run's environment, then one
/// with a variable changed and one removed.
#[tokio::test]
async fn children_child() {
    let Some(report) = std::env::var_os(STARTS) else {
        return;
    };
    let report = report.into_string().unwrap();
    let app = Application::new("notes").action(move |ctx: Context| {
        let report = report.clone();
        async move {
            let words = |case: &str| ["-c", MARK, "sh", case, &report].map(str::to_owned);
            let inherited = ctx
                .host
                .spawn("/bin/sh", words("attached"), SpawnOptions::new());
            inherited.exited().await;
            let detached =
                ctx.host
                    .spawn_detached("/bin/sh", words("detached"), DetachedSpawnOptions::new());
            detached.exited().await;
            let mut env = ctx.host.env.clone();
            env.insert("XDG_CACHE_HOME".to_owned(), report.clone());
            env.remove("HOME");
            let changed = ctx
                .host
                .spawn("/bin/sh", words("changed"), SpawnOptions::new().env(env));
            changed.exited().await;
            Ok::<_, loomcli_core::Error>(())
        }
    });
    let handle = process_handle(ProcessFields::new().argv(Vec::<OsString>::new()));
    let code = app.run(RunOptions::new().process(handle)).await;
    assert_eq!(code.get(), 0);
}

// The child's environment is the behavior, so both the run and its children are real processes. A
// detached child is how an update notice refreshes the cache its parent reads.
#[test]
fn a_child_program_receives_an_unchanged_variable_by_its_bytes() {
    let scratch = Scratch::new();
    let (home, spelled_home) = scratch.pair("home");
    let (cache, spelled_cache) = scratch.pair("cache");
    let report = scratch.0.join("report");
    fs::create_dir(&report).unwrap();
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "native_folders::children_child", "--nocapture"])
        .env_clear()
        .env(STARTS, &report)
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("XDG_CACHE_HOME", &cache)
        .env("XDG_CONFIG_HOME", &report)
        .env("XDG_DATA_HOME", &report)
        .env("XDG_STATE_HOME", &report)
        .output()
        .unwrap();
    assert!(child.status.success(), "{child:?}");
    for case in ["attached", "detached"] {
        assert!(cache.join(case).is_file(), "{case}: {child:?}");
        assert_eq!(
            fs::read(report.join(format!("{case}.home"))).unwrap(),
            home.as_os_str().as_bytes(),
            "{case}"
        );
    }
    assert!(report.join("changed").is_file(), "{child:?}");
    assert_eq!(fs::read(report.join("changed.home")).unwrap(), b"unset");
    for folder in [&spelled_home, &spelled_cache] {
        assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
    }
}
