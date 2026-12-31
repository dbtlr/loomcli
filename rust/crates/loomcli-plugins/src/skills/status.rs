//! The read-only report of what is installed and what this version would write.

use std::path::{Path, PathBuf};

use loomcli_core::{
    Error, FatalError, Phrase, PhrasedData, TextPhrases, ViewContext, localized_text,
};
use serde::Serialize;

use super::Declared;
use super::choice::{Choice, skill_of};
use super::global::{ChildRun, acting_places, prepare, record_name};
use super::load::{LoadedSkill, RunSkills, load_for_run};
use super::messages;
use super::project::{ProjectRequest, directory_needs_project, project_folder, project_skills};
use super::target_plan::folder_path;
use super::targets::{SkillTarget, selected_targets};
use super::wording::{install_step, uninstall_step};
use crate::aligned_rows::aligned_rows;
use crate::installation::{
    InstallationError, Observed, PluginRecord, RecordedFolder, RecordedRead, changed_references,
    exists, observe, stale_files,
};
use crate::wording::shown;

/// What `skills status` found of a skill at one target.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum SkillState {
    /// Not there: a default skill, or one the installation record lists.
    Missing,
    /// Not there: an optional skill nobody installed.
    Available,
    /// There, and not one an install of this application wrote.
    Unmanaged,
    /// Changed by the operator since an install wrote it.
    Modified,
    /// As an earlier version wrote it, and this version writes it otherwise.
    Stale,
    /// As this version writes it.
    Current,
}

impl SkillState {
    /// The state as a row spells it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::Available => "available",
            Self::Unmanaged => "unmanaged",
            Self::Modified => "modified",
            Self::Stale => "stale",
            Self::Current => "current",
        }
    }
}

/// Where an install writes a skill.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
#[non_exhaustive]
pub enum SkillScope {
    /// The operator's home folder.
    Global,
    /// One repository.
    Project,
}

impl SkillScope {
    /// The scope as a row spells it.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Global => "global",
            Self::Project => "project",
        }
    }
}

/// One row of `skills status`: one declared skill at one agent target.
// The fields are in the JSON member order.
#[derive(Clone, Debug, Serialize)]
#[non_exhaustive]
pub struct SkillStatus {
    /// The declared skill's name.
    pub skill: String,
    /// The agent target.
    pub target: SkillTarget,
    /// Where the skill is installed.
    pub scope: SkillScope,
    /// What status found.
    pub state: SkillState,
    /// The skill's folder, as configured.
    pub folder: String,
    /// The relative paths that differ, sorted; empty unless the state is `modified` or `stale`.
    pub files: Vec<String>,
    /// The steps for this state, in English and empty when it is `current`. A view prints each
    /// through [`localized_text`].
    pub notes: Vec<String>,
    #[serde(skip)]
    phrases: TextPhrases,
}

impl PhrasedData for SkillStatus {
    fn text_phrases(&self) -> &TextPhrases {
        &self.phrases
    }
}

pub(super) struct Report {
    pub(super) rows: Vec<SkillStatus>,
    pub(super) notices: Vec<Phrase>,
}

#[derive(Clone, Copy)]
enum Scope<'a> {
    Global(Option<&'a RecordedFolder>),
    Project(Option<&'a Path>),
}

impl Scope<'_> {
    fn unmanaged(self, observed: &Observed) -> bool {
        match self {
            Self::Global(held) => held.is_none(),
            Self::Project(_) => *observed != Observed::Directory,
        }
    }
}

/// Where one skill's row looks: its target and folder, the scope, and whether nobody asked for the
/// skill, an optional one the target does not record.
struct Subject<'a> {
    target: SkillTarget,
    folder: PathBuf,
    scope: Scope<'a>,
    unasked: bool,
}

fn row_for<R>(
    run: &ChildRun<'_, R>,
    skill: &LoadedSkill,
    Subject {
        target,
        folder,
        scope,
        unasked,
    }: Subject<'_>,
) -> Result<SkillStatus, InstallationError> {
    let held = match scope {
        Scope::Global(held) => held,
        Scope::Project(_) => None,
    };
    let mut modified = held
        .map(changed_references)
        .transpose()?
        .unwrap_or_default();
    modified.sort();
    let stale = stale_files(
        &folder,
        &skill.files,
        held.and_then(|record| record.files.as_deref())
            .unwrap_or_default(),
    )?;
    let kind = observe(&folder)?;
    let (state, files) = if kind == Observed::Absent && unasked {
        (SkillState::Available, Vec::new())
    } else if kind == Observed::Absent {
        (SkillState::Missing, Vec::new())
    } else if scope.unmanaged(&kind) {
        (SkillState::Unmanaged, Vec::new())
    } else if !modified.is_empty() {
        (SkillState::Modified, modified)
    } else if !stale.is_empty() {
        (SkillState::Stale, stale)
    } else {
        (SkillState::Current, Vec::new())
    };
    let (scope, note) = match scope {
        Scope::Global(_) => (
            SkillScope::Global,
            global_status_note(run, &skill.name, target, state),
        ),
        Scope::Project(root) => (
            SkillScope::Project,
            project_status_note(run, &skill.name, (target, root), state),
        ),
    };
    Ok(SkillStatus {
        skill: skill.name.clone(),
        target,
        scope,
        state,
        folder: loomcli_core::inputs::display_word(folder.as_os_str()),
        files,
        notes: note.iter().map(|note| note.text().to_owned()).collect(),
        phrases: note.into_iter().collect(),
    })
}

async fn global_report<R>(
    run: &ChildRun<'_, R>,
    declared: &Declared,
    agent: Option<SkillTarget>,
    choice: &Choice,
) -> Result<Report, Error> {
    let (places, record) = prepare(run, agent)?;
    let places = acting_places(run, places, true).await?;
    let RunSkills {
        skills: loaded,
        declared: names,
    } = load_for_run(run, declared, choice).await?;
    let mut report = Report {
        rows: Vec::new(),
        notices: Vec::new(),
    };
    for place in places {
        let file = PluginRecord::new(&record, record_name(place.target));
        let folders = match file.read()? {
            RecordedRead::Read { folders, .. } => folders,
            RecordedRead::Refused(refused) => {
                return Err(
                    FatalError::new(messages::status_record(run.name, &refused.path)).into(),
                );
            }
        };
        for skill in &loaded {
            let folder = folder_path(&place.directory, &skill.name, &folders)?;
            let held = folders.iter().find(|held| held.path == folder);
            let recorded = folders
                .iter()
                .any(|entry| skill_of(&entry.path) == skill.name);
            let subject = Subject {
                target: place.target,
                scope: Scope::Global(held),
                unasked: declared.optional.contains(&skill.name) && !recorded,
                folder,
            };
            report.rows.push(row_for(run, skill, subject)?);
        }
        for folder in folders.iter().filter(|_| choice.is_plain()) {
            let name = skill_of(&folder.path);
            if !names.contains(&name) && exists(&folder.path).map_err(InstallationError::from)? {
                let modified = !changed_references(folder)
                    .map_err(InstallationError::from)?
                    .is_empty();
                let step =
                    uninstall_step(run.name, &name, place.target, &run.options.uninstall_agent);
                report.notices.push(if modified || step.is_some() {
                    messages::obsolete_skill(
                        run.name,
                        &folder.path,
                        modified,
                        step.unwrap_or_default(),
                    )
                } else {
                    messages::obsolete_skill_without_agent(run.name, &folder.path)
                });
            }
        }
    }
    Ok(report)
}

async fn project_report<R>(
    run: &ChildRun<'_, R>,
    declared: &Declared,
    request: &ProjectRequest<'_>,
) -> Result<Report, Error> {
    let (root, loaded) = project_skills(run, declared, request, true).await?;
    let mut rows = Vec::new();
    let scope = Scope::Project(request.directory.map(|_| root.as_path()));
    for target in selected_targets(request.agent) {
        for skill in &loaded.skills {
            let subject = Subject {
                target,
                folder: project_folder(&root, target, &skill.name),
                scope,
                unasked: declared.optional.contains(&skill.name),
            };
            rows.push(row_for(run, skill, subject)?);
        }
    }
    Ok(Report {
        rows,
        notices: Vec::new(),
    })
}

pub(super) async fn report<R>(
    run: &ChildRun<'_, R>,
    declared: &Declared,
    project: bool,
    request: &ProjectRequest<'_>,
) -> Result<Report, Error> {
    let report = if project {
        project_report(run, declared, request).await?
    } else {
        if request.directory.is_some() {
            return Err(directory_needs_project(run).into());
        }
        global_report(run, declared, request.agent, &request.choice).await?
    };
    run.signal.throw_if_cancelled()?;
    Ok(report)
}

fn global_status_note<R>(
    run: &ChildRun<'_, R>,
    skill: &str,
    target: SkillTarget,
    state: SkillState,
) -> Option<Phrase> {
    let name = run.name;
    if state == SkillState::Stale {
        return Some(messages::global_skill_outdated(name, skill));
    }
    let force = &run.options.install.force;
    if !force.cli && matches!(state, SkillState::Modified | SkillState::Unmanaged) {
        return None;
    }
    let install = install_step(name, skill, Some(target), &run.options.install)?;
    Some(match state {
        SkillState::Missing => messages::global_skill_missing(install),
        SkillState::Available => messages::skill_available(install),
        SkillState::Unmanaged => messages::global_skill_unmanaged(install, &force.spelling),
        SkillState::Modified => messages::global_skill_modified(name, install, &force.spelling),
        SkillState::Current | SkillState::Stale => return None,
    })
}

fn project_status_note<R>(
    run: &ChildRun<'_, R>,
    skill: &str,
    (target, root): (SkillTarget, Option<&Path>),
    state: SkillState,
) -> Option<Phrase> {
    let name = run.name;
    let options = &run.options.install;
    if !options.project.cli || !options.agent.cli || (root.is_some() && !options.directory.cli) {
        return None;
    }
    let project = &options.project.spelling;
    let mut install = format!(
        "{name} skills install {skill} {project} {} {}",
        options.agent.spelling,
        target.as_str()
    );
    if let Some(root) = root {
        install.push(' ');
        install.push_str(&options.directory.spelling);
        install.push(' ');
        install.push_str(&super::wording::directory_word(root));
    }
    Some(match state {
        SkillState::Missing => messages::project_skill_missing(install),
        SkillState::Available => messages::skill_available(install),
        SkillState::Unmanaged => messages::project_skill_unmanaged(name, install, project),
        SkillState::Modified | SkillState::Stale => messages::project_skill_outdated(install),
        SkillState::Current => return None,
    })
}

pub(super) fn text(row: &SkillStatus, index: usize, context: &ViewContext) -> String {
    let mut rows = vec![(
        context.localize(&messages::FOLDER_LABEL),
        shown(&row.folder),
    )];
    if row.state == SkillState::Modified {
        let label = context.localize(&messages::CHANGED_LABEL);
        rows.extend(row.files.iter().map(|file| (label.clone(), shown(file))));
    }
    rows.extend(row.notes.iter().map(|note| {
        (
            context.localize(&messages::NOTE_LABEL),
            shown(&localized_text(row, note, context)),
        )
    }));
    format!(
        "{}{} for {}: {}\n{}",
        if index == 0 { "" } else { "\n" },
        shown(&row.skill),
        row.target.as_str(),
        row.state.as_str(),
        aligned_rows(&rows),
    )
}
