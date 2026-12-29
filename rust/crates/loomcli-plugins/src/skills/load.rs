//! Loading the skills a Command installs: the folder's skills first, in name order, then the listed
//! skills, each judged before anything is written.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use loomcli_core::{Build, CommandGraph, Error, LogFields, ReleaseFacts};

use super::choice::Choice;
use super::folder::{FolderSkill, Missing, check_folder_skills, folder_fault, read_skills_folder};
use super::global::ChildRun;
use super::judge::judged;
use super::selection::{REFERENCES, owns_reference};
use super::{Declared, Skill, SkillFile, SkillFolder};
use super::{graphs, messages, references};
use crate::PACKAGE_NAME;
use crate::installation::FolderFile;

/// A skill whose files the plugin read or a loader answered and the plugin judged, ready to write.
pub(super) struct LoadedSkill {
    pub(super) name: String,
    /// The files with the mode each is written with, whatever the umask.
    pub(super) files: Vec<FolderFile>,
}

/// The mode of an executable file.
const EXECUTABLE_MODE: u32 = 0o755;

/// The mode of any other file.
const PLAIN_MODE: u32 = 0o644;

/// The files of a judged result with the mode each is written with.
fn with_modes(files: Vec<SkillFile>) -> Vec<FolderFile> {
    files
        .into_iter()
        .map(|file| {
            let mode = if file.is_executable() {
                EXECUTABLE_MODE
            } else {
                PLAIN_MODE
            };
            FolderFile::new(file.path, file.content.into_owned()).mode(mode)
        })
        .collect()
}

/// A path normalized by its words alone, as Node's `path.resolve` does: a `.` part goes, a `..`
/// part removes the part before it, and a trailing separator goes.
pub(super) fn normalized(path: &Path) -> PathBuf {
    let mut resolved = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                resolved.pop();
            }
            Component::CurDir => {}
            other => resolved.push(other.as_os_str()),
        }
    }
    resolved
}

/// The folder a setting names, normalized: an absolute path, else the fault of a relative one.
fn folder_path(setting: &Path) -> Result<PathBuf, Error> {
    if setting.is_absolute() {
        return Ok(normalized(setting));
    }
    let shown = loomcli_core::escape_control_characters(&setting.to_string_lossy());
    Err(folder_fault(
        format!(
            "Plugin \"{PACKAGE_NAME}/skills\" setting \"folder\" is the relative path {shown}, which no run resolves."
        ),
        "Name the folder with an absolute path, such as Path::new(env!(\"CARGO_MANIFEST_DIR\")).join(\"skills\").",
    )
    .into())
}

/// Whether a path holds a segment that starts with `.`, which the folder read skips.
fn has_dot_segment(path: &str) -> bool {
    path.split('/').any(|part| part.starts_with('.'))
}

/// The embedded copy of the folder: each skill's files answered, the dot entries dropped as the
/// folder read skips them, and judged, in name order. The copy is judged as the folder is: it holds
/// a skill unless a skill is listed, and holds no listed skill's name.
async fn embedded_skills(
    folder: &Path,
    embedded: &[Skill],
    listed: &[&str],
    selecting: &[&str],
) -> Result<Vec<FolderSkill>, Error> {
    let mut sorted: Vec<&Skill> = embedded.iter().collect();
    sorted.sort_by(|a, b| a.name().cmp(b.name()));
    let mut skills = Vec::new();
    for skill in sorted {
        let mut files = skill.files().await?;
        files.retain(|file| !has_dot_segment(file.path()));
        skills.push(FolderSkill {
            name: skill.name().to_owned(),
            files: judged(skill.name(), files)?,
        });
    }
    check_folder_skills(folder, &skills, listed, selecting)?;
    Ok(skills)
}

/// The folder skills a run installs, in name order. A setting that names no folder reads none. A
/// distributed run with an embedded copy reads the copy; any other run reads the folder from disk,
/// and a folder that is missing in a distributed run says the build carried none.
async fn folder_skills(declared: &Declared, build: Build) -> Result<Vec<FolderSkill>, Error> {
    let Some(setting) = &declared.folder else {
        return Ok(Vec::new());
    };
    let listed: Vec<&str> = declared.listed.iter().map(Skill::name).collect();
    let selecting = declared
        .set
        .iter()
        .map(String::as_str)
        .filter(|name| !listed.contains(name))
        .collect::<Vec<_>>();
    let folder = folder_path(setting)?;
    if let (Build::Distributed, Some(embedded)) = (build, &declared.embedded) {
        return embedded_skills(&folder, embedded, &listed, &selecting).await;
    }
    let missing = if build == Build::Distributed {
        Missing::Built
    } else {
        Missing::Setting
    };
    read_skills_folder(&folder, &listed, &selecting, missing)
}

/// The skills a load answers and the name of every declared skill, both in install order.
struct Loaded {
    skills: Vec<LoadedSkill>,
    declared: Vec<String>,
}

/// Reads the folder's skills in name order, judges the names the operator gave, then calls the
/// listed loaders the choice takes in declaration order. Each result is judged before the next call and before anything is written. Invalid files
/// return a `DeclarationError`, and a loader's own error passes through unchanged.
async fn load_skills(
    declared: &Declared,
    build: Build,
    application: &str,
    choice: &Choice,
) -> Result<Loaded, Error> {
    let from_folder = folder_skills(declared, build).await?;
    let names: Vec<String> = from_folder
        .iter()
        .map(|skill| skill.name.as_str())
        .chain(declared.listed.iter().map(Skill::name))
        .map(str::to_owned)
        .collect();
    choice.judge(application, &names)?;
    let mut skills: Vec<LoadedSkill> = from_folder
        .into_iter()
        .filter(|skill| choice.acts(&skill.name))
        .map(|skill| LoadedSkill {
            name: skill.name,
            files: with_modes(skill.files),
        })
        .collect();
    for skill in declared
        .listed
        .iter()
        .filter(|skill| choice.acts(skill.name()))
    {
        let name = skill.name();
        let files = judged(name, skill.files().await?)?;
        skills.push(LoadedSkill {
            name: name.to_owned(),
            files: with_modes(files),
        });
    }
    Ok(Loaded {
        skills,
        declared: names,
    })
}

struct LoadedSkills {
    skills: Vec<LoadedSkill>,
    declared: Vec<String>,
    left_out: Vec<(String, String)>,
}

/// Loads the complete file sets shared by installs, status, and a read outside a run.
async fn load_with_references(
    declared: &Declared,
    build: Build,
    graph: &CommandGraph,
    choice: &Choice,
) -> Result<LoadedSkills, Error> {
    let Loaded {
        mut skills,
        declared: names,
    } = load_skills(declared, build, &graph.name, choice).await?;
    let mut left_out = Vec::new();
    for skill in &mut skills {
        let Some(selection) = declared
            .selections
            .iter()
            .find(|selection| selection.skill == skill.name)
        else {
            continue;
        };
        if selection.paths.is_empty() {
            continue;
        }
        skill.files.retain(|file| {
            let owned = owns_reference(&file.path, &graph.name);
            if owned {
                left_out.push((file.path.clone(), skill.name.clone()));
            }
            !owned
        });
        for reference in references::render(graph, &selection.paths, true, Some(&skill.name))? {
            let mut file =
                FolderFile::new(format!("{REFERENCES}{}", reference.name), reference.content)
                    .mode(PLAIN_MODE);
            file.generated = true;
            skill.files.push(file);
        }
    }
    Ok(LoadedSkills {
        skills,
        declared: names,
        left_out,
    })
}

/// The skills a child acts on, with their files, and the name of every declared skill, both in
/// install order.
pub(super) struct RunSkills {
    pub(super) skills: Vec<LoadedSkill>,
    pub(super) declared: Vec<String>,
}

/// Reports omitted files on a run and returns the file sets with installation metadata.
pub(super) async fn load_for_run<R>(
    run: &ChildRun<'_, R>,
    declared: &Declared,
    choice: &Choice,
) -> Result<RunSkills, Error> {
    let build = run.host.release.build;
    let loaded = load_with_references(declared, build, run.graph, choice).await?;
    for (path, skill) in loaded.left_out {
        run.log.trace(
            messages::SKILL_FILE_LEFT_OUT,
            LogFields::new().field("path", &path).field("skill", &skill),
        );
    }
    Ok(RunSkills {
        skills: loaded.skills,
        declared: loaded.declared,
    })
}

/// The source skills folder that [`Skills::folder`](super::Skills::folder) names for the
/// application that built `graph`, normalized, so a tool that writes skill folders, such as
/// `loom skills export`, can refuse to write into it. It is the folder the setting names whatever
/// the build, even when a distributed build installs an embedded copy. An unregistered or copied
/// graph, a skills plugin with no folder, and a relative folder, which [`skill_folders`] reports
/// as a fault, give `None`.
#[must_use]
pub fn source_folder(graph: &Arc<CommandGraph>) -> Option<PathBuf> {
    let declared = graphs::declaration(graph)?;
    let setting = declared.folder.as_deref()?;
    setting.is_absolute().then(|| normalized(setting))
}

/// Reads every declared skill in install order from the application that built `graph`.
/// Each folder includes its generated command references and the executable bits an install uses.
/// This reads the source folder or the embedded copy for this build and calls each loader without
/// writing a file or reading an installation record. An unregistered or copied graph gives `None`.
///
/// # Errors
///
/// Returns a loader's error or the same declaration fault an install reports for invalid files.
pub async fn skill_folders(graph: &Arc<CommandGraph>) -> Result<Option<Vec<SkillFolder>>, Error> {
    let Some(declared) = graphs::declaration(graph) else {
        return Ok(None);
    };
    let build = ReleaseFacts::baked().build;
    let loaded = load_with_references(&declared, build, graph, &Choice::of(&[])).await?;
    let folders = loaded
        .skills
        .into_iter()
        .map(|skill| SkillFolder {
            name: skill.name,
            files: skill
                .files
                .into_iter()
                .map(|file| SkillFile {
                    executable: file.mode == Some(EXECUTABLE_MODE),
                    path: file.path,
                    content: file.content.into(),
                })
                .collect(),
        })
        .collect();
    Ok(Some(folders))
}
