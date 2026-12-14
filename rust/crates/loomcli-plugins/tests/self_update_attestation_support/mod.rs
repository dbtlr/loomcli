//! The fixture of the attestation tests, ported from the reference's
//! `fixtures/self-update-attestation-run.ts`: the self-update fixture's fake GitHub, with the
//! attestations API, the bundle host, and Sigstore's TUF repository answered from the recorded
//! files under `fixtures/attestation/`, and the run host's clock stood at the TUF recording's time,
//! so no run reaches the network.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use loomcli_core::{
    Application, BoxFuture, Build, Installation, LogEvent, LogFields, Release, ReleaseFacts,
    RunOptions,
};
use loomcli_plugins::self_update::{Transport, TransportRequest, TransportResponse, self_update};
use serde_json::Value;
use url::Url;

use crate::self_update_support::{
    FakeGitHub, FakeRelease, Fixture, GitHub, Hook, Records, RunFacts, Sandbox, digest_of,
    mock_for, record_line, sandbox_with,
};

/// The recorded fixtures.
pub fn fixture(name: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/attestation")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// 2026-11-19T17:48:00Z, when the TUF fixtures were recorded and their timestamp was current.
pub fn recorded_at() -> SystemTime {
    SystemTime::UNIX_EPOCH + Duration::from_secs(RECORDED_AT_SECONDS)
}

pub const RECORDED_AT_SECONDS: u64 = 1_795_110_480;

pub const OLD_BYTES: &str = "binary before the update\n";

pub const TUF: &str = "https://tuf-repo-cdn.sigstore.dev";

pub const BUNDLE_HOST: &str = "https://tmaproduction.blob.core.windows.net";

/// A release one recorded attestation belongs to, and the asset it attests.
#[derive(Clone, Debug)]
pub struct Recorded {
    pub repository: String,
    pub version: String,
    pub asset: String,
    pub digest: String,
    pub workflow: String,
    /// The fixture name of the list and the bundle.
    pub fixture: String,
}

fn recorded(
    repository: &str,
    version: &str,
    asset: &str,
    digest: &str,
    workflow: &str,
    fixture: &str,
) -> Recorded {
    Recorded {
        repository: repository.to_owned(),
        version: version.to_owned(),
        asset: asset.to_owned(),
        digest: digest.to_owned(),
        workflow: workflow.to_owned(),
        fixture: fixture.to_owned(),
    }
}

/// Cargo-dist's attestation: the pinned workflow in the same repository, run on the release's tag.
pub fn cargo_dist() -> Recorded {
    recorded(
        "axodotdev/cargo-dist",
        "0.34.0",
        "cargo-dist-aarch64-apple-darwin.tar.xz.sha256",
        "01fbf81e1c37247656aecabb3f496433d6f9b39832f75ebb832e8f131300aed5",
        ".github/workflows/release.yml",
        "cargo-dist",
    )
}

/// Aqua's attestation: signed by a reusable workflow of suzuki-shunsuke/go-release-workflow.
pub fn aqua() -> Recorded {
    recorded(
        "aquaproj/aqua",
        "2.66.1",
        "aqua_2.66.1_checksums.txt",
        "5ca3f7583946d5120325676d06f4978b828e46351f5928b641bef5d8edea7d33",
        ".github/workflows/release.yaml",
        "aqua",
    )
}

/// Prek's attestation: the pinned workflow run on `refs/heads/main`, not on the tag.
pub fn prek() -> Recorded {
    recorded(
        "j178/prek",
        "0.5.11",
        "prek-aarch64-apple-darwin.tar.gz.sha256",
        "5ed7791f0cedc79d9f5572f4edeee4ea7530372bc43ba5399593163e3ad3c3c1",
        ".github/workflows/release.yml",
        "prek",
    )
}

/// Cargo-dist's release asset, whose digest the attestation names.
pub fn cargo_dist_asset() -> String {
    String::from_utf8(fixture("cargo-dist.asset")).unwrap()
}

/// A list the API answers, and its one attestation's bundle URL.
pub fn list_of(name: &str) -> (String, String) {
    let text = String::from_utf8(fixture(&format!("{name}.list.json"))).unwrap();
    let parsed: Value = serde_json::from_str(&text).unwrap();
    let url = parsed["attestations"][0]["bundle_url"]
        .as_str()
        .unwrap()
        .to_owned();
    (text, url)
}

/// The attestations a list answers, as JSON values.
pub fn listed(name: &str) -> Vec<Value> {
    let parsed: Value = serde_json::from_str(&list_of(name).0).unwrap();
    parsed["attestations"].as_array().unwrap().clone()
}

/// The URL path of a recorded list's bundle.
pub fn bundle_path(name: &str) -> String {
    Url::parse(&list_of(name).1).unwrap().path().to_owned()
}

/// What one TUF path answers: the recorded file, a status, or no response.
#[derive(Clone, Debug)]
pub enum TufAnswer {
    Bytes(Vec<u8>),
    Status(u16),
    NoResponse,
}

/// The recorded TUF repository: no root after the seed's, then the timestamp, snapshot, and
/// targets.
pub fn recorded_tuf() -> BTreeMap<String, TufAnswer> {
    BTreeMap::from([
        ("/17.root.json".to_owned(), TufAnswer::Status(404)),
        (
            "/timestamp.json".to_owned(),
            TufAnswer::Bytes(fixture("tuf/timestamp.json")),
        ),
        (
            "/166.snapshot.json".to_owned(),
            TufAnswer::Bytes(fixture("tuf/166.snapshot.json")),
        ),
        (
            "/14.targets.json".to_owned(),
            TufAnswer::Bytes(fixture("tuf/14.targets.json")),
        ),
    ])
}

/// What one bundle path answers: a body or a status.
#[derive(Clone, Debug)]
pub enum BundleAnswer {
    Bytes(Vec<u8>),
    Status(u16),
}

/// Each recorded bundle body, by its URL's path.
pub fn recorded_bundles(names: &[&str]) -> BTreeMap<String, BundleAnswer> {
    names
        .iter()
        .map(|name| {
            (
                bundle_path(name),
                BundleAnswer::Bytes(fixture(&format!("{name}.bundle.snappy"))),
            )
        })
        .collect()
}

/// What the attestations API answers.
#[derive(Clone, Debug)]
pub struct ApiAnswer {
    pub status: u16,
    pub body: String,
    pub headers: Vec<(String, String)>,
}

impl ApiAnswer {
    pub fn ok(body: impl Into<String>) -> Self {
        Self {
            status: 200,
            body: body.into(),
            headers: Vec::new(),
        }
    }
}

/// A run's scenario: the release, the attestation service, and the settings.
#[derive(Clone, Debug)]
pub struct Scenario {
    pub release: Recorded,
    /// The workflow `attestation()` pins, or `None` for a run without the setting.
    pub workflow: Option<String>,
    /// The repository the release facts hold, when GitHub redirects it to the release's.
    pub baked: Option<String>,
    /// The asset's name and bytes, when they differ from the recorded release's.
    pub asset: Option<(String, String)>,
    pub api: Option<ApiAnswer>,
    /// Bundle answers by URL path.
    pub bundles: Option<BTreeMap<String, BundleAnswer>>,
    pub tuf: Option<BTreeMap<String, TufAnswer>>,
    pub env: Vec<(String, String)>,
    pub home: Option<PathBuf>,
    pub tmpdir: Option<PathBuf>,
    /// The run host's clock, when it stands somewhere other than the TUF recording's time.
    pub now: Option<SystemTime>,
    /// The tag prefix the release facts hold, under which the release is tagged.
    pub tag_prefix: Option<String>,
}

impl Scenario {
    /// The recorded release, verified against `workflow`.
    pub fn new(release: Recorded, workflow: &str) -> Self {
        Self {
            release,
            workflow: Some(workflow.to_owned()),
            baked: None,
            asset: None,
            api: None,
            bundles: None,
            tuf: None,
            env: Vec::new(),
            home: None,
            tmpdir: None,
            now: None,
            tag_prefix: None,
        }
    }

    /// The recorded release, verified against its own workflow.
    pub fn attested(release: Recorded) -> Self {
        let workflow = release.workflow.clone();
        Self::new(release, &workflow)
    }
}

/// The headers of each request one host answered, in order.
pub type Headers = Arc<Mutex<Vec<Vec<(String, String)>>>>;

/// Each request's URL and the body bound it carried, in order.
pub type Bounds = Arc<Mutex<Vec<(String, Option<u64>)>>>;

/// The attestation service the scenario names, in front of the fake GitHub, recording each URL
/// in the run's request list, the API request's headers, and each request's body bound.
#[derive(Clone)]
pub struct Serving {
    github: FakeGitHub,
    api: ApiAnswer,
    bundles: BTreeMap<String, BundleAnswer>,
    tuf: BTreeMap<String, TufAnswer>,
    api_headers: Headers,
    bounds: Bounds,
}

impl Serving {
    fn answer(
        &self,
        url: &str,
        headers: &[(String, String)],
    ) -> Option<io::Result<TransportResponse>> {
        let parsed = Url::parse(url).unwrap();
        let origin = parsed.origin().ascii_serialization();
        let path = parsed.path().to_owned();
        let answer = match origin.as_str() {
            "https://api.github.com" => {
                self.api_headers.lock().unwrap().push(headers.to_vec());
                let mut response =
                    TransportResponse::new(self.api.status).body(self.api.body.as_bytes().to_vec());
                for (name, value) in &self.api.headers {
                    response = response.header(name.clone(), value.clone());
                }
                Ok(response)
            }
            BUNDLE_HOST => Ok(match self.bundles.get(&path) {
                Some(BundleAnswer::Bytes(bytes)) => TransportResponse::new(200)
                    .header("content-type", "application/x-snappy")
                    .body(bytes.clone()),
                Some(BundleAnswer::Status(status)) => {
                    TransportResponse::new(*status).body(b"Unavailable".to_vec())
                }
                None => TransportResponse::new(404).body(b"Unavailable".to_vec()),
            }),
            TUF => match self.tuf.get(&path) {
                Some(TufAnswer::Bytes(bytes)) => {
                    Ok(TransportResponse::new(200).body(bytes.clone()))
                }
                Some(TufAnswer::Status(status)) => {
                    Ok(TransportResponse::new(*status).body(b"Not Found".to_vec()))
                }
                Some(TufAnswer::NoResponse) => Err(io::Error::other("fetch failed")),
                None => Ok(TransportResponse::new(404).body(b"Not Found".to_vec())),
            },
            _ => return None,
        };
        self.github
            .records
            .requests
            .lock()
            .unwrap()
            .push(url.to_owned());
        Some(answer)
    }
}

impl Transport for Serving {
    fn get(&self, url: &str) -> BoxFuture<'static, io::Result<TransportResponse>> {
        self.bounds.lock().unwrap().push((url.to_owned(), None));
        match self.answer(url, &[]) {
            Some(answer) => Box::pin(async move { answer }),
            None => self.github.get(url),
        }
    }

    fn send(
        &self,
        request: &TransportRequest,
    ) -> BoxFuture<'static, io::Result<TransportResponse>> {
        self.bounds
            .lock()
            .unwrap()
            .push((request.url.clone(), request.max_length));
        match self.answer(&request.url, &request.headers) {
            Some(answer) => Box::pin(async move { answer }),
            None => self.github.get(&request.url),
        }
    }
}

/// What a run did: its status, its stderr, the requests in order, the API request's headers, each
/// request's body bound, and its log events.
pub struct Ran {
    pub status: u8,
    pub stderr: String,
    pub requests: Vec<String>,
    pub api_headers: Vec<Vec<(String, String)>>,
    pub bounds: Vec<(String, Option<u64>)>,
    pub events: Vec<LogEvent>,
}

/// The sandbox of the attestation tests: the binary at the old bytes, its record, and the cache.
pub fn sandbox() -> Sandbox {
    sandbox_with(OLD_BYTES)
}

/// The trust root's folder in the sandbox's cache directory.
pub fn trust_root_folder(sandbox: &Sandbox) -> PathBuf {
    sandbox.cache.join("sigstore")
}

/// Runs `notes <argv>` in the sandbox under the scenario.
pub async fn run(sandbox: &Sandbox, argv: &[&str], scenario: &Scenario) -> Ran {
    let release = &scenario.release;
    let (asset_name, asset_bytes) = scenario
        .asset
        .clone()
        .unwrap_or_else(|| (release.asset.clone(), cargo_dist_asset()));
    let listed_digest = if scenario.asset.is_none() {
        release.digest.clone()
    } else {
        digest_of(&asset_bytes)
    };
    let tag_prefix = scenario.tag_prefix.clone().unwrap_or_default();
    let tag = format!("{tag_prefix}v{}", release.version);
    let github = GitHub {
        repository: release.repository.clone(),
        foreign: Vec::new(),
        renamed_from: scenario.baked.clone(),
        latest: Some(tag.clone()),
        feed: vec![tag.replace('/', "%2F")],
        releases: BTreeMap::from([(
            tag,
            FakeRelease {
                sums: Some(format!("{listed_digest}  {asset_name}\n")),
                assets: BTreeMap::from([(asset_name.clone(), asset_bytes)]),
            },
        )]),
    };
    let fixture = Fixture {
        github,
        rules: Vec::new(),
        hook: Hook::None,
        notices: Some(false),
        notice_env: None,
        help: None,
        restyle: false,
        version: "0.0.1".to_owned(),
        records: Records::default(),
        controller: Default::default(),
        locked: None,
        after_replace: None,
        verbose: true,
    };
    let api_headers: Headers = Arc::default();
    let bounds: Bounds = Arc::default();
    let serving = Serving {
        github: fixture.transport("run"),
        api: scenario
            .api
            .clone()
            .unwrap_or_else(|| ApiAnswer::ok(list_of(&release.fixture).0)),
        bundles: scenario
            .bundles
            .clone()
            .unwrap_or_else(|| recorded_bundles(&[release.fixture.as_str()])),
        tuf: scenario.tuf.clone().unwrap_or_else(recorded_tuf),
        api_headers: Arc::clone(&api_headers),
        bounds: Arc::clone(&bounds),
    };
    let mut settings = self_update()
        .transport(serving)
        .notices(false)
        .after_replace(|context| async move {
            context.log.debug(
                "The hook ran for {name}.",
                LogFields::new().field("name", &context.name),
            );
            Ok(())
        });
    if let Some(workflow) = &scenario.workflow {
        settings = settings.attestation(workflow);
    }
    let application = Application::new("notes")
        .description("A fixture application.")
        .version("0.0.1")
        .plugins((loomcli_plugins::verbose::verbose(), settings.plugin()));
    let events = Arc::new(Mutex::new(Vec::new()));
    let application = loomcli_core::__private::install_log_hook(application, {
        let events = Arc::clone(&events);
        move |event, _| events.lock().unwrap().push(event.clone())
    });
    let home = scenario
        .home
        .clone()
        .unwrap_or_else(|| sandbox.home.clone());
    let mut env = vec![
        ("HOME".to_owned(), home.to_string_lossy().into_owned()),
        (
            "XDG_CACHE_HOME".to_owned(),
            sandbox.cache_home.to_string_lossy().into_owned(),
        ),
        (
            "XDG_STATE_HOME".to_owned(),
            sandbox.state.to_string_lossy().into_owned(),
        ),
    ];
    for (name, value) in &scenario.env {
        env.retain(|(known, _)| known != name);
        env.push((name.clone(), value.clone()));
    }
    let baked = Release::new(
        "0.0.1",
        scenario
            .baked
            .clone()
            .unwrap_or_else(|| release.repository.clone()),
    )
    .asset(asset_name);
    let baked = match tag_prefix.as_str() {
        "" => baked,
        prefix => baked.tag_prefix(prefix),
    };
    let facts = ReleaseFacts::new(Build::Distributed)
        .release(baked)
        .installation(Installation::new(
            "script",
            sandbox.binary.to_string_lossy(),
            format!("sha256:{}", digest_of(OLD_BYTES)),
        ));
    let tmpdir = scenario.tmpdir.clone();
    let now = scenario.now.unwrap_or_else(recorded_at);
    let process = mock_for(
        &RunFacts {
            argv: argv.iter().map(|word| (*word).to_owned()).collect(),
            env,
            home,
            cwd: Some(sandbox.root.clone()),
            release: facts,
            program: None,
            tty: None,
        },
        move |fields| {
            let fields = fields.now(now);
            match tmpdir {
                Some(tmpdir) => fields.tmpdir(tmpdir),
                None => fields,
            }
        },
    );
    let code = application
        .run(
            RunOptions::new().process(Arc::clone(&process) as Arc<dyn loomcli_core::ProcessHandle>),
        )
        .await;
    let events = events.lock().unwrap().clone();
    let api_headers = api_headers.lock().unwrap().clone();
    let bounds = bounds.lock().unwrap().clone();
    Ran {
        status: code.get(),
        stderr: process.stderr_text(),
        requests: fixture.records.requests(),
        api_headers,
        bounds,
        events,
    }
}

/// The binary and the record, read back to show a run left them alone.
pub fn untouched(sandbox: &Sandbox) {
    assert_eq!(std::fs::read_to_string(&sandbox.binary).unwrap(), OLD_BYTES);
    assert_eq!(
        std::fs::read_to_string(&sandbox.record).unwrap(),
        record_line(&sandbox.binary, OLD_BYTES)
    );
}

/// Whether a run requested the release asset itself.
pub fn downloaded_asset(ran: &Ran, asset: &str) -> bool {
    ran.requests
        .iter()
        .any(|url| url.ends_with(&format!("/{asset}")))
}

/// The API URL a run lists the attestations of a digest at.
pub fn api_url(repository: &str, digest: &str) -> String {
    format!(
        "https://api.github.com/repos/{repository}/attestations/sha256:{digest}?per_page=10&predicate_type=provenance"
    )
}

/// The release a sentence names, as `<asset> from v<version> of <repository>`.
pub fn named(release: &Recorded) -> String {
    named_as(release, &release.asset)
}

pub fn named_as(release: &Recorded, asset: &str) -> String {
    format!(
        "{asset} from v{} of {}",
        release.version, release.repository
    )
}

pub const ANOTHER_VERSION: &str = "name another version to install a release that verifies.";

/// A Snappy block of `bytes` as literals alone, which the block format allows.
pub fn snappy_of(bytes: &[u8]) -> Vec<u8> {
    let mut block = Vec::new();
    let mut length = bytes.len();
    loop {
        let more = length > 0x7f;
        block.push(((length & 0x7f) as u8) | if more { 0x80 } else { 0 });
        length >>= 7;
        if !more {
            break;
        }
    }
    for chunk in bytes.chunks(65_536) {
        let stored = chunk.len() - 1;
        // Tag 61 is a literal whose length less one follows in two bytes.
        block.extend_from_slice(&[61 << 2, (stored & 0xff) as u8, (stored >> 8) as u8]);
        block.extend_from_slice(chunk);
    }
    block
}

/// The bundle's JSON a recorded Snappy body decodes to, through a decoder of the test's own, apart
/// from the plugin's.
pub fn bundle_json(name: &str) -> Value {
    let body = fixture(&format!("{name}.bundle.snappy"));
    serde_json::from_slice(&decode_snappy(&body)).unwrap()
}

/// A plain Snappy block decoder for the tests, independent of the plugin's.
fn decode_snappy(input: &[u8]) -> Vec<u8> {
    let mut at = 0;
    let mut length = 0usize;
    let mut shift = 0;
    loop {
        let byte = input[at];
        at += 1;
        length |= usize::from(byte & 0x7f) << shift;
        shift += 7;
        if byte & 0x80 == 0 {
            break;
        }
    }
    let mut out = Vec::with_capacity(length);
    while at < input.len() {
        let tag = input[at];
        at += 1;
        match tag & 3 {
            0 => {
                let mut len = usize::from(tag >> 2);
                if len >= 60 {
                    let bytes = len - 59;
                    len = (0..bytes)
                        .fold(0, |value, i| value | usize::from(input[at + i]) << (8 * i));
                    at += bytes;
                }
                len += 1;
                out.extend_from_slice(&input[at..at + len]);
                at += len;
            }
            kind => {
                let (len, offset) = match kind {
                    1 => {
                        let len = usize::from((tag >> 2) & 7) + 4;
                        let offset = (usize::from(tag >> 5) << 8) | usize::from(input[at]);
                        at += 1;
                        (len, offset)
                    }
                    2 => {
                        let offset = usize::from(input[at]) | usize::from(input[at + 1]) << 8;
                        at += 2;
                        (usize::from(tag >> 2) + 1, offset)
                    }
                    _ => {
                        let offset = (0..4)
                            .fold(0, |value, i| value | usize::from(input[at + i]) << (8 * i));
                        at += 4;
                        (usize::from(tag >> 2) + 1, offset)
                    }
                };
                for _ in 0..len {
                    let byte = out[out.len() - offset];
                    out.push(byte);
                }
            }
        }
    }
    assert_eq!(out.len(), length);
    out
}
