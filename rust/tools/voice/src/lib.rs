//! The source reader shared by Loom's voice tests.
#![forbid(unsafe_code)]

mod format;
mod gather;
mod names;
mod reader;
mod registry;

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::path::Path;

pub use gather::{Plain, VoiceSinks};

const VOICE_PAGE: &str = include_str!("../../../../docs/core/failures.md");

/// One rule the reader checks.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Check {
    /// A word the voice page bars.
    BannedWords,
    /// A repeated value without the escape its text needs: control characters alone in plain text,
    /// and style delimiters as well in marked text.
    Escaping,
    /// A read of a member that can carry an error's text or cause.
    OutsideText,
    /// Text passed to an operator-facing route outside a message module.
    Gathering,
    /// The registry and the layout of its message files.
    Registry,
}

impl fmt::Display for Check {
    fn fmt(&self, output: &mut fmt::Formatter<'_>) -> fmt::Result {
        output.write_str(match self {
            Self::BannedWords => "banned-words",
            Self::Escaping => "escaping",
            Self::OutsideText => "outside-text",
            Self::Gathering => "gathering",
            Self::Registry => "registry",
        })
    }
}

/// A check's finding, with its path relative to the crate's `src`.
#[derive(Debug, Eq, PartialEq)]
pub struct Site {
    /// The rule that reported the site.
    pub check: Check,
    /// The path relative to `src`, with forward slashes.
    pub file: String,
    /// The source text or registry entry that identifies the site.
    pub text: String,
    /// The line where the site starts, numbered from one.
    pub line: usize,
}

/// An exception with an exact count of occurrences of its source text in one file.
#[derive(Clone, Copy)]
pub struct Pin<'a> {
    check: Check,
    file: &'a str,
    text: &'a str,
    count: usize,
    reason: &'a str,
}

impl<'a> Pin<'a> {
    /// Names a site relative to `src`, how many times it occurs, and why it is right as written.
    #[must_use]
    pub const fn new(
        check: Check,
        file: &'a str,
        text: &'a str,
        count: usize,
        reason: &'a str,
    ) -> Self {
        Self {
            check,
            file,
            text,
            count,
            reason,
        }
    }
}

/// Reads the first column of the table under the voice page's Banned words heading.
///
/// # Errors
///
/// The heading and the two expected table columns must be present.
pub fn banned_words(page: &str) -> Result<Vec<String>, String> {
    let mut section = page.lines().skip_while(|line| *line != "### Banned words");
    if section.next().is_none() {
        return Err("The voice page has no Banned words section.".into());
    }
    let mut table = section
        .take_while(|line| !line.starts_with('#'))
        .skip_while(|line| !line.starts_with('|'))
        .take_while(|line| line.starts_with('|'));
    let header: Vec<_> = table
        .next()
        .unwrap_or_default()
        .split('|')
        .map(str::trim)
        .collect();
    if header != ["", "Do not write", "Write", ""] {
        return Err("The Banned words table has no \"Do not write\" and \"Write\" columns.".into());
    }
    Ok(table
        .skip(1)
        .filter_map(|row| row.split('|').nth(1))
        .map(|word| word.trim().trim_matches('`').to_owned())
        .collect())
}

/// Reads the repository's voice page, the source of the banned words.
///
/// # Errors
///
/// The heading and the two expected table columns must be present.
pub fn documented_banned_words() -> Result<Vec<String>, String> {
    banned_words(VOICE_PAGE)
}

/// Reads Rust source files. Paths use forward slashes and are relative to the crate's `src`.
///
/// # Errors
///
/// Returns the path and error if Rust source or a voice-relevant macro cannot be parsed.
pub fn sites(
    files: &[(&str, &str)],
    banned: &[&str],
    sinks: &VoiceSinks<'_>,
) -> Result<Vec<Site>, String> {
    let files = files
        .iter()
        .map(|&(path, source)| reader::Source::parse(path, source))
        .collect::<Result<Vec<_>, _>>()?;
    let mut sites = registry::find(&files)?;
    reader::find(&files, banned, sinks, &mut sites);
    Ok(sites)
}

/// Reports unpinned sites and pins whose expected counts changed, including unused pins.
#[must_use]
pub fn unpinned(sites: &[Site], pins: &[Pin<'_>]) -> Vec<String> {
    let mut counts = BTreeMap::new();
    let mut faults = Vec::new();
    for site in sites {
        let label = (site.check, site.file.as_str(), site.text.as_str());
        if site.check == Check::OutsideText && site.file.rsplit('/').next() == Some("messages.rs") {
            faults.push(format!(
                "{} {}:{}: {} reads outside text in a message module.",
                site.check, site.file, site.line, site.text
            ));
            continue;
        }
        let (count, _) = counts.entry(label).or_insert((0, site.line));
        *count += 1;
    }
    for pin in pins {
        let label = format!("{} {}: {}", pin.check, pin.file, pin.text);
        let (count, _) = counts
            .remove(&(pin.check, pin.file, pin.text))
            .unwrap_or_default();
        if pin.count == 0 || pin.reason.trim().is_empty() {
            faults.push(format!(
                "{label}: a pin needs a positive count and a reason."
            ));
        } else if count != pin.count {
            faults.push(format!(
                "{label} has {count} sites and its pin names {}.",
                pin.count
            ));
        }
    }
    faults.extend(
        counts
            .into_iter()
            .map(|((check, file, text), (count, line))| {
                format!("{check} {file}:{line}: {text} has {count} site(s) and no pin.")
            }),
    );
    faults
}

fn read_sources(root: &Path, dir: &Path, into: &mut Vec<(String, String)>) -> std::io::Result<()> {
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        if item.file_type()?.is_dir() {
            read_sources(root, &path, into)?;
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            let name = path
                .strip_prefix(root)
                .map_err(std::io::Error::other)?
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            into.push((name, fs::read_to_string(path)?));
        }
    }
    Ok(())
}

/// Reads and checks a library crate from its Cargo manifest directory.
///
/// # Panics
///
/// Panics with the path if reading fails, or lists the unpinned sites and stale pins.
pub fn assert_crate(manifest_dir: &str, sinks: &VoiceSinks<'_>, pins: &[Pin<'_>]) {
    let dir = Path::new(manifest_dir).join("src");
    let mut sources = Vec::new();
    if let Err(error) = read_sources(&dir, &dir, &mut sources) {
        panic!("Cannot read {}: {error}", dir.display());
    }
    sources.sort_unstable_by(|left, right| left.0.cmp(&right.0));
    let files: Vec<_> = sources
        .iter()
        .map(|(file, source)| (file.as_str(), source.as_str()))
        .collect();
    let banned = documented_banned_words().unwrap_or_else(|error| panic!("{error}"));
    let banned: Vec<_> = banned.iter().map(String::as_str).collect();
    let sites = sites(&files, &banned, sinks).unwrap_or_else(|error| panic!("{error}"));
    let faults = unpinned(&sites, pins);
    assert!(faults.is_empty(), "{}", faults.join("\n"));
}
