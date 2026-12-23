//! Finding a crate's newest version in the crates.io index, a file per crate with one JSON object
//! per published version. Cargo's registry index reference states the format.

use serde_json::Value;

use super::request::{Client, NOT_FOUND, Stop};
use super::resolve::parsed;
use super::version::{Version, compare_versions, follows, parse_version};

/// The origin of crates.io's sparse index.
const INDEX: &str = "https://index.crates.io";

/// The path of a crate's file: its lowercase name, under directories its first characters name.
/// The name is a crate name, so every character of it is one byte.
fn index_path(name: &str) -> String {
    let name = name.to_ascii_lowercase();
    match name.len() {
        1 | 2 => format!("{}/{name}", name.len()),
        3 => format!("3/{}/{name}", &name[..1]),
        _ => format!("{}/{}/{name}", &name[..2], &name[2..4]),
    }
}

/// The version one line of the file publishes, or `None` for a yanked one or a line that names no
/// version.
fn published(line: &str) -> Option<Version> {
    let entry: Value = serde_json::from_str(line).ok()?;
    if entry.get("yanked").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    parse_version(entry.get("vers")?.as_str()?)
}

/// The highest version of the crate `name` on `channel` or `stable` that is not yanked, or `None`
/// when the index holds no such version or no such crate.
pub(crate) async fn latest_version(
    client: &Client,
    name: &str,
    channel: &str,
) -> Result<Option<Version>, Stop> {
    let url = parsed(&format!("{INDEX}/{}", index_path(name)))?;
    let file = match client.fetch_text(&url).await {
        Ok((file, _)) => file,
        Err(Stop::Request(error)) if error.status() == Some(NOT_FOUND) => return Ok(None),
        Err(other) => return Err(other),
    };
    Ok(file
        .lines()
        .filter_map(published)
        .filter(|version| follows(version, channel))
        .max_by(compare_versions))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_crate_file_lies_under_directories_its_lowercase_name_gives() {
        for (name, path) in [
            ("a", "1/a"),
            ("Ab", "2/ab"),
            ("abc", "3/a/abc"),
            ("cargo", "ca/rg/cargo"),
            ("Notes_cli", "no/te/notes_cli"),
        ] {
            assert_eq!(index_path(name), path);
        }
    }

    #[test]
    fn a_line_publishes_its_version_unless_it_is_yanked_or_names_none() {
        let version = |line: &str| published(line).map(|version| version.text);
        assert_eq!(
            version(r#"{"vers":"1.0.0","yanked":false}"#).as_deref(),
            Some("1.0.0")
        );
        for line in [
            r#"{"vers":"1.0.0","yanked":true}"#,
            r#"{"vers":"one"}"#,
            "{}",
            "<html>",
            "",
        ] {
            assert_eq!(version(line), None, "{line}");
        }
    }
}
