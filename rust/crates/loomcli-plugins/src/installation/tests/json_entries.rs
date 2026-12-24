//! JSON entries, for what a run of the agent hooks plugin cannot show, ported from
//! `json-entries.test.ts`: a run stopped around a write, a file another program saves during one,
//! and the record a stopped run leaves.
//!
//! - Recovery. A run stopped before the rename leaves a `pending` file whose next run records the
//!   prior value or none, and one stopped after it the intended value. An entry whose prior and
//!   intended values are equal stays recorded without its file being read. A leftover staging file
//!   beside the JSON file's real path is removed.
//! - A new file. One the run is stopped or fails while creating is never left partial, and the next
//!   run creates it.
//! - A file that changed. A file saved while the run writes fails the run with the saved bytes kept,
//!   no staging file left, and the plugin's file pending.
//! - The record. A malformed entry makes the plugin's file damaged.

use std::collections::BTreeSet;
use std::os::unix::fs::symlink;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};

use serde_json::{Value, json};

use super::super::{
    Cancellation, EntryChange, InstallOutcome, InstallRequest, InstalledEntry, JsonEntry,
    PluginRecord, RecordedRead, Refusal, RefusalReason, Step, UninstallRequest,
};
use super::*;

/// The payload of a run the test stopped.
struct Stopped;

/// Runs `run` with a trap at every step. `None` when the trap stopped it, which leaves the disk as
/// a killed process does, because a stopped run cleans nothing up.
fn trapped<T>(trap: impl Fn(Step<'_>) + 'static, run: impl FnOnce() -> T) -> Option<T> {
    match catch_unwind(AssertUnwindSafe(|| at_steps(trap, run))) {
        Ok(value) => Some(value),
        Err(payload) if payload.is::<Stopped>() => None,
        Err(payload) => resume_unwind(payload),
    }
}

/// Stops the run, with no report of a panic.
fn stop() -> ! {
    resume_unwind(Box::new(Stopped))
}

struct Running;

impl Cancellation for Running {
    fn throw_if_cancelled(&self) -> Result<(), Error> {
        Ok(())
    }
}

/// A temporary root with a JSON file and a record directory.
struct Store {
    root: Sandbox,
    path: PathBuf,
}

impl Store {
    fn new(text: &str) -> Self {
        let root = Sandbox::new();
        let path = root.0.join("settings.json");
        fs::write(&path, text).unwrap();
        Self { root, path }
    }

    fn record(&self) -> PluginRecord {
        PluginRecord::new(self.root.0.join("record"), "agent-hooks.claude")
    }

    fn entry(&self, value: Value) -> JsonEntry {
        JsonEntry {
            path: self.path.clone(),
            pointer: vec!["hooks".into(), "Stop".into()],
            value,
        }
    }

    fn install(&self, entry: InstalledEntry) -> Result<EntryChange, InstallationError> {
        let request = InstallRequest::new().entries([entry]);
        match self.record().install(&request, &Running)? {
            InstallOutcome::Installed(done) => Ok(done.entries[0].change),
            InstallOutcome::Refused(refused) => panic!("{refused:?}"),
        }
    }

    fn uninstall(&self) {
        self.record()
            .uninstall(&UninstallRequest::new(), &Running)
            .unwrap();
    }

    fn values(&self) -> Value {
        let text = fs::read_to_string(&self.path).unwrap();
        serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).unwrap()["hooks"]["Stop"]
            .take()
    }

    fn recorded(&self) -> Vec<JsonEntry> {
        match self.record().read().unwrap() {
            RecordedRead::Read { entries, .. } => entries,
            RecordedRead::Refused(refusal) => panic!("{refusal:?}"),
        }
    }

    fn owner(&self) -> Value {
        serde_json::from_slice(&fs::read(self.record().path()).unwrap()).unwrap()
    }

    fn write_owner(&self, state: &str, entry: &Value) {
        fs::create_dir(self.root.0.join("record")).unwrap();
        let file = json!({
            "format": 1, "state": state, "directories": [], "files": [], "entries": [entry]
        });
        fs::write(self.record().path(), file.to_string()).unwrap();
    }

    /// What the root holds, in no order, because file systems list a folder differently.
    fn names(&self) -> BTreeSet<String> {
        fs::read_dir(&self.root.0)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }
}

fn names<const N: usize>(names: [&str; N]) -> BTreeSet<String> {
    names.map(str::to_owned).into()
}

/// A trap that stops the run right before or after the rename onto `path`.
fn stop_at_rename(path: &Path, after: bool) -> impl Fn(Step<'_>) + 'static {
    let path = path.to_path_buf();
    move |step| match step {
        Step::BeforeRename { to, .. } if !after && to == path => stop(),
        Step::AfterRename { to, .. } if after && to == path => stop(),
        _ => {}
    }
}

/// A trap that acts once the run opened its staging file beside `path`, before it fills it.
fn at_staging(path: &Path, act: impl Fn() + 'static) -> impl Fn(Step<'_>) + 'static {
    let folder = path.parent().unwrap().to_path_buf();
    move |step| {
        if let Step::AfterExclusiveCreate(staging) = step
            && staging.parent() == Some(&folder)
        {
            act();
        }
    }
}

#[test]
fn a_run_stopped_around_the_rename_that_adds_an_entry_is_read_by_what_the_file_holds() {
    for (after, held, recorded) in [(false, json!([1]), None), (true, json!([1, 2]), Some(2))] {
        let store = Store::new(r#"{"hooks":{"Stop":[1]}}"#);
        let entry = store.entry(json!(2));
        let run = trapped(stop_at_rename(&store.path, after), || {
            store.install(InstalledEntry::new(entry.clone()))
        });
        assert!(run.is_none());
        assert_eq!(
            store.owner(),
            json!({
                "format": 1, "state": "pending", "directories": [], "files": [],
                "entries": [{
                    "path": store.path, "pointer": ["hooks", "Stop"], "prior": null, "intended": 2
                }]
            })
        );
        assert_eq!(store.values(), held);
        let expected: Vec<_> = recorded
            .map(|value| store.entry(json!(value)))
            .into_iter()
            .collect();
        assert_eq!(store.recorded(), expected);
        // Reading recovers nothing.
        assert_eq!(store.owner()["state"], "pending");
        store.uninstall();
        assert_eq!(store.values(), json!([1]));
        assert_eq!(store.names(), names(["record", "settings.json"]));
        assert!(!store.record().path().exists());
    }
}

#[test]
fn a_run_stopped_around_the_rename_that_replaces_an_entry_records_the_value_the_file_holds() {
    for (after, held, change) in [
        (false, 2, EntryChange::Replaced),
        (true, 3, EntryChange::Unchanged),
    ] {
        let store = Store::new(r#"{"hooks":{"Stop":[1]}}"#);
        let entry = |value: i32| store.entry(json!(value));
        store.install(InstalledEntry::new(entry(2))).unwrap();
        let listed = |recorded| InstalledEntry::new(entry(3)).recorded(Some(entry(recorded)));
        let run = trapped(stop_at_rename(&store.path, after), || {
            store.install(listed(2))
        });
        assert!(run.is_none());
        assert_eq!(store.recorded(), [entry(held)]);
        assert_eq!(store.install(listed(held)).unwrap(), change);
        assert_eq!(store.values(), json!([1, 3]));
        assert_eq!(store.recorded(), [entry(3)]);
        assert_eq!(store.owner()["state"], "committed");
        assert_eq!(store.names(), names(["record", "settings.json"]));
    }
}

#[test]
fn a_run_stopped_around_the_rename_that_removes_an_entry_is_finished_by_the_next() {
    for after in [false, true] {
        let store = Store::new(r#"{"hooks":{"Stop":[1]}}"#);
        store
            .install(InstalledEntry::new(store.entry(json!(2))))
            .unwrap();
        let run = trapped(stop_at_rename(&store.path, after), || store.uninstall());
        assert!(run.is_none());
        store.uninstall();
        assert_eq!(store.values(), json!([1]));
        assert!(!store.record().path().exists());
    }
}

#[test]
fn a_replacement_stopped_before_its_rename_keeps_the_recorded_value_beside_the_operators() {
    let store = Store::new(r#"{"hooks":{"Stop":[3]}}"#);
    let entry = |value: i32| store.entry(json!(value));
    store.install(InstalledEntry::new(entry(2))).unwrap();
    let run = trapped(stop_at_rename(&store.path, false), || {
        store.install(InstalledEntry::new(entry(3)).recorded(Some(entry(2))))
    });
    assert!(run.is_none());
    assert_eq!(store.recorded(), [entry(2)]);
    store.uninstall();
    assert_eq!(store.values(), json!([3]));
}

#[test]
fn recovery_removes_a_staging_file_beside_the_real_path_of_a_linked_file() {
    let store = Store::new("{}");
    let real = store.root.0.join("dotfiles");
    fs::create_dir(&real).unwrap();
    fs::rename(&store.path, real.join("claude.json")).unwrap();
    symlink(real.join("claude.json"), &store.path).unwrap();
    let entry = || InstalledEntry::new(store.entry(json!(2)));
    let run = trapped(stop_at_rename(&real.join("claude.json"), false), || {
        store.install(entry())
    });
    assert!(run.is_none());
    assert_eq!(fs::read_dir(&real).unwrap().count(), 2);
    assert_eq!(store.install(entry()).unwrap(), EntryChange::Added);
    assert_eq!(fs::read_dir(&real).unwrap().count(), 1);
    assert!(store.path.is_symlink());
}

#[test]
fn a_pending_entry_with_equal_values_stays_recorded_without_its_file_being_read() {
    let store = Store::new("not JSON");
    store.write_owner(
        "pending",
        &json!({"path": store.path, "pointer": ["hooks", "Stop"], "prior": 2, "intended": 2.0}),
    );
    let recorded = store.recorded();
    assert_eq!(recorded, [store.entry(json!(2.0))]);
    let held = InstalledEntry::new(store.entry(json!(3)))
        .recorded(recorded.first().cloned())
        .hold(true);
    assert_eq!(store.install(held).unwrap(), EntryChange::Held);
    assert_eq!(store.owner()["state"], "committed");
    // A number is written as JSON.stringify writes it.
    assert!(
        fs::read_to_string(store.record().path())
            .unwrap()
            .contains(r#""value":2}"#)
    );
    assert_eq!(fs::read_to_string(&store.path).unwrap(), "not JSON");
}

#[test]
fn a_pending_entry_whose_file_holds_neither_value_is_no_longer_recorded() {
    let store = Store::new(r#"{"hooks":{"Stop":[1]}}"#);
    store.write_owner(
        "pending",
        &json!({"path": store.path, "pointer": ["hooks", "Stop"], "prior": 2, "intended": 3}),
    );
    assert_eq!(store.recorded(), []);
}

#[test]
fn a_pending_entry_whose_file_cannot_be_used_stays_as_it_was() {
    let store = Store::new("not JSON");
    store.write_owner(
        "pending",
        &json!({"path": store.path, "pointer": ["hooks", "Stop"], "prior": null, "intended": 3}),
    );
    assert_eq!(store.recorded(), [store.entry(json!(3))]);
}

fn assert_changed(error: InstallationError, path: &Path) {
    assert_fatal(
        error,
        &format!(
            "Cannot change {} because it changed while it was being read. Run the command again.",
            nowrap(path.to_str().unwrap())
        ),
    );
}

#[test]
fn a_file_saved_during_the_write_fails_the_run_and_keeps_the_saved_bytes() {
    for saved in [
        r#"{"hooks":{"Stop":[1]},"model":"new"}"#,
        // The text alone would not tell this one.
        "\u{feff}{\"hooks\":{\"Stop\":[1]}}",
    ] {
        let store = Store::new(r#"{"hooks":{"Stop":[1]}}"#);
        let entry = || InstalledEntry::new(store.entry(json!(2)));
        let path = store.path.clone();
        let save = at_staging(&store.path, move || fs::write(&path, saved).unwrap());
        let error = trapped(save, || store.install(entry()))
            .unwrap()
            .unwrap_err();
        assert_changed(error, &store.path);
        assert_eq!(fs::read_to_string(&store.path).unwrap(), saved);
        assert_eq!(store.names(), names(["record", "settings.json"]));
        assert_eq!(store.owner()["state"], "pending");
        assert_eq!(store.install(entry()).unwrap(), EntryChange::Added);
        assert_eq!(store.values(), json!([1, 2]));
    }
}

#[test]
fn a_file_saved_as_no_json_after_the_plugin_judged_it_fails_the_run_unchanged() {
    for saved in ["{", r#"{"hooks":[]}"#, r#"{"hooks":{"Stop":{}}}"#] {
        let store = Store::new(saved);
        let error = store
            .install(InstalledEntry::new(store.entry(json!(2))))
            .unwrap_err();
        assert_changed(error, &store.path);
        assert_eq!(fs::read_to_string(&store.path).unwrap(), saved);
        assert_eq!(store.names(), names(["settings.json"]));
    }
}

#[test]
fn a_new_file_another_program_saves_first_keeps_its_bytes_and_the_run_fails() {
    let store = Store::new("");
    fs::remove_file(&store.path).unwrap();
    let path = store.path.clone();
    let save = at_staging(&store.path, move || {
        fs::write(&path, "{\"model\":\"opus\"}\n").unwrap();
    });
    let error = trapped(save, || {
        store.install(InstalledEntry::new(store.entry(json!(2))))
    })
    .unwrap()
    .unwrap_err();
    assert_changed(error, &store.path);
    assert_eq!(
        fs::read_to_string(&store.path).unwrap(),
        "{\"model\":\"opus\"}\n"
    );
    assert_eq!(store.names(), names(["record", "settings.json"]));
}

#[test]
fn a_run_stopped_or_failing_while_it_creates_the_file_leaves_none_and_the_next_creates_it() {
    let new = || {
        let store = Store::new("");
        fs::remove_file(&store.path).unwrap();
        store
    };
    let created = |store: &Store| {
        assert!(!store.path.exists());
        let entry = InstalledEntry::new(store.entry(json!(2)));
        assert_eq!(store.install(entry).unwrap(), EntryChange::Added);
        assert_eq!(store.values(), json!([2]));
        assert_eq!(store.names(), names(["record", "settings.json"]));
    };

    // Stopped before the staging file is filled, and before it is renamed.
    let store = new();
    let run = trapped(at_staging(&store.path, || stop()), || {
        store.install(InstalledEntry::new(store.entry(json!(2))))
    });
    assert!(run.is_none());
    created(&store);
    let store = new();
    let run = trapped(stop_at_rename(&store.path, false), || {
        store.install(InstalledEntry::new(store.entry(json!(2))))
    });
    assert!(run.is_none());
    created(&store);

    // A write that fails removes its staging file.
    let store = new();
    let folder = store.path.clone();
    let block = move |step: Step<'_>| {
        if matches!(step, Step::BeforeRename { to, .. } if to == folder) {
            fs::create_dir(&folder).unwrap();
        }
    };
    let run = trapped(block, || {
        store.install(InstalledEntry::new(store.entry(json!(2))))
    });
    assert!(run.unwrap().is_err());
    assert_eq!(store.names(), names(["record", "settings.json"]));
    fs::remove_dir(&store.path).unwrap();
    created(&store);
}

#[test]
fn a_plugin_file_with_a_malformed_entry_is_damaged() {
    for (case, malformed) in [
        (
            "a relative path",
            json!({"path": "settings.json", "pointer": ["hooks", "Stop"], "value": 1}),
        ),
        ("no pointer", json!({"path": "/settings.json", "value": 1})),
        (
            "an empty pointer",
            json!({"path": "/settings.json", "pointer": [], "value": 1}),
        ),
        (
            "a pointer that is not names",
            json!({"path": "/settings.json", "pointer": [1], "value": 1}),
        ),
        (
            "no value",
            json!({"path": "/settings.json", "pointer": ["hooks", "Stop"]}),
        ),
        (
            "a null value",
            json!({"path": "/settings.json", "pointer": ["hooks", "Stop"], "value": null}),
        ),
    ] {
        let store = Store::new("{}");
        store.write_owner("committed", &malformed);
        let path = store.record().path();
        assert_eq!(
            store.record().read().unwrap(),
            RecordedRead::Refused(Refusal {
                path,
                reason: RefusalReason::Damaged,
                file: None,
            }),
            "{case}"
        );
    }
    let store = Store::new("{}");
    store.write_owner(
        "pending",
        &json!({"path": "/settings.json", "pointer": ["hooks", "Stop"], "prior": 1}),
    );
    assert!(matches!(
        store.record().read().unwrap(),
        RecordedRead::Refused(_)
    ));
}

#[test]
fn a_pending_record_stays_pending_when_its_file_cannot_be_read() {
    let store = Store::new(r#"{"hooks":{"Stop":[2]}}"#);
    let (prior, intended) = (store.entry(json!(2)), store.entry(json!(3)));
    store.write_owner(
        "pending",
        &json!({"path": store.path, "pointer": ["hooks", "Stop"], "prior": 2, "intended": 3}),
    );
    // An editor saves broken JSON over the file a stopped run already changed.
    fs::write(&store.path, "{broken\n").unwrap();
    let listed = InstalledEntry::new(intended).recorded(Some(prior));
    let request = InstallRequest::new().entries([listed]);
    let error = store.record().install(&request, &Running).unwrap_err();
    assert!(
        error
            .to_string()
            .contains("because it changed while it was being read."),
        "{error}"
    );
    assert_eq!(store.owner()["state"], "pending");
    let error = store
        .record()
        .uninstall(&UninstallRequest::new(), &Running)
        .unwrap_err();
    assert!(
        error
            .to_string()
            .contains("because it changed while it was being read."),
        "{error}"
    );
    assert_eq!(store.owner()["state"], "pending");
    // The operator corrects the syntax, and the hook the stopped run wrote is still Loom's.
    fs::write(&store.path, r#"{"hooks":{"Stop":[3]}}"#).unwrap();
    assert_eq!(store.recorded(), [store.entry(json!(3))]);
    store.uninstall();
    assert_eq!(store.values(), json!([]));
}
