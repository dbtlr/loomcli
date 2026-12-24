//! Ports the tag-prefix cases of `self-update.test.ts` and `update-notices.test.ts`: the
//! `self-update` Command and the update notices on a mock process against a fake GitHub for one
//! repository, `acme/tools`, that releases two applications. `notes`, built with the prefix
//! `notes/`, owns the latest release, and `sync`, built with `sync/`, does not. The feed writes each
//! tag's `/` as `%2F`, as GitHub's does. Each case asserts exact stderr lines, the requests the fake
//! answered, the binary's bytes, the cache's bytes, and the exit code.

use std::collections::BTreeMap;
use std::fs;
use std::time::{Duration, SystemTime};

use crate::self_update_support::{
    FakeRelease, Fixture, GitHub, Hook, OLD_BYTES, Ran, Records, Rule, RunFacts, Sandbox,
    digest_of, lines, mock_for, record_line, recorded_digest, run_named_on, sandbox_named,
    staging_files,
};
use jiff::{SignedDuration, Timestamp};
use loomcli_core::{Build, Installation, Release, ReleaseFacts};
use loomcli_testing::ProgramAnswer;
use tokio_util::sync::CancellationToken;

/// When the runs' clock stands, 2026-08-18T12:00:00Z.
const CLOCK: Timestamp = Timestamp::constant(1_787_054_400, 0);
const GITHUB: &str = "https://github.com/acme/tools";
const ASSETS: &str = "https://release-assets.example";

/// A release of the application `name` under `tag`, such as `sync/v1.5.1`, listing its asset.
fn tagged_release(name: &str, tag: &str) -> (String, FakeRelease) {
    let bytes = format!("{name} {tag} binary\n");
    let file = format!("{name}-linux-x64");
    (
        tag.to_owned(),
        FakeRelease {
            sums: Some(format!("{}  {file}\n", digest_of(&bytes))),
            assets: BTreeMap::from([(file, bytes)]),
        },
    )
}

/// The repository's releases, including a bare `v9.0.0` and a bare `v1.4.0` that list sync's asset.
fn tools_releases() -> BTreeMap<String, FakeRelease> {
    BTreeMap::from([
        tagged_release("notes", "notes/v1.5.1"),
        tagged_release("notes", "notes/v1.4.0"),
        tagged_release("sync", "sync/v1.6.0-next.2"),
        tagged_release("sync", "sync/v1.5.1"),
        tagged_release("sync", "sync/v1.5.0"),
        tagged_release("sync", "sync/v1.4.0"),
        tagged_release("sync", "v9.0.0"),
        tagged_release("sync", "v1.4.0"),
    ])
}

fn tags(tags: &[&str]) -> Vec<String> {
    tags.iter().map(|tag| (*tag).to_owned()).collect()
}

fn tools_github() -> GitHub {
    GitHub {
        repository: "acme/tools".to_owned(),
        foreign: Vec::new(),
        renamed_from: None,
        latest: Some("notes/v1.5.1".to_owned()),
        feed: tags(&[
            "notes%2Fv1.5.1",
            "v9.0.0",
            "sync%2Fv1.5.1",
            "sync%2Fv1.5.0",
            "notes%2Fv1.5.0",
        ]),
        releases: tools_releases(),
    }
}

/// `count` tags of notes, newest first, each written as the feed writes it, ending at `last`.
fn notes_tags(count: usize, last: usize) -> Vec<String> {
    (0..count)
        .map(|index| format!("notes%2Fv1.{}.0", count - index + last - 1))
        .collect()
}

/// One application's run: its name, version, prefix, what GitHub serves, and the verbose plugin.
#[derive(Clone)]
struct Scenario {
    name: &'static str,
    version: &'static str,
    tag_prefix: Option<&'static str>,
    github: GitHub,
    rules: Vec<(String, Rule)>,
    verbose: bool,
    /// The terminal's streams, for a notices run.
    tty: bool,
}

impl Scenario {
    fn new(name: &'static str, version: &'static str, tag_prefix: Option<&'static str>) -> Self {
        Self {
            name,
            version,
            tag_prefix,
            github: tools_github(),
            rules: Vec::new(),
            verbose: false,
            tty: false,
        }
    }

    fn github(self, github: GitHub) -> Self {
        Self { github, ..self }
    }

    fn verbose(self) -> Self {
        Self {
            verbose: true,
            ..self
        }
    }
}

/// The release facts of the scenario's script-installed binary at the sandbox's path, built from
/// the repository GitHub renamed when the scenario renames one.
fn facts(sandbox: &Sandbox, scenario: &Scenario) -> ReleaseFacts {
    let github = &scenario.github;
    let repository = github.renamed_from.as_deref().unwrap_or(&github.repository);
    let release =
        Release::new(scenario.version, repository).asset(format!("{}-linux-x64", scenario.name));
    let release = match scenario.tag_prefix {
        Some(prefix) => release.tag_prefix(prefix),
        None => release,
    };
    ReleaseFacts::new(Build::Distributed)
        .release(release)
        .installation(Installation::new(
            "script",
            sandbox.binary.to_string_lossy(),
            recorded_digest(OLD_BYTES),
        ))
}

/// What a run left: its streams, the requests the fake answered, and the refreshes it started.
struct Outcome {
    ran: Ran,
    records: Records,
    refreshes: usize,
}

/// Runs `<name> ...argv` in the sandbox against the scenario's fake GitHub. A notices run sits at
/// an 80-column terminal, and its refresh program counts the times it starts.
async fn run(sandbox: &Sandbox, argv: &[&str], scenario: &Scenario) -> Outcome {
    let release = facts(sandbox, scenario);
    let fixture = Fixture {
        github: scenario.github.clone(),
        rules: scenario.rules.clone(),
        hook: Hook::None,
        notices: None,
        notice_env: None,
        help: None,
        restyle: false,
        version: scenario.version.to_owned(),
        records: Records::default(),
        controller: CancellationToken::new(),
        locked: None,
        after_replace: None,
        verbose: scenario.verbose,
    };
    let env = vec![
        ("HOME".to_owned(), path(&sandbox.home)),
        ("XDG_STATE_HOME".to_owned(), path(&sandbox.state)),
        ("XDG_CACHE_HOME".to_owned(), path(&sandbox.cache_home)),
        ("NO_COLOR".to_owned(), "1".to_owned()),
    ];
    let process = mock_for(
        &RunFacts {
            argv: argv.iter().map(|word| (*word).to_owned()).collect(),
            env,
            home: sandbox.home.clone(),
            cwd: None,
            release,
            program: Some(vec!["notice-refresh".to_owned()]),
            tty: scenario.tty.then_some((true, true)),
        },
        |fields| {
            fields
                .now(SystemTime::UNIX_EPOCH + Duration::from_secs(CLOCK.as_second().unsigned_abs()))
                .script("notice-refresh", |_| async { Ok(ProgramAnswer::new()) })
        },
    );
    let ran = run_named_on(&fixture, scenario.name, "run", &process).await;
    Outcome {
        ran,
        records: fixture.records,
        refreshes: process
            .calls()
            .iter()
            .filter(|call| call.command == "notice-refresh" && call.detached)
            .count(),
    }
}

fn path(path: &std::path::Path) -> String {
    path.to_string_lossy().into_owned()
}

/// The binary and the record, read back to show a run left them alone.
fn untouched(sandbox: &Sandbox) {
    assert_eq!(fs::read_to_string(&sandbox.binary).unwrap(), OLD_BYTES);
    assert_eq!(
        fs::read_to_string(&sandbox.record).unwrap(),
        record_line(&sandbox.binary, OLD_BYTES)
    );
    assert_eq!(staging_files(&sandbox.bin), Vec::<String>::new());
}

fn strings(lines: &[&str]) -> Vec<String> {
    lines.iter().map(|line| (*line).to_owned()).collect()
}

#[tokio::test]
async fn the_owner_of_the_latest_release_resolves_it_from_releases_latest_requests_no_feed_and_downloads_under_its_prefix()
 {
    let sandbox = sandbox_named("notes", OLD_BYTES);
    let outcome = run(
        &sandbox,
        &["self-update"],
        &Scenario::new("notes", "1.5.0", Some("notes/")),
    )
    .await;
    assert_eq!(
        lines(&outcome.ran.stderr),
        strings(&[
            "Downloading notes-linux-x64 from notes/v1.5.1 of acme/tools.",
            "Updated notes from 1.5.0 to 1.5.1.",
        ])
    );
    assert_eq!(outcome.ran.status, 0);
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        "notes notes/v1.5.1 binary\n"
    );
    assert_eq!(
        outcome.records.requests(),
        [
            format!("{GITHUB}/releases/latest"),
            format!("{GITHUB}/releases/download/notes/v1.5.1/SHA256SUMS"),
            format!("{ASSETS}/notes/v1.5.1/SHA256SUMS"),
            format!("{GITHUB}/releases/download/notes/v1.5.1/notes-linux-x64"),
            format!("{ASSETS}/notes/v1.5.1/notes-linux-x64"),
        ]
    );
}

#[tokio::test]
async fn the_other_application_reads_the_feed_passes_over_another_prefix_and_a_bare_tag_and_names_its_own_tag()
 {
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let outcome = run(
        &sandbox,
        &["self-update", "-v"],
        &Scenario::new("sync", "1.5.0", Some("sync/")).verbose(),
    )
    .await;
    assert_eq!(
        lines(&outcome.ran.stderr),
        [
            "Resolved sync/v1.5.1 on the stable channel.".to_owned(),
            "Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.".to_owned(),
            "Verified sync-linux-x64 against SHA256SUMS.".to_owned(),
            format!(
                "Binary replaced. from=1.5.0 path={} to=1.5.1",
                sandbox.binary.display()
            ),
            format!("File written. path={}", sandbox.record.display()),
            "Updated sync from 1.5.0 to 1.5.1.".to_owned(),
        ]
    );
    assert_eq!(outcome.ran.status, 0);
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        "sync sync/v1.5.1 binary\n"
    );
    assert_eq!(
        outcome.records.requests(),
        [
            format!("{GITHUB}/releases/latest"),
            format!("{GITHUB}/releases.atom"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/SHA256SUMS"),
            format!("{ASSETS}/sync/v1.5.1/SHA256SUMS"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/sync-linux-x64"),
            format!("{ASSETS}/sync/v1.5.1/sync-linux-x64"),
        ]
    );
}

#[tokio::test]
async fn the_sentences_about_a_prefixed_releases_sha256sums_name_its_tag() {
    let (_, release) = tagged_release("sync", "sync/v1.5.1");
    let cases = [
        (
            format!("{}  other-linux-x64\n", digest_of("other")),
            "Release sync/v1.5.1 of acme/tools has no sync-linux-x64 in its SHA256SUMS. Install a release that lists it, or ask its maintainers to publish one.",
        ),
        (
            format!(
                "{}  sync-linux-x64\n{}  sync-linux-x64\n",
                digest_of("a"),
                digest_of("b")
            ),
            "Release sync/v1.5.1 of acme/tools lists sync-linux-x64 twice in its SHA256SUMS with different digests. Run self-update again once the release is fixed.",
        ),
        (
            format!("{}  sync-linux-x64\n", digest_of("other")),
            "sync-linux-x64 from sync/v1.5.1 of acme/tools does not match its SHA256SUMS digest. Run self-update again later.",
        ),
    ];
    for (sums, sentence) in cases {
        let sandbox = sandbox_named("sync", OLD_BYTES);
        let mut github = tools_github();
        github.releases.insert(
            "sync/v1.5.1".to_owned(),
            FakeRelease {
                sums: Some(sums),
                ..release.clone()
            },
        );
        let outcome = run(
            &sandbox,
            &["self-update"],
            &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
        )
        .await;
        assert_eq!(outcome.ran.status, 1, "{sentence}");
        assert_eq!(
            lines(&outcome.ran.stderr).last().map(String::as_str),
            Some(sentence)
        );
        untouched(&sandbox);
    }
}

#[tokio::test]
async fn a_later_page_of_the_feed_gives_the_release_and_vv_puts_each_sha256sums_before_the_resolved_line()
 {
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let mut feed = notes_tags(10, 1);
    assert_eq!(feed.last().map(String::as_str), Some("notes%2Fv1.1.0"));
    feed.push("sync%2Fv1.5.1".to_owned());
    let github = GitHub {
        feed,
        ..tools_github()
    };
    let outcome = run(
        &sandbox,
        &["self-update", "-vv"],
        &Scenario::new("sync", "1.5.0", Some("sync/"))
            .github(github)
            .verbose(),
    )
    .await;
    assert_eq!(outcome.ran.status, 0, "{}", outcome.ran.stderr);
    assert_eq!(
        outcome.records.requests(),
        [
            format!("{GITHUB}/releases/latest"),
            format!("{GITHUB}/releases.atom"),
            format!("{GITHUB}/releases.atom?after=notes%2Fv1.1.0"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/SHA256SUMS"),
            format!("{ASSETS}/sync/v1.5.1/SHA256SUMS"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/sync-linux-x64"),
            format!("{ASSETS}/sync/v1.5.1/sync-linux-x64"),
        ]
    );
    // The query is left out of the line, which shows the URL's scheme, host, and path alone. A trace
    // line after another trace line continues it under the gutter.
    assert_eq!(
        lines(&outcome.ran.stderr),
        [
            format!("Requested {GITHUB}/releases/latest."),
            format!("  ┆ Requested {GITHUB}/releases.atom."),
            format!("  ┆ Requested {GITHUB}/releases.atom."),
            format!("  ┆ Requested {GITHUB}/releases/download/sync/v1.5.1/SHA256SUMS."),
            format!("  ┆ Requested {ASSETS}/sync/v1.5.1/SHA256SUMS."),
            "Resolved sync/v1.5.1 on the stable channel.".to_owned(),
            "Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.".to_owned(),
            format!("  ┆ Requested {GITHUB}/releases/download/sync/v1.5.1/sync-linux-x64."),
            format!("  ┆ Requested {ASSETS}/sync/v1.5.1/sync-linux-x64."),
            "Verified sync-linux-x64 against SHA256SUMS.".to_owned(),
            format!(
                "Binary replaced. from=1.5.0 path={} to=1.5.1",
                sandbox.binary.display()
            ),
            format!("File written. path={}", sandbox.record.display()),
            "Updated sync from 1.5.0 to 1.5.1.".to_owned(),
            "  ┆ Skipped the update check: stdout is not a terminal.".to_owned(),
        ]
    );
}

#[tokio::test]
async fn the_feed_is_read_for_at_most_ten_pages_and_a_page_with_no_tag_link_ends_the_lookup() {
    let no_release = "sync found no release on the stable channel of acme/tools. Name a version to install, such as sync self-update 1.4.0.\n";
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let feed = notes_tags(110, 1);
    let github = GitHub {
        feed: feed.clone(),
        ..tools_github()
    };
    let outcome = run(
        &sandbox,
        &["self-update"],
        &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
    )
    .await;
    assert_eq!(outcome.ran.stderr, no_release);
    assert_eq!(outcome.ran.status, 1);
    let mut expected = vec![
        format!("{GITHUB}/releases/latest"),
        format!("{GITHUB}/releases.atom"),
    ];
    expected
        .extend((0..9).map(|page| format!("{GITHUB}/releases.atom?after={}", feed[page * 10 + 9])));
    assert_eq!(outcome.records.requests(), expected);
    untouched(&sandbox);

    let short = sandbox_named("sync", OLD_BYTES);
    let github = GitHub {
        feed: notes_tags(3, 1),
        ..tools_github()
    };
    let ended = run(
        &short,
        &["self-update"],
        &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
    )
    .await;
    assert_eq!(ended.ran.stderr, no_release);
    assert_eq!(
        ended.records.requests(),
        [
            format!("{GITHUB}/releases/latest"),
            format!("{GITHUB}/releases.atom"),
            format!("{GITHUB}/releases.atom?after=notes%2Fv1.1.0"),
        ]
    );
}

#[tokio::test]
async fn a_prerelease_channel_takes_the_highest_of_its_own_and_stable_tags_on_the_first_page_that_holds_one()
 {
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let mut feed = tags(&["notes%2Fv1.7.0-next.1"]);
    feed.extend(notes_tags(9, 1));
    feed.extend(tags(&[
        "sync%2Fv1.5.1",
        "notes%2Fv1.8.0-next.1",
        "sync%2Fv1.6.0-next.2",
    ]));
    feed.extend(notes_tags(7, 20));
    feed.push("sync%2Fv1.9.0-next.1".to_owned());
    let mut releases = tools_releases();
    releases.extend([
        tagged_release("notes", "notes/v1.8.0-next.1"),
        tagged_release("sync", "sync/v1.9.0-next.1"),
    ]);
    let github = GitHub {
        feed,
        releases,
        ..tools_github()
    };
    let outcome = run(
        &sandbox,
        &["self-update", "--channel", "next"],
        &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
    )
    .await;
    assert_eq!(
        lines(&outcome.ran.stderr),
        strings(&[
            "Downloading sync-linux-x64 from sync/v1.6.0-next.2 of acme/tools.",
            "Updated sync from 1.5.0 to 1.6.0-next.2.",
        ])
    );
    assert_eq!(outcome.ran.status, 0);
    assert_eq!(
        outcome.records.requests(),
        [
            format!("{GITHUB}/releases.atom"),
            format!("{GITHUB}/releases.atom?after=notes%2Fv1.1.0"),
            format!("{GITHUB}/releases/download/sync/v1.6.0-next.2/SHA256SUMS"),
            format!("{ASSETS}/sync/v1.6.0-next.2/SHA256SUMS"),
            format!("{GITHUB}/releases/download/sync/v1.6.0-next.2/sync-linux-x64"),
            format!("{ASSETS}/sync/v1.6.0-next.2/sync-linux-x64"),
        ]
    );
}

#[tokio::test]
async fn a_named_version_installs_from_its_tag_under_the_prefix_with_or_without_its_v_and_a_404_names_that_tag()
 {
    for named in ["1.4.0", "v1.4.0"] {
        let sandbox = sandbox_named("sync", OLD_BYTES);
        let outcome = run(
            &sandbox,
            &["self-update", named],
            &Scenario::new("sync", "1.5.0", Some("sync/")),
        )
        .await;
        assert_eq!(
            lines(&outcome.ran.stderr),
            strings(&[
                "Downloading sync-linux-x64 from sync/v1.4.0 of acme/tools.",
                "Updated sync from 1.5.0 to 1.4.0.",
            ])
        );
        assert_eq!(outcome.ran.status, 0);
        assert_eq!(
            fs::read_to_string(&sandbox.binary).unwrap(),
            "sync sync/v1.4.0 binary\n"
        );
        assert_eq!(
            outcome.records.requests(),
            [
                format!("{GITHUB}/releases/download/sync/v1.4.0/SHA256SUMS"),
                format!("{ASSETS}/sync/v1.4.0/SHA256SUMS"),
                format!("{GITHUB}/releases/download/sync/v1.4.0/sync-linux-x64"),
                format!("{ASSETS}/sync/v1.4.0/sync-linux-x64"),
            ]
        );
    }
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let mut github = tools_github();
    github.releases.remove("sync/v1.4.0");
    let missing = run(
        &sandbox,
        &["self-update", "1.4.0"],
        &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
    )
    .await;
    assert_eq!(
        missing.ran.stderr,
        "sync could not download https://github.com/acme/tools/releases/download/sync/v1.4.0/SHA256SUMS (404). Check that release sync/v1.4.0 exists, then run self-update again.\n"
    );
    assert_eq!(missing.ran.status, 1);
    untouched(&sandbox);
}

#[tokio::test]
async fn an_application_with_no_prefix_passes_over_a_prefixed_latest_release_and_requests_no_feed()
{
    let sandbox = sandbox_named("sync", OLD_BYTES);
    let scenario = Scenario::new("sync", "1.5.0", None);
    let outcome = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(
        outcome.ran.stderr,
        "sync found no release on the stable channel of acme/tools. Name a version to install, such as sync self-update 1.4.0.\n"
    );
    assert_eq!(outcome.ran.status, 1);
    assert_eq!(
        outcome.records.requests(),
        [format!("{GITHUB}/releases/latest")]
    );
    // A named version reads the bare tag, as before.
    let named = run(&sandbox, &["self-update", "1.4.0", "--check"], &scenario).await;
    assert_eq!(
        lines(&named.ran.stderr),
        strings(&["sync can install 1.4.0 in place of 1.5.0."])
    );
    assert_eq!(
        named.records.requests(),
        [
            format!("{GITHUB}/releases/download/v1.4.0/SHA256SUMS"),
            format!("{ASSETS}/v1.4.0/SHA256SUMS"),
        ]
    );
}

#[tokio::test]
async fn after_a_rename_a_prefixed_application_starts_the_feed_from_the_repository_its_latest_lookup_reached()
 {
    // A tag page that names another release, and a 200 at the end of the redirects.
    let cases = [
        (
            Some("notes/v1.5.1"),
            vec![format!("{GITHUB}/releases/latest")],
        ),
        (
            None,
            vec![
                format!("{GITHUB}/releases/latest"),
                format!("{GITHUB}/releases"),
            ],
        ),
    ];
    for (latest, followed) in cases {
        let sandbox = sandbox_named("sync", OLD_BYTES);
        let github = GitHub {
            latest: latest.map(str::to_owned),
            renamed_from: Some("acme/old-tools".to_owned()),
            ..tools_github()
        };
        let outcome = run(
            &sandbox,
            &["self-update"],
            &Scenario::new("sync", "1.5.0", Some("sync/")).github(github),
        )
        .await;
        assert_eq!(
            lines(&outcome.ran.stderr),
            strings(&[
                "Downloading sync-linux-x64 from sync/v1.5.1 of acme/tools.",
                "Updated sync from 1.5.0 to 1.5.1.",
            ]),
            "{latest:?}"
        );
        assert_eq!(outcome.ran.status, 0);
        let mut expected = vec!["https://github.com/acme/old-tools/releases/latest".to_owned()];
        expected.extend(followed);
        expected.extend([
            format!("{GITHUB}/releases.atom"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/SHA256SUMS"),
            format!("{ASSETS}/sync/v1.5.1/SHA256SUMS"),
            format!("{GITHUB}/releases/download/sync/v1.5.1/sync-linux-x64"),
            format!("{ASSETS}/sync/v1.5.1/sync-linux-x64"),
        ]);
        assert_eq!(outcome.records.requests(), expected, "{latest:?}");
    }
}

/*
 * The update notices of an application built with a prefix. `notes` is built with `notes/`, in a
 * repository whose feed also holds `sync/` releases; a cache records the prefix it was written for.
 */

/// The notice `notes` 1.5.0 prints for a cache naming 1.5.1 on stable, as the info lane wraps it on
/// the fixture's 80-column terminal, with the gutter on its continuation line.
const NOTICE: [&str; 2] = [
    "notes 1.5.1 is available on the stable channel. Run notes self-update to",
    "  update from 1.5.0.",
];

fn prefixed_github() -> GitHub {
    GitHub {
        repository: "acme/notes".to_owned(),
        foreign: Vec::new(),
        renamed_from: None,
        latest: Some("notes/v1.5.1".to_owned()),
        feed: tags(&["sync%2Fv1.6.0", "notes%2Fv1.5.1"]),
        releases: BTreeMap::from([tagged_release("notes", "notes/v1.5.1")]),
    }
}

/// The notices run of `notes` 1.5.0 at a terminal, built with `tag_prefix` when it has one.
fn notices(tag_prefix: Option<&'static str>) -> Scenario {
    Scenario {
        tty: true,
        github: prefixed_github(),
        ..Scenario::new("notes", "1.5.0", tag_prefix)
    }
}

/// A time `hours` before the runs' clock, in the `toISOString()` form.
fn hours_ago(hours: i64) -> String {
    let time = CLOCK - SignedDuration::from_hours(hours);
    time.strftime("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// The cache line `notes` writes, the tag prefix last when it is given.
fn cache_line(checked: &str, latest: Option<&str>, tag_prefix: Option<&str>) -> String {
    let latest = latest.map_or_else(|| "null".to_owned(), |version| format!("\"{version}\""));
    let prefix =
        tag_prefix.map_or_else(String::new, |prefix| format!(",\"tagPrefix\":\"{prefix}\""));
    format!(
        "{{\"format\":1,\"checked\":\"{checked}\",\"repository\":\"acme/notes\",\"channel\":\"stable\",\"latest\":{latest}{prefix}}}\n"
    )
}

/// Writes `update.json` with these bytes, creating the cache directory.
fn write_cache(sandbox: &Sandbox, content: &str) {
    fs::create_dir_all(&sandbox.cache).unwrap();
    fs::write(&sandbox.file, content).unwrap();
}

/// The cache line the run wrote, with its `checked` read back, which is a time the run chose.
fn written(sandbox: &Sandbox) -> (String, String) {
    let content = fs::read_to_string(&sandbox.file).unwrap();
    let value: serde_json::Value = serde_json::from_str(&content).unwrap();
    let checked = value["checked"].as_str().unwrap().to_owned();
    (content, checked)
}

#[tokio::test]
async fn a_fresh_cache_with_no_prefix_or_another_is_stale_for_a_prefixed_application_and_its_write_ends_with_the_prefix()
 {
    for stored in [None, Some("sync/")] {
        let sandbox = sandbox_named("notes", OLD_BYTES);
        write_cache(&sandbox, &cache_line(&hours_ago(1), Some("1.5.1"), stored));
        let outcome = run(&sandbox, &["add"], &notices(Some("notes/"))).await;
        assert_eq!(outcome.ran.stderr, "✔ Added note 12.\n", "{stored:?}");
        assert_eq!(outcome.ran.status, 0);
        assert_eq!(outcome.refreshes, 1, "{stored:?}");
        let (content, checked) = written(&sandbox);
        assert_eq!(content, cache_line(&checked, None, Some("notes/")));
    }
}

#[tokio::test]
async fn a_fresh_cache_with_the_applications_own_prefix_names_its_notice_and_is_stale_for_an_application_with_none()
 {
    let prefixed = sandbox_named("notes", OLD_BYTES);
    write_cache(
        &prefixed,
        &cache_line(&hours_ago(1), Some("1.5.1"), Some("notes/")),
    );
    let noticed = run(&prefixed, &["add"], &notices(Some("notes/"))).await;
    assert_eq!(
        lines(&noticed.ran.stderr),
        strings(&["Added note 12.", NOTICE[0], NOTICE[1]])
    );
    assert_eq!(noticed.refreshes, 0);

    let bare = sandbox_named("notes", OLD_BYTES);
    write_cache(
        &bare,
        &cache_line(&hours_ago(1), Some("1.5.1"), Some("notes/")),
    );
    let outcome = run(&bare, &["add"], &notices(None)).await;
    assert_eq!(outcome.ran.stderr, "✔ Added note 12.\n");
    assert_eq!(outcome.refreshes, 1);
    let (content, checked) = written(&bare);
    assert_eq!(content, cache_line(&checked, None, None));
}

#[tokio::test]
async fn with_the_refresh_failing_a_second_run_of_a_prefixed_application_finds_the_first_runs_cache_fresh()
 {
    let sandbox = sandbox_named("notes", OLD_BYTES);
    let first = run(&sandbox, &["add"], &notices(Some("notes/"))).await;
    assert_eq!(first.ran.stderr, "✔ Added note 12.\n");
    assert_eq!(first.refreshes, 1);
    let failed = Scenario {
        rules: vec![("releases/latest".to_owned(), Rule::Status(503))],
        ..notices(Some("notes/"))
    };
    let child = run(&sandbox, &["self-update", "--refresh-notice"], &failed).await;
    assert_eq!(child.ran.status, 1);
    let (content, checked) = written(&sandbox);
    assert_eq!(content, cache_line(&checked, None, Some("notes/")));

    let second = run(&sandbox, &["add"], &notices(Some("notes/"))).await;
    assert_eq!(second.ran.stderr, "✔ Added note 12.\n");
    assert_eq!(second.refreshes, 0);
}

#[tokio::test]
async fn refresh_notice_of_a_prefixed_application_reads_the_feed_past_the_latest_release_of_another_package()
 {
    let sandbox = sandbox_named("notes", OLD_BYTES);
    let github = GitHub {
        latest: Some("sync/v1.6.0".to_owned()),
        ..prefixed_github()
    };
    let scenario = Scenario {
        tty: false,
        ..notices(Some("notes/")).github(github)
    };
    let outcome = run(&sandbox, &["self-update", "--refresh-notice"], &scenario).await;
    assert_eq!(outcome.ran.stderr, "");
    assert_eq!(outcome.ran.status, 0);
    assert_eq!(
        outcome.records.requests(),
        [
            "https://github.com/acme/notes/releases/latest".to_owned(),
            "https://github.com/acme/notes/releases.atom".to_owned(),
            "https://github.com/acme/notes/releases/download/notes/v1.5.1/SHA256SUMS".to_owned(),
            format!("{ASSETS}/notes/v1.5.1/SHA256SUMS"),
        ]
    );
    let (content, checked) = written(&sandbox);
    assert_eq!(content, cache_line(&checked, Some("1.5.1"), Some("notes/")));
}
