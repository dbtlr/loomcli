//! The read-only report of what is installed and what this version would write.

use std::path::{Path, PathBuf};

use loomcli_core::{
    Error, FatalError, Phrase, PhrasedData, TextPhrases, ViewContext, localized_text,
};
use serde::Serialize;

use super::Declared;
use super::global::{ChildRun, acting_places, prepare, record_name};
use super::load::{LoadedSkill, load_for_run};
use super::messages;
use super::project::{ProjectRequest, directory_needs_project, project_folder, project_skills};
use super::targets::{SkillTarget, selected_targets};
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
    /// Not there.
    Missing,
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

fn row_for(
    name: &str,
    skill: &LoadedSkill,
    target: SkillTarget,
    folder: PathBuf,
    scope: Scope<'_>,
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
    let (state, files) = if kind == Observed::Absent {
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
    let agent = target.as_str();
    let (scope, note) = match scope {
        Scope::Global(_) => (SkillScope::Global, global_status_note(name, agent, state)),
        Scope::Project(root) => (
            SkillScope::Project,
            project_status_note(name, agent, root, state),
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
) -> Result<Report, Error> {
    let (places, record) = prepare(run, agent)?;
    let places = acting_places(run, places, true).await?;
    let loaded = load_for_run(run, declared).await?;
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
            let folder = place.directory.join(&skill.name);
            let held = folders.iter().find(|held| held.path == folder);
            report.rows.push(row_for(
                run.name,
                skill,
                place.target,
                folder,
                Scope::Global(held),
            )?);
        }
        for folder in &folders {
            let declared = loaded
                .iter()
                .any(|skill| place.directory.join(&skill.name) == folder.path);
            if !declared && exists(&folder.path).map_err(InstallationError::from)? {
                let modified = !changed_references(folder)
                    .map_err(InstallationError::from)?
                    .is_empty();
                report
                    .notices
                    .push(messages::obsolete_skill(run.name, &folder.path, modified));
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
        for skill in &loaded {
            let folder = project_folder(&root, target, &skill.name);
            rows.push(row_for(run.name, skill, target, folder, scope)?);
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
            return Err(directory_needs_project().into());
        }
        global_report(run, declared, request.agent).await?
    };
    run.signal.throw_if_cancelled()?;
    Ok(report)
}

fn global_status_note(name: &str, target: &str, state: SkillState) -> Option<Phrase> {
    let install = format!("{name} skills install --agent {target}");
    Some(match state {
        SkillState::Missing => messages::global_skill_missing(install),
        SkillState::Unmanaged => messages::global_skill_unmanaged(install),
        SkillState::Modified => messages::global_skill_modified(name, install),
        SkillState::Stale => messages::global_skill_outdated(name),
        SkillState::Current => return None,
    })
}

fn project_status_note(
    name: &str,
    target: &str,
    root: Option<&Path>,
    state: SkillState,
) -> Option<Phrase> {
    let mut install = format!("{name} skills install --project --agent {target}");
    if let Some(root) = root {
        install.push_str(" --directory ");
        install.push_str(&super::wording::directory_word(root));
    }
    Some(match state {
        SkillState::Missing => messages::project_skill_missing(install),
        SkillState::Unmanaged => messages::project_skill_unmanaged(name, install),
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
