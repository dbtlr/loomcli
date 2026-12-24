//! The committed-skill assertion through an application and the skills plugin.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use loomcli_core::{Application, Context, Done, Error, NoInputs, NoResult};
use loomcli_plugins::skills::{Skill, SkillFile, skill_folders, skills};
use loomcli_testing::assert_skills_match;

type App = Application<NoInputs, NoResult, Done>;

/// Two skills installed in an order their names do not sort in. In `zeta`, `commands-old.md`
/// sorts before `commands/index.md` as a whole path and after it by path component.
fn application() -> App {
    let zeta = Skill::new(
        "zeta",
        [
            SkillFile::new("SKILL.md", "# Zeta\n"),
            SkillFile::new("commands/index.md", "Commands.\n"),
            SkillFile::new("commands-old.md", "Old commands.\n"),
        ],
    );
    let alpha = Skill::new("alpha", [SkillFile::new("SKILL.md", "# Alpha\n")]);
    Application::new("notes")
        .plugins((skills(vec![zeta, alpha]),))
        .action(|_: Context| async { Ok::<_, Error>(()) })
}

/// Writes the files the application generates.
async fn export(application: &App, directory: &Path) {
    let graph = application.inspect().unwrap();
    for folder in skill_folders(&graph).await.unwrap().unwrap() {
        for file in folder.files {
            let path = directory.join(&folder.name).join(file.path());
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, file.content()).unwrap();
        }
    }
}

/// The panic of the assertion over `directory`, if it panics.
async fn difference(application: &Arc<App>, directory: &Path) -> Option<String> {
    let (application, directory) = (Arc::clone(application), directory.to_owned());
    let outcome =
        tokio::spawn(async move { assert_skills_match(&*application, directory, None).await })
            .await;
    outcome
        .err()
        .map(|error| *error.into_panic().downcast::<String>().unwrap())
}

#[tokio::test]
async fn matching_skills_pass_and_the_first_difference_is_in_install_then_path_order() {
    let directory = PathBuf::from(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("assert-skills-match-{}", std::process::id()));
    let application = Arc::new(application());
    export(&application, &directory).await;
    assert_eq!(difference(&application, &directory).await, None);

    for path in [
        "alpha/SKILL.md",
        "zeta/commands/index.md",
        "zeta/commands-old.md",
    ] {
        fs::write(directory.join(path), "Changed.\n").unwrap();
    }
    assert_eq!(
        difference(&application, &directory).await.as_deref(),
        Some(
            "Committed skill differs at \"zeta/commands-old.md\". Run loom skills export for this \
             directory and commit the updated copy."
        )
    );
    fs::remove_dir_all(directory).unwrap();
}
