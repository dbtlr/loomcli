//! The lookup: the one file a run reads. `--config` names it, or else the variable does, or else
//! the first of the pattern's candidates found in the scopes the author chose: the project scope's
//! walk from the start directory, then the user scope's home directory and user folder. A file the
//! variable names or the lookup discovers that cannot be used warns and ends the lookup with no
//! configuration, and the named file fails the run.
//!
//! The lookup is synchronous: it reads the file system and returns the lines the run writes, in
//! order, so the caller writes them once whichever reader asked first.

use std::ffi::OsStr;
use std::io;
use std::path::{Component, Path, PathBuf};

use loomcli_core::{
    Host, InputError, InputProblem, Issue, LogFields, OptionGroupKind, Phrase, inputs::display_word,
};

use super::document::Value;
use super::messages;
use super::reading::{
    Clause, ConfigurationReader, ReaderFormat, Reading, choose_parser, has_reader, parse_text,
    split_extension,
};
use super::strict::{self, FileOptions, OwnName};

/// One line the lookup or the drop writes, by its level.
#[derive(Clone, Debug)]
pub(crate) enum Line {
    Warn(Phrase),
    Info(Phrase),
    Debug((Phrase, LogFields)),
    Trace((Phrase, LogFields)),
}

/// One file the lookup reads: where it is, in its native bytes, and the name its labels and messages
/// use.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ConfigFile {
    pub(crate) path: PathBuf,
    pub(crate) shown: String,
}

impl ConfigFile {
    fn new(path: PathBuf, shown: &str) -> Self {
        Self {
            path,
            shown: shown.to_owned(),
        }
    }
}

/// The file a run reads from, and the object its text holds.
#[derive(Clone, Debug)]
pub(crate) struct UsableFile {
    pub(crate) file: ConfigFile,
    pub(crate) object: Value,
}

/// The scopes the lookup reads and the markers that end its walk, judged once at the call.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Reach {
    pub(crate) project: bool,
    pub(crate) user: bool,
    pub(crate) markers: Vec<String>,
}

/// What decides the file one run reads.
pub(crate) struct Lookup<'a> {
    /// The pattern's candidates, relative paths in the order the lookup tries them.
    pub(crate) candidates: &'a [String],
    pub(crate) readers: &'a [ConfigurationReader],
    pub(crate) strict: bool,
    /// The directory option's value, which replaces `host.cwd` as the walk's start.
    pub(crate) directory: Option<&'a Path>,
    /// The exact value of the author-named variable, empty or unset when it names nothing.
    pub(crate) from_variable: Option<&'a OsStr>,
    pub(crate) host: &'a Host,
    /// The application's name, which the user folder and the notice use.
    pub(crate) app: &'a str,
    pub(crate) notice: bool,
    pub(crate) reach: &'a Reach,
    /// The file `--config` named.
    pub(crate) named: Option<&'a Path>,
    /// Whether `--no-config` asked the run to read no file.
    pub(crate) ignored: bool,
}

/// A path resolved against a base and normalized lexically, as `node:path` resolves one: `.`
/// segments dropped, `..` removing the segment before it, and no symbolic link followed.
pub(crate) fn resolve(base: &Path, path: &Path) -> PathBuf {
    let joined = base.join(path);
    let mut resolved = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                if resolved.parent().is_some() {
                    resolved.pop();
                }
            }
            other => resolved.push(other.as_os_str()),
        }
    }
    resolved
}

/// A path as a message shows it, each byte outside UTF-8 as `\xFF`, so names that differ only
/// in those bytes read apart. The message that repeats it escapes it for the text it enters.
fn shown(path: &Path) -> String {
    display_word(path.as_os_str())
}

/// Whether a failure means nothing is at the path, a missing directory or a file in its place
/// included.
fn is_absent(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
    )
}

/// Whether something is at a path, through a symbolic link. A failure other than absence counts as
/// present, so a read reports it.
fn is_present(path: &Path) -> bool {
    match std::fs::metadata(path) {
        Ok(_) => true,
        Err(error) => !is_absent(&error),
    }
}

/// Whether a directory holds an entry of a marker's name: a file, a directory, or any symbolic
/// link, a dangling one included.
fn holds_marker(directory: &Path, markers: &[String]) -> bool {
    markers.iter().any(
        |marker| match std::fs::symlink_metadata(directory.join(marker)) {
            Ok(_) => true,
            Err(error) => !is_absent(&error),
        },
    )
}

/// Whether a directory is the home directory or inside it, compared lexically.
fn is_inside(directory: &Path, home: &Path) -> bool {
    directory.starts_with(home)
}

/// The project directories, nearest first. Home belongs to the user scope even at the ceiling.
fn walk_directories(start: &Path, home: Option<&Path>, ceiling: Option<&Path>) -> Vec<PathBuf> {
    if let Some(ceiling) = ceiling.filter(|ceiling| !start.starts_with(ceiling)) {
        return if Some(start) == home || ceiling.starts_with(start) {
            Vec::new()
        } else {
            vec![start.to_path_buf()]
        };
    }
    let home = home.filter(|home| is_inside(start, home));
    let mut directories = Vec::new();
    for directory in start
        .ancestors()
        .take_while(|directory| Some(*directory) != home)
    {
        directories.push(directory.to_path_buf());
        if Some(directory) == ceiling {
            break;
        }
    }
    directories
}

/// The extensions the user file may carry.
const USER_EXTENSIONS: [&str; 5] = ["json", "jsonc", "toml", "yaml", "yml"];

/// The user file's candidates, `config.<ext>`: each of the pattern's candidates names one
/// extension, its own when the plugin reads it and `json` otherwise, and an extension named twice
/// counts once.
fn user_candidates(candidates: &[String]) -> Vec<String> {
    let mut extensions: Vec<&str> = Vec::new();
    for candidate in candidates {
        let extension = split_extension(candidate)
            .map(|(_, extension)| extension)
            .filter(|extension| USER_EXTENSIONS.contains(extension))
            .unwrap_or("json");
        if !extensions.contains(&extension) {
            extensions.push(extension);
        }
    }
    extensions
        .iter()
        .map(|extension| format!("config.{extension}"))
        .collect()
}

/// The home directory: `host.home` when it is an absolute path, normalized.
fn home_of(host: &Host) -> Option<PathBuf> {
    host.home
        .is_absolute()
        .then(|| resolve(Path::new("/"), &host.home))
}

/// The folder of the application's own files under the user's configuration folder:
/// `$XDG_CONFIG_HOME/<app>`, or `<home>/.config/<app>` when the variable is unset, empty, or
/// relative. None when there is neither.
fn user_folder(app: &str, host: &Host, home: Option<&Path>) -> Option<PathBuf> {
    match host.env_os("XDG_CONFIG_HOME") {
        Some(xdg) if Path::new(xdg).is_absolute() => {
            Some(resolve(Path::new("/"), Path::new(xdg)).join(app))
        }
        _ => home.map(|home| home.join(".config").join(app)),
    }
}

/// The file's text as UTF-8, or the clause that says why it could not be read.
fn read_text(path: &Path) -> Result<String, Clause> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(error) if is_absent(&error) => Err(Clause::DoesNotExist),
        Err(_) => Err(Clause::CouldNotBeRead),
    }
}

/// Reads one file once.
fn read(file: &ConfigFile, readers: &[ConfigurationReader]) -> Reading {
    let text = choose_parser(&shown(&file.path), readers)
        .and_then(|parser| read_text(&file.path).map(|text| parse_text(parser, &text)));
    match text {
        Ok(reading) => reading,
        Err(clause) => Reading::Unusable { clause, at: None },
    }
}

/// How a run that cannot use its configuration fails.
#[derive(Clone, Debug)]
pub(crate) enum LookupFault {
    /// The file `--config` named cannot be used: the message after `File "<path>" `.
    Named(Phrase),
    /// A discovered file cannot be used under strict configuration.
    Broken(Phrase),
    /// `--config` beside `--no-config`.
    Both,
}

impl LookupFault {
    /// The usage failure: on the plugin's `config` option itself, or the exclusive group's form for
    /// the two options together.
    pub(crate) fn error(&self, options: &FileOptions) -> InputError {
        let file = |message: &Phrase| {
            strict::failure(vec![message.clone()], Vec::new(), options.config.as_ref())
        };
        match self {
            LookupFault::Broken(message) => file(message),
            LookupFault::Named(message) => {
                // The option named the file, so it is there.
                let Some(OwnName { input, spelling }) = options.config.clone() else {
                    return file(message);
                };
                InputError::new(
                    messages::named_file_failure(&spelling, message),
                    vec![InputProblem::Invalid {
                        input,
                        spelling,
                        issues: vec![Issue::new(message.clone())],
                    }],
                )
            }
            LookupFault::Both => {
                // A run supplied both, so both are there.
                let supplied = [&options.config, &options.no_config];
                let (inputs, spellings): (Vec<_>, Vec<_>) = supplied
                    .into_iter()
                    .flatten()
                    .map(|option| (option.input.clone(), option.spelling.clone()))
                    .unzip();
                InputError::new(
                    messages::exclusive_file_options(&spellings),
                    vec![InputProblem::Group {
                        reason: OptionGroupKind::Exclusive,
                        inputs,
                        spellings: spellings.clone(),
                        supplied: spellings,
                    }],
                )
            }
        }
    }
}

/// A lookup step that settles the read with a file, no configuration, or a strict failure.
enum Outcome {
    Ended,
    File(UsableFile),
    Broken(Phrase),
}

/// One directory a discovered step looks in, with the candidates it tries there, in order.
struct Step {
    directory: PathBuf,
    candidates: Vec<String>,
    /// Whether the walk looks here, so a file in the working directory shows as its candidate.
    walked: bool,
}

impl Lookup<'_> {
    fn format_names(&self) -> Vec<&'static str> {
        std::iter::once("JSON")
            .chain(
                ReaderFormat::ORDER
                    .into_iter()
                    .filter(|format| has_reader(self.readers, *format))
                    .map(ReaderFormat::name),
            )
            .collect()
    }

    /// The working directory as the lookup compares it. A relative `host.cwd`, which only a handle
    /// the author builds gives (a mock, or a real handle with a `cwd` reader), resolves against
    /// the process's own working directory, as the reference's `path.resolve` does and as the
    /// file system reads a relative path, or against `/` when the process's own directory cannot
    /// be read.
    fn cwd(&self) -> PathBuf {
        if self.host.cwd.is_absolute() {
            return resolve(Path::new("/"), &self.host.cwd);
        }
        let base = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
        resolve(&base, &self.host.cwd)
    }

    /// The directory the walk starts in: the directory option's value, or else `host.cwd`.
    fn start(&self) -> PathBuf {
        resolve(&self.cwd(), self.directory.unwrap_or(Path::new(".")))
    }

    /// The candidates in one directory, in candidate order. A file the walk finds in the working
    /// directory shows as the candidate names it, and every other file as its full path.
    fn files_in(&self, step: &Step) -> Vec<ConfigFile> {
        let working = step.walked && step.directory == self.cwd();
        step.candidates
            .iter()
            .map(|candidate| {
                let path = resolve(&step.directory, Path::new(candidate));
                let label = if working {
                    candidate.clone()
                } else {
                    shown(&path)
                };
                ConfigFile::new(path, &label)
            })
            .collect()
    }

    /// The project scope's steps: the walk's directories, nearest first, ending after a directory
    /// that holds a root marker, which is checked once the directory has been looked in.
    fn project_steps(&self, home: Option<&Path>) -> impl Iterator<Item = Step> {
        let ceiling = self
            .host
            .ceiling
            .as_ref()
            .map(|path| resolve(&self.cwd(), path));
        walk_directories(&self.start(), home, ceiling.as_deref())
            .into_iter()
            .map(|directory| Step {
                directory,
                candidates: self.candidates.to_vec(),
                walked: true,
            })
    }

    /// The user scope's steps: the home directory, then the user folder. The home file shows as
    /// its candidate when it is in `host.cwd` and the start is inside home, as a walked file would.
    fn user_steps(&self, home: Option<&Path>) -> Vec<Step> {
        let mut steps = Vec::new();
        if let Some(home) = home {
            steps.push(Step {
                directory: home.to_path_buf(),
                candidates: self.candidates.to_vec(),
                walked: is_inside(&self.start(), home),
            });
        }
        if let Some(folder) = user_folder(self.app, self.host, home) {
            steps.push(Step {
                directory: folder,
                candidates: user_candidates(self.candidates),
                walked: false,
            });
        }
        steps
    }

    /// Read a discovered file once. An unusable file ends the lookup with a strict failure or,
    /// with strict off, one warning. A file that does not exist is silent and has no outcome.
    fn discovered(&self, file: ConfigFile, lines: &mut Vec<Line>) -> Option<Outcome> {
        match read(&file, self.readers) {
            Reading::Usable(object) => Some(Outcome::File(UsableFile { file, object })),
            Reading::Unusable { clause, at } => {
                if clause == Clause::DoesNotExist {
                    return None;
                }
                let formats = self.format_names();
                if self.strict {
                    return Some(Outcome::Broken(messages::strict_broken_file(
                        &file.shown,
                        clause,
                        at,
                        &formats,
                    )));
                }
                lines.push(Line::Warn(messages::skipped_unusable(
                    &file.shown,
                    clause,
                    at,
                    &formats,
                )));
                Some(Outcome::Ended)
            }
        }
    }

    /// The outcome one directory gives, or `None` when it holds nothing. The first present
    /// candidate is the file found there. Every later present one is skipped unread with one
    /// warning, ahead of any warning about the found file.
    fn directory_file(&self, step: &Step, lines: &mut Vec<Line>) -> Option<Outcome> {
        let mut present = self.files_in(step).into_iter();
        let found = present.find(|file| {
            let exists = is_present(&file.path);
            if !exists {
                lines.push(Line::Trace((
                    messages::LOOKED_FOR,
                    LogFields::new().field("file", &file.shown),
                )));
            }
            exists
        })?;
        let skipped: Vec<ConfigFile> = present.filter(|file| is_present(&file.path)).collect();
        if !skipped.is_empty() {
            let names: Vec<&str> = skipped.iter().map(|file| file.shown.as_str()).collect();
            lines.push(Line::Warn(messages::skipped_candidates(
                &names,
                &found.shown,
            )));
        }
        self.discovered(found, lines)
    }

    /// The outcome of the first discovered step that holds a file, the project scope's steps
    /// before the user scope's.
    fn searched(&self, lines: &mut Vec<Line>) -> Option<Outcome> {
        let home = home_of(self.host);
        if self.reach.project {
            for step in self.project_steps(home.as_deref()) {
                if let Some(outcome) = self.directory_file(&step, lines) {
                    return Some(outcome);
                }
                if holds_marker(&step.directory, &self.reach.markers) {
                    break;
                }
            }
        }
        if self.reach.user {
            for step in self.user_steps(home.as_deref()) {
                if let Some(outcome) = self.directory_file(&step, lines) {
                    return Some(outcome);
                }
            }
        }
        None
    }

    /// The line that says no file was found, naming the first candidate in the first directory the
    /// lookup looks in: the start directory, or, when the walk looks nowhere or the project scope
    /// is not read, the home directory, or else the user folder. None when it looks nowhere.
    fn notice_line(&self) -> Option<Line> {
        let home = home_of(self.host);
        let walked = if self.reach.project {
            self.project_steps(home.as_deref()).next()
        } else {
            None
        };
        let step = walked.or_else(|| {
            if self.reach.user {
                self.user_steps(home.as_deref()).into_iter().next()
            } else {
                None
            }
        })?;
        let first = self.files_in(&step).into_iter().next()?;
        Some(Line::Info(messages::no_file_notice(&first.shown, self.app)))
    }

    /// The one file a run reads, or `None` when it finds none it can use, with the lines the run
    /// writes. `--no-config` reads no file and writes no notice, and with `--config` beside it
    /// fails. The named file answers alone and fails the run when it cannot be used. Then the
    /// variable's file answers alone, and the walk, the home directory, and the user folder answer
    /// in that order. An unusable file in these steps ends the lookup with a strict failure or,
    /// with strict off, one warning.
    pub(crate) fn find(&self, lines: &mut Vec<Line>) -> Result<Option<UsableFile>, LookupFault> {
        if self.ignored {
            return match self.named {
                Some(_) => Err(LookupFault::Both),
                None => Ok(None),
            };
        }
        if let Some(named) = self.named {
            let file = ConfigFile::new(resolve(&self.cwd(), named), &shown(named));
            return match read(&file, self.readers) {
                Reading::Usable(object) => {
                    lines.push(Line::Debug((
                        messages::READ_FROM,
                        LogFields::new().field("file", &file.shown),
                    )));
                    Ok(Some(UsableFile { file, object }))
                }
                Reading::Unusable { clause, at } => Err(LookupFault::Named(
                    messages::named_file_issue(&file.shown, clause, at, &self.format_names()),
                )),
            };
        }
        let outcome = match self.from_variable.filter(|value| !value.is_empty()) {
            Some(value) => {
                let value = Path::new(value);
                let name = shown(value);
                let file = ConfigFile::new(resolve(&self.cwd(), value), &name);
                // The variable's file always ends the lookup, so only a search is noticed.
                let outcome = self.discovered(file, lines);
                if outcome.is_none() {
                    lines.push(Line::Trace((
                        messages::LOOKED_FOR,
                        LogFields::new().field("file", name),
                    )));
                }
                outcome
            }
            None => {
                let outcome = self.searched(lines);
                if outcome.is_none()
                    && self.notice
                    && let Some(notice) = self.notice_line()
                {
                    lines.push(notice);
                    return Ok(None);
                }
                outcome
            }
        };
        match outcome {
            Some(Outcome::File(usable)) => {
                lines.push(Line::Debug((
                    messages::READ_FROM,
                    LogFields::new().field("file", &usable.file.shown),
                )));
                Ok(Some(usable))
            }
            Some(Outcome::Broken(message)) => Err(LookupFault::Broken(message)),
            Some(Outcome::Ended) => Ok(None),
            None => {
                lines.push(Line::Debug((messages::NO_FILE_FOUND, LogFields::new())));
                Ok(None)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_resolves_lexically() {
        assert_eq!(
            resolve(Path::new("/a/b"), Path::new("../c/./d")),
            PathBuf::from("/a/c/d")
        );
        assert_eq!(
            resolve(Path::new("/a"), Path::new("/x/")),
            PathBuf::from("/x")
        );
        assert_eq!(
            resolve(Path::new("/"), Path::new("../..")),
            PathBuf::from("/")
        );
    }

    #[test]
    fn the_walk_ends_below_home_inside_home_and_at_the_root_outside_it() {
        let home = Path::new("/h");
        assert_eq!(
            walk_directories(Path::new("/h/w/d"), Some(home), None),
            [PathBuf::from("/h/w/d"), PathBuf::from("/h/w")]
        );
        assert!(walk_directories(home, Some(home), None).is_empty());
        assert_eq!(
            walk_directories(Path::new("/p/a"), Some(home), None),
            [
                PathBuf::from("/p/a"),
                PathBuf::from("/p"),
                PathBuf::from("/")
            ]
        );
    }

    #[test]
    fn each_candidate_names_one_user_file_extension() {
        let candidates: Vec<String> = [".a.toml", ".arc", ".a.conf", ".a.toml", ".a.yml"]
            .iter()
            .map(|candidate| (*candidate).to_owned())
            .collect();
        assert_eq!(
            user_candidates(&candidates),
            ["config.toml", "config.json", "config.yml"]
        );
    }
}
