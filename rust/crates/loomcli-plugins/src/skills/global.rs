//! The global children: `install`, `update`, and `uninstall` act on the skill folders under the
//! operator's home, which the installation record lists as installed folders, one plugin's file for
//! each target.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use loomcli_core::{CommandGraph, Error, FatalError, Host, Log, NoResult, Out, RunSignal};

use super::Declared;
use super::choice::Choice;
use super::load::{LoadedSkill, RunSkills, load_for_run};
use super::removals::{check_removal, remove_folders, state_released};
use super::shared_folders::{Shared, share_plans};
use super::target_plan::{NamedFolder, Recorded, Wanted, folder_path};
use super::targets::{Place, SkillTarget, global_places, selected_targets};
use super::wording::{InstallSpellings, RefusedSkills, force_steps, install_step};
use super::{WritingVerb, messages};
use crate::installation::{
    InstallOutcome, InstallRequest, InstallationError, Installed, InstalledFolder, PluginRecord,
    RecordedRead, Refusal, RefusalReason, Turn, changed_references, real_path, record_directory,
    take_turn,
};
use crate::own_spelling::OwnSpelling;

/// What a child reads from its action: the application, the run, and the lanes it writes.
pub(super) struct ChildRun<'a, R = NoResult> {
    pub(super) name: &'a str,
    pub(super) graph: &'a CommandGraph,
    pub(super) log: &'a Log,
    pub(super) host: &'a Host,
    pub(super) signal: &'a RunSignal,
    pub(super) out: &'a Out<R>,
    pub(super) options: Options,
}

/// How the sentences and suggested commands of a run name the plugin's options.
pub(super) struct Options {
    /// `install`'s, which every suggested install names.
    pub(super) install: InstallSpellings,
    pub(super) uninstall_agent: OwnSpelling,
    /// The routed Command's own `--directory`.
    pub(super) directory: OwnSpelling,
    /// The routed Command's own `--project`.
    pub(super) project: OwnSpelling,
}

/// The plugin's file in the installation record for a target, `skills.<target>`.
pub(super) fn record_name(target: SkillTarget) -> String {
    format!("skills.{}", target.as_str())
}

/// A run's turn at both targets' plugin's files, until it drops.
async fn turn(run: &ChildRun<'_>, record: &Path) -> Result<Turn, Error> {
    take_turn(run.host, run.signal, run.out, record, "skills").await
}

/// The folders of the loaded skills at a target, each at its path there.
fn folders_at<'a>(
    Recorded { place, folders, .. }: &Recorded,
    loaded: impl Iterator<Item = &'a LoadedSkill>,
) -> Result<Vec<NamedFolder>, Error> {
    loaded
        .map(|skill| {
            let path = folder_path(&place.directory, &skill.name, folders)?;
            Ok(NamedFolder {
                name: skill.name.clone(),
                folder: InstalledFolder::new(path, skill.files.clone()),
            })
        })
        .collect()
}

/// The record's directory and the places of the selected targets, which every global child
/// resolves before it loads or reads anything: the selected targets' directories first, then the
/// record's directory.
pub(super) fn prepare<R>(
    run: &ChildRun<'_, R>,
    agent: Option<SkillTarget>,
) -> Result<(Vec<Place>, PathBuf), Error> {
    let places = global_places(run.name, run.host, &selected_targets(agent))?;
    let record = record_directory(run.name, run.host)?;
    Ok((places, record))
}

/// The places a child acts on: both, or the first alone when a link makes the two skills
/// directories one folder, which it states.
pub(super) async fn acting_places<R>(
    run: &ChildRun<'_, R>,
    places: Vec<Place>,
    status: bool,
) -> Result<Vec<Place>, Error> {
    let [first, second] = places.as_slice() else {
        return Ok(places);
    };
    if real_path(&first.directory).map_err(InstallationError::from)?
        != real_path(&second.directory).map_err(InstallationError::from)?
    {
        return Ok(places);
    }
    let line = if status {
        messages::status_same_folder(run.name, &second.directory, &first.directory)
    } else {
        messages::same_folder(run.name, &second.directory, &first.directory)
    };
    run.out.info(&line).await?;
    Ok(places.into_iter().take(1).collect())
}

/// The folders each place's plugin's file lists, or the refusal of a file that cannot be read.
fn recorded_by(
    run: &ChildRun<'_>,
    record: &Path,
    places: Vec<Place>,
    verb: &str,
) -> Result<Vec<Recorded>, Error> {
    places
        .into_iter()
        .map(|place| {
            let file = PluginRecord::new(record, record_name(place.target));
            match file.read()? {
                RecordedRead::Refused(refused) => {
                    Err(FatalError::new(messages::record(run.name, &refused.path, verb)).into())
                }
                RecordedRead::Read { folders, .. } => Ok(Recorded {
                    folders,
                    pending: file.has_pending()?,
                    named: file.pending_folders()?,
                    place,
                }),
            }
        })
        .collect()
}

/// The refusal an install returns, as the failure the child reports.
fn failure_of(run: &ChildRun<'_>, verb: WritingVerb, entry: &Wanted, refused: &[Refusal]) -> Error {
    if let Some(first) = refused.first()
        && matches!(
            first.reason,
            RefusalReason::Damaged | RefusalReason::UnknownFormat
        )
    {
        return FatalError::new(messages::record(run.name, &first.path, "install")).into();
    }
    in_the_way(run, verb, &[entry.refused_skills(refused)])
}

/// The failure of skill folders in the way, with the steps that force past them.
fn in_the_way(run: &ChildRun<'_>, verb: WritingVerb, refused: &[RefusedSkills]) -> Error {
    let steps = force_steps(run.name, refused, &run.options.install);
    FatalError::new(messages::in_the_way(run.name, verb.word(), &steps)).into()
}

/// What `install` and `update` read from the command line.
pub(super) struct InstallRequestFacts {
    pub(super) choice: Choice,
    pub(super) verb: WritingVerb,
    pub(super) agent: Option<SkillTarget>,
    pub(super) force: bool,
}

/// States the folders the install replaced, wrote, and removed.
async fn report_install(
    run: &ChildRun<'_>,
    verb: WritingVerb,
    entry: &Wanted,
    done: &Installed,
    modified: &HashSet<&Path>,
) -> Result<(), Error> {
    for folder in done.replaced.iter().flatten() {
        let line = if modified.contains(folder.as_path()) {
            messages::replaced_modified(run.name, folder)
        } else {
            messages::replaced(run.name, folder)
        };
        run.out.info(&line).await?;
    }
    for named in &entry.wanted {
        let target = entry.recorded.place.target.as_str();
        let line = match verb {
            WritingVerb::Update => messages::updated(&named.name, target, &named.folder.path),
            WritingVerb::Install => messages::installed(&named.name, target, &named.folder.path),
        };
        run.out.success(&line).await?;
    }
    let shown = |folder: &PathBuf| {
        let removing = entry
            .removing
            .iter()
            .find(|held| held.folder.path == *folder);
        removing.map_or_else(|| folder.clone(), |held| held.shown().to_path_buf())
    };
    for folder in &done.kept {
        run.out
            .warn(&messages::modified_kept(run.name, &shown(folder)))
            .await?;
    }
    for folder in &done.removed {
        run.out.info(&messages::removed(&shown(folder))).await?;
    }
    state_released(run, entry).await
}

/// What the module's install of one target is asked to write, which its check reads too.
fn install_request_of(facts: &InstallRequestFacts, entry: &Wanted) -> InstallRequest {
    InstallRequest::new()
        .folders(entry.wanted.iter().map(|named| named.folder.clone()))
        .remove(entry.removed_paths())
        .release_folders(entry.released_paths())
        .force(facts.force)
}

/// The module's reads and checks of every target an install writes, before it writes any, so a
/// target it cannot reach or write fails the run with no target changed.
fn check_targets<'a>(
    record: &Path,
    facts: &InstallRequestFacts,
    chosen: impl Iterator<Item = &'a Wanted>,
) -> Result<(), Error> {
    for entry in chosen {
        if entry.is_unchanged()? {
            continue;
        }
        if entry.only_removes() {
            check_removal(record, entry)?;
        } else {
            PluginRecord::new(record, record_name(entry.recorded.place.target))
                .check_install(&install_request_of(facts, entry))?;
        }
    }
    Ok(())
}

/// Brings one target to its plan, or states that its skills are unchanged.
async fn write_target(
    run: &ChildRun<'_>,
    record: &Path,
    facts: &InstallRequestFacts,
    entry: &Wanted,
) -> Result<(), Error> {
    if entry.is_unchanged()? {
        for named in &entry.wanted {
            run.out
                .info(&messages::unchanged(&named.folder.path))
                .await?;
        }
        return Ok(());
    }
    if entry.only_removes() {
        return remove_folders(run, record, entry).await;
    }
    let mut modified = HashSet::new();
    for folder in entry.recorded.folders.iter().filter(|held| {
        let wanted = &mut entry.wanted.iter();
        wanted.any(|named| named.folder.path == held.path)
    }) {
        if !changed_references(folder)
            .map_err(InstallationError::from)?
            .is_empty()
        {
            modified.insert(folder.path.as_path());
        }
    }
    let request = install_request_of(facts, entry);
    let file =
        PluginRecord::new(record, record_name(entry.recorded.place.target)).with_log(run.log);
    match file.install(&request, run.signal)? {
        InstallOutcome::Refused(refused) => Err(failure_of(run, facts.verb, entry, &refused)),
        InstallOutcome::Installed(done) => {
            report_install(run, facts.verb, entry, &done, &modified).await
        }
    }
}

/// What an install or update does: the targets it acts on, and what it loaded for them.
struct Chosen {
    shared: Shared,
    loaded: RunSkills,
}

/// What an install or update knows before it reads the record.
struct Ready {
    acting: Vec<Place>,
    /// Whether both targets reach one skills directory, so the child acts there once.
    acts_once: bool,
    loaded: RunSkills,
}

/// The targets an install or update acts on, each with what it does there: after the checks, the
/// loaders, and the record. `update` keeps the targets that record a skill it acts on, and writes no
/// other skill there. A child that names no skill removes the skills no longer declared.
fn chosen_targets(
    run: &ChildRun<'_>,
    record: &Path,
    facts: &InstallRequestFacts,
    Ready {
        acting,
        acts_once,
        loaded,
    }: Ready,
) -> Result<Chosen, Error> {
    let updating = facts.verb == WritingVerb::Update;
    let removes = |name: &str| {
        loaded.skills.iter().any(|skill| skill.name == name)
            || (facts.choice.is_plain() && !loaded.declared.iter().any(|known| known == name))
    };
    let targets = recorded_by(run, record, acting, "install")?
        .into_iter()
        .map(|recorded| {
            let skills = loaded
                .skills
                .iter()
                .filter(|skill| !updating || recorded.records(&skill.name));
            let wanted = folders_at(&recorded, skills)?;
            Wanted::new(recorded, wanted, removes)
        })
        .collect::<Result<_, Error>>()?;
    let mut shared = share_plans(run, record, targets, acts_once)?;
    if updating {
        shared.targets.retain(|entry| !entry.is_idle());
    }
    Ok(Chosen { shared, loaded })
}

/// Refuses, before any write, every folder something else holds, stating each one.
async fn refuse_unrecorded(
    run: &ChildRun<'_>,
    facts: &InstallRequestFacts,
    chosen: &[Wanted],
) -> Result<(), Error> {
    if facts.force {
        return Ok(());
    }
    let mut refused = Vec::new();
    for entry in chosen {
        let refusals = entry.refusals()?;
        for refusal in &refusals {
            let warning = match &refusal.file {
                Some(file) => messages::reference_changed(run.name, &refusal.path.join(file)),
                None => messages::not_installed(run.name, &refusal.path),
            };
            run.out.warn(&warning).await?;
        }
        if !refusals.is_empty() {
            refused.push(entry.refused_skills(&refusals));
        }
    }
    if refused.is_empty() {
        Ok(())
    } else {
        Err(in_the_way(run, facts.verb, &refused))
    }
}

/// States that an install wrote nothing because every declared skill waits to be named.
pub(super) async fn report_no_default(
    run: &ChildRun<'_>,
    choice: &Choice,
    loaded: &RunSkills,
) -> Result<(), Error> {
    if !choice.is_plain() || loaded.declared.is_empty() || !loaded.skills.is_empty() {
        return Ok(());
    }
    let line = messages::every_skill_optional(run.name, &loaded.declared);
    run.out.info(&line).await
}

/// The lines an update ends with: each named skill no target records, or, when none was named, each
/// default skill none of the targets it acted on records.
async fn report_not_installed(
    run: &ChildRun<'_>,
    declared: &Declared,
    choice: &Choice,
    Chosen {
        shared: Shared { targets, .. },
        loaded,
    }: &Chosen,
) -> Result<(), Error> {
    let target = match targets.as_slice() {
        [only] => Some(only.recorded.place.target),
        _ => None,
    };
    for LoadedSkill { name, .. } in &loaded.skills {
        if targets.iter().any(|entry| entry.recorded.records(name)) {
            continue;
        }
        if !choice.is_plain() {
            run.out
                .success(&messages::skill_not_updated(run.name, name))
                .await?;
        } else if !declared.optional.contains(name) {
            let note = match install_step(run.name, name, target, &run.options.install) {
                Some(step) => messages::skill_also_available(run.name, name, step),
                None => messages::skill_not_installed(run.name, name),
            };
            run.out.info(&note).await?;
        }
    }
    Ok(())
}

/// `install` and `update` at global scope: the checks, the loaders, the record, and every refusal
/// before any write, and the module's reads and checks of every target it writes, before any
/// write, then each target written or stated unchanged. `update` acts only on the skills each
/// target records.
pub(super) async fn install_global(
    run: &ChildRun<'_>,
    declared: &Declared,
    facts: &InstallRequestFacts,
) -> Result<(), Error> {
    let (places, record) = prepare(run, facts.agent)?;
    let selected = places.len();
    let acting = acting_places(run, places, false).await?;
    let ready = Ready {
        acts_once: acting.len() < selected,
        acting,
        loaded: load_for_run(run, declared, &facts.choice).await?,
    };
    // The loaders are the author's, so their time keeps no other command waiting.
    let _turn = turn(run, &record).await?;
    let chosen = chosen_targets(run, &record, facts, ready)?;
    let Shared {
        targets, beside, ..
    } = &chosen.shared;
    if targets.is_empty() && facts.choice.is_plain() {
        return run.out.success(&messages::none_to_update(run.name)).await;
    }
    refuse_unrecorded(run, facts, targets).await?;
    check_targets(&record, facts, targets.iter().chain(beside))?;
    chosen.shared.check_again(&record)?;
    chosen.shared.record_again(run, &record)?;
    for entry in targets.iter().chain(beside) {
        write_target(run, &record, facts, entry).await?;
    }
    match facts.verb {
        WritingVerb::Install => report_no_default(run, &facts.choice, &chosen.loaded).await,
        WritingVerb::Update => report_not_installed(run, declared, &facts.choice, &chosen).await,
    }
}

/// `uninstall`: the module reads and checks every target first, so a folder one target cannot
/// give up fails the run with nothing removed, then removes the recorded folders the child acts on
/// at each target, and the child states each, and each named skill no target records.
pub(super) async fn uninstall_global(
    run: &ChildRun<'_>,
    choice: &Choice,
    agent: Option<SkillTarget>,
) -> Result<(), Error> {
    let (places, record) = prepare(run, agent)?;
    // The line of one folder for both is stated, and both records are read and acted on.
    let both = places.clone();
    acting_places(run, places, false).await?;
    let _turn = turn(run, &record).await?;
    let planned = recorded_by(run, &record, both, "uninstall")?
        .into_iter()
        .map(|recorded| Wanted::new(recorded, Vec::new(), |name| choice.acts(name)))
        .collect::<Result<Vec<_>, Error>>()?;
    let mut shared = share_plans(run, &record, planned, false)?;
    shared.targets.retain(|entry| !entry.is_idle());
    let recording = &shared.targets;
    if recording.is_empty() && choice.is_plain() {
        let line = messages::none_to_remove(run.name, agent.map(SkillTarget::as_str));
        return run.out.success(&line).await;
    }
    for entry in recording {
        check_removal(&record, entry)?;
    }
    shared.check_again(&record)?;
    shared.record_again(run, &record)?;
    for entry in recording {
        remove_folders(run, &record, entry).await?;
    }
    for name in &choice.named {
        if !recording.iter().any(|entry| entry.recorded.records(name)) {
            run.out
                .success(&messages::skill_not_removed(
                    run.name,
                    name,
                    agent.map(SkillTarget::as_str),
                ))
                .await?;
        }
    }
    Ok(())
}
