//! The project install: an unrecorded copy of each skill's folder at the repository root, replaced
//! whole every time. Nothing is recorded, so a project folder has no update, uninstall, or takeover
//! check.

use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use loomcli_core::{
    Error, FatalError, InputError, InputIdentity, InputKind, InputProblem, Issue,
    ValidationContext, Validator,
};

use super::Declared;
use super::choice::Choice;
use super::global::{ChildRun, report_no_default};
use super::load::{LoadedSkill, RunSkills, load_for_run};
use super::messages;
use super::targets::{SkillTarget, real_folder, selected_targets, skills_directory};
use crate::installation::{InstallationError, exists, prepare_unrecorded_folders, write_folder};
use crate::own_spelling::OwnSpelling;

/// An input problem on the directory option, which exits 2.
fn directory_problem(
    directory: &OwnSpelling,
    message: loomcli_core::Phrase,
    issue: loomcli_core::Phrase,
) -> InputError {
    InputError::new(
        message,
        vec![InputProblem::Invalid {
            input: InputIdentity::new(false, InputKind::Option, directory.name.clone()),
            spelling: directory.spelling.clone(),
            issues: vec![Issue::new(issue)],
        }],
    )
}

/// The refusal of the directory option without the project option, which the action returns before
/// anything else.
pub(super) fn directory_needs_project<R>(run: &ChildRun<'_, R>) -> InputError {
    let (directory, project) = (&run.options.directory, &run.options.project);
    if !project.cli {
        return directory_problem(
            directory,
            messages::directory_needs_project_install(&directory.spelling),
            messages::leave_out_directory(&directory.spelling),
        );
    }
    directory_problem(
        directory,
        messages::directory_without_project(&directory.spelling, &project.spelling),
        messages::directory_without_project_issue(&directory.spelling, &project.spelling),
    )
}

/// Like the reference's directory walk, an empty spelling starts at the working
/// directory. The path validator resolves every other word without decoding it.
pub(super) struct ProjectDirectory;

impl Validator for ProjectDirectory {
    type Output = PathBuf;

    fn validate(&self, input: &str, context: &ValidationContext) -> Result<PathBuf, Vec<Issue>> {
        self.validate_os(input.as_ref(), context)
    }

    fn validate_os(
        &self,
        input: &OsStr,
        context: &ValidationContext,
    ) -> Result<PathBuf, Vec<Issue>> {
        let directory = if input.is_empty() {
            OsStr::new(".")
        } else {
            input
        };
        loomcli_validators::path().validate_os(directory, context)
    }
}

/// The working directory or the resolved directory the operator named.
fn start_of<R>(run: &ChildRun<'_, R>, directory: Option<&Path>) -> Result<PathBuf, Error> {
    let start = directory.unwrap_or(&run.host.cwd).to_path_buf();
    if fs::metadata(&start).is_ok_and(|metadata| metadata.is_dir()) {
        return Ok(start);
    }
    Err(directory_problem(
        &run.options.directory,
        messages::directory_missing(
            loomcli_core::inputs::display_word(start.as_os_str()),
            &run.options.directory.spelling,
        ),
        messages::DIRECTORY_MISSING_ISSUE,
    )
    .into())
}

/// Whether an entry named `.git` of any kind is directly inside `directory`.
fn holds_git(directory: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(directory.join(".git")) {
        Ok(_) => Ok(true),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(false)
        }
        Err(error) => Err(error),
    }
}

/// The nearest directory from `start` up that holds an entry named `.git` of any kind, a directory
/// in a clone and a file in a worktree or a submodule; the start itself when none does.
fn repository_root(start: &Path) -> io::Result<PathBuf> {
    for directory in start.ancestors() {
        if holds_git(directory)? {
            return Ok(directory.to_path_buf());
        }
    }
    Ok(start.to_path_buf())
}

/// The folder of a skill under a root, for a target.
pub(super) fn project_folder(root: &Path, target: SkillTarget, name: &str) -> PathBuf {
    root.join(format!(".{}", target.as_str()))
        .join("skills")
        .join(name)
}

/// The global folder a skill's project folder is, compared by real paths, or none.
fn clash_of<R>(
    run: &ChildRun<'_, R>,
    root: &Path,
    target: SkillTarget,
    names: &[&str],
) -> Result<Option<PathBuf>, Error> {
    let Some(global) = skills_directory(target, run.host) else {
        return Ok(None);
    };
    for name in names {
        let folder = global.join(name);
        if real_folder(&project_folder(root, target, name))? == real_folder(&folder)? {
            return Ok(Some(folder));
        }
    }
    Ok(None)
}

/// Refuses a project folder that is the target's global folder, compared by real paths so a linked
/// root, a linked `.claude` or `.agents`, or a linked home is seen.
fn guard_global<R>(
    run: &ChildRun<'_, R>,
    root: &Path,
    agent: Option<SkillTarget>,
    names: &[&str],
    status: bool,
) -> Result<(), Error> {
    for target in selected_targets(agent) {
        if let Some(clash) = clash_of(run, root, target, names)? {
            let project = &run.options.project.spelling;
            let directory = &run.options.directory.spelling;
            let line = if !run.options.directory.cli || !run.options.project.cli {
                messages::global_folder(run.name, &clash)
            } else if status {
                messages::status_project_global(run.name, &clash, project, directory)
            } else {
                messages::never_global(run.name, &clash, project, directory)
            };
            return Err(FatalError::new(line).into());
        }
    }
    Ok(())
}

/// What `install --project` reads from the command line.
pub(super) struct ProjectRequest<'a> {
    pub(super) choice: Choice,
    pub(super) agent: Option<SkillTarget>,
    pub(super) directory: Option<&'a Path>,
}

/// Replaces one skill's folder under the root whole and states it.
async fn replace_folder(
    run: &ChildRun<'_>,
    folder: &Path,
    loaded: &LoadedSkill,
    target: SkillTarget,
) -> Result<(), Error> {
    let replacing = exists(folder).map_err(InstallationError::from)?;
    write_folder(folder, &loaded.files, Some(run.log))?;
    let line = if replacing {
        messages::installed_over(&loaded.name, target.as_str(), folder)
    } else {
        messages::installed(&loaded.name, target.as_str(), folder)
    };
    run.out.success(&line).await
}

/// Checks every skill folder of every selected target before replacing any project copy.
pub(super) async fn install_project(
    run: &ChildRun<'_>,
    declared: &Declared,
    request: &ProjectRequest<'_>,
) -> Result<(), Error> {
    let (root, loaded) = project_skills(run, declared, request, false).await?;
    run.signal.throw_if_cancelled()?;
    let mut writes = Vec::new();
    for target in selected_targets(request.agent) {
        for skill in &loaded.skills {
            let folder = project_folder(&root, target, &skill.name);
            writes.push((folder, skill, target));
        }
    }
    prepare_unrecorded_folders(writes.iter().map(|(folder, _, _)| folder.as_path()))?;
    for (folder, skill, target) in writes {
        replace_folder(run, &folder, skill, target).await?;
    }
    report_no_default(run, &request.choice, &loaded).await
}

/// Resolves the project and loads the skills for both install and status.
pub(super) async fn project_skills<R>(
    run: &ChildRun<'_, R>,
    declared: &Declared,
    request: &ProjectRequest<'_>,
    status: bool,
) -> Result<(PathBuf, RunSkills), Error> {
    let root = repository_root(&start_of(run, request.directory)?)?;
    let listed: Vec<&str> = declared
        .listed
        .iter()
        .map(super::Skill::name)
        .filter(|name| request.choice.acts(name))
        .collect();
    guard_global(run, &root, request.agent, &listed, status)?;
    let loaded = load_for_run(run, declared, &request.choice).await?;
    // Only the folder knows its skills' names, so its skills meet the guard once they are read.
    let names: Vec<&str> = loaded
        .skills
        .iter()
        .map(|skill| skill.name.as_str())
        .collect();
    guard_global(run, &root, request.agent, &names, status)?;
    Ok((root, loaded))
}
