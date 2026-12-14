//! The Rust authoring skill's Markdown files each compile as doctests, and none holds an unlabelled
//! code block, which rustdoc would compile as Rust, or one fenced `rs`, which it would skip.
#![allow(clippy::unwrap_used)]

use std::fs;
use std::path::{Path, PathBuf};

/// The skill folder, `rust/skills/loom-rust`.
fn skill_folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../skills/loom-rust")
}

/// Every Markdown file under `folder`, as a path relative to it with `/` separators, sorted.
fn markdown_files(folder: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut pending = vec![folder.to_path_buf()];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                pending.push(path);
            } else if path.extension().is_some_and(|extension| extension == "md") {
                let relative = path.strip_prefix(folder).unwrap();
                let parts: Vec<String> = relative
                    .components()
                    .map(|part| part.as_os_str().to_string_lossy().into_owned())
                    .collect();
                found.push(parts.join("/"));
            }
        }
    }
    found.sort();
    found
}

/// The language of each opening fence in `text`: the first word of its info string, empty when
/// the fence names none.
fn fence_languages(text: &str) -> Vec<String> {
    let mut languages = Vec::new();
    let mut open: Option<(char, usize)> = None;
    for line in text.lines() {
        let line = line.trim_start();
        let Some(marker) = line.chars().next().filter(|c| *c == '`' || *c == '~') else {
            continue;
        };
        let length = line.chars().take_while(|c| *c == marker).count();
        if length < 3 {
            continue;
        }
        let info = line[length..].trim();
        match open {
            Some((opened, opened_length)) => {
                if marker == opened && length >= opened_length && info.is_empty() {
                    open = None;
                }
            }
            None => {
                let language = info.split([',', ' ', '\t']).next().unwrap_or_default();
                languages.push(language.to_owned());
                open = Some((marker, length));
            }
        }
    }
    languages
}

#[test]
fn the_check_crate_includes_every_markdown_file_of_the_skill() {
    let library =
        fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/lib.rs")).unwrap();
    let files = markdown_files(&skill_folder());
    assert!(
        files.contains(&"SKILL.md".to_owned()),
        "The skill folder holds no SKILL.md."
    );
    let missing: Vec<&String> = files
        .iter()
        .filter(|file| {
            let include = format!("include_str!(\"../../../skills/loom-rust/{file}\")");
            !library.contains(&include)
        })
        .collect();
    assert!(
        missing.is_empty(),
        "docs/check/src/lib.rs does not include these skill files, so their examples never compile: {missing:?}. Add a #[cfg(doctest)] item with #[doc = include_str!(...)] for each."
    );
}

#[test]
fn every_code_block_of_the_skill_names_a_language_other_than_rs() {
    let folder = skill_folder();
    let mut faults = Vec::new();
    for file in markdown_files(&folder) {
        let text = fs::read_to_string(folder.join(&file)).unwrap();
        for language in fence_languages(&text) {
            if language.is_empty() {
                faults.push(format!("{file}: a code block names no language"));
            } else if language == "rs" {
                faults.push(format!("{file}: a code block is fenced rs"));
            }
        }
    }
    assert!(
        faults.is_empty(),
        "Rustdoc compiles an unlabelled block as Rust and skips one fenced rs. Fence Rust as rust or rust,no_run, and name the language of every other block: {faults:?}"
    );
}

#[test]
fn a_fence_reads_its_language_and_skips_its_closing_line() {
    let text = "```rust,no_run\nfn main() {}\n```\n\n```\nplain\n```\n\n````rs\n```\n````\n";
    assert_eq!(fence_languages(text), ["rust", "", "rs"]);
}
