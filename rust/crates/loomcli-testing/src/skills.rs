//! The assertion for a committed copy of an application's skills.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use loomcli_core::{Application, FailureFacts, State};
use loomcli_plugins::skills::{SkillFile, SkillFolder, skill_folders};

use crate::{assembly_report, messages};

/// Regenerates the application's declared skills and checks a committed copy. It compares file
/// bytes and executable bits, and reports missing files, extra files, and links within each
/// checked skill. It ignores sibling folders and dot entries the skill does not supply.
/// Pass `None` to check every declared skill or `Some(&[])` to check no skill folders.
///
/// # Panics
///
/// Panics on the first difference, in install order and then in sorted path order. Panics when
/// the application has no skills plugin, declares no skills, fails to assemble or load its skills,
/// or when a requested name is undeclared or the committed copy cannot be read.
pub async fn assert_skills_match<I, R, S: State>(
    application: &Application<I, R, S>,
    directory: impl AsRef<Path>,
    skills: Option<&[&str]>,
) {
    let graph = application.inspect().unwrap_or_else(|fault| {
        let faults = application.check();
        let faults = if faults.is_empty() {
            vec![fault]
        } else {
            faults
        };
        panic!("{}", assembly_report(&faults));
    });
    let folders = skill_folders(&graph)
        .await
        .unwrap_or_else(|error| {
            if let Some(fault) = error.downcast_failure::<loomcli_core::DeclarationError>() {
                panic!("{}", fault.message());
            }
            panic!("{error:?}");
        })
        .unwrap_or_else(|| panic!("{}", messages::NO_PLUGIN));
    assert!(!folders.is_empty(), "{}", messages::NO_SKILLS);
    for name in skills.into_iter().flatten() {
        assert!(
            folders.iter().any(|folder| folder.name == *name),
            "{}",
            messages::unknown_skill(name)
        );
    }
    for folder in folders
        .iter()
        .filter(|folder| skills.is_none_or(|names| names.contains(&folder.name.as_str())))
    {
        let difference =
            first_difference(directory.as_ref(), folder).unwrap_or_else(|error| panic!("{error}"));
        if let Some(path) = difference {
            panic!("{}", messages::skill_diff(&path.to_string_lossy()));
        }
    }
}

fn optional<T>(result: io::Result<T>) -> io::Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

fn first_difference(directory: &Path, folder: &SkillFolder) -> io::Result<Option<PathBuf>> {
    let root = directory.join(&folder.name);
    if optional(fs::symlink_metadata(&root))?.is_some_and(|stats| !stats.is_dir()) {
        return Ok(Some(PathBuf::from(&folder.name)));
    }
    let mut files: BTreeMap<PathBuf, Option<&SkillFile>> = folder
        .files
        .iter()
        .map(|file| (PathBuf::from(file.path()), Some(file)))
        .collect();
    list_files(&root, Path::new(""), &mut files)?;
    let mut sorted: Vec<_> = files.into_iter().collect();
    // Sort the whole portable filename, as the reference does. Path's Ord compares components.
    sorted.sort_by_cached_key(|(path, _)| {
        path.components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
            .encode_utf16()
            .collect::<Vec<_>>()
    });
    for (path, expected) in sorted {
        if let Some(file) = expected
            && file_matches(&root.join(&path), file)?
        {
            continue;
        }
        return Ok(Some(Path::new(&folder.name).join(path)));
    }
    Ok(None)
}

/// Includes links as files to compare, without traversing them. A dot file explicitly supplied
/// by the skill is already in the expected file set.
fn list_files(
    root: &Path,
    path: &Path,
    files: &mut BTreeMap<PathBuf, Option<&SkillFile>>,
) -> io::Result<()> {
    let Some(entries) = optional(fs::read_dir(root.join(path)))? else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if name.as_encoded_bytes().starts_with(b".") {
            continue;
        }
        let child = path.join(name);
        if entry.file_type()?.is_dir() {
            list_files(root, &child, files)?;
        } else {
            files.entry(child).or_insert(None);
        }
    }
    Ok(())
}

fn file_matches(target: &Path, file: &SkillFile) -> io::Result<bool> {
    let Some(stats) = optional(fs::symlink_metadata(target))? else {
        return Ok(false);
    };
    Ok(stats.is_file()
        && mode_matches(&stats, file)
        && optional(fs::read(target))?.is_some_and(|bytes| bytes == file.content()))
}

#[cfg(unix)]
fn mode_matches(stats: &fs::Metadata, file: &SkillFile) -> bool {
    use std::os::unix::fs::PermissionsExt;

    (stats.permissions().mode() & 0o111 != 0) == file.is_executable()
}

#[cfg(not(unix))]
fn mode_matches(_stats: &fs::Metadata, _file: &SkillFile) -> bool {
    true
}
