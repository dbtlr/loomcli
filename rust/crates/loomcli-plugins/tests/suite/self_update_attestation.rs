//! The port of `self-update-attestation.test.ts`: self-update's attestation (ADR-0212) against
//! recorded GitHub, bundle-host, and Sigstore TUF fixtures, with the run host's clock at the TUF
//! recording's time, so no run reaches the network.

use crate::self_update_support;
use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::PermissionsExt;

use crate::self_update_attestation_support::*;
use crate::self_update_support::{Sandbox, digest_of, lines};
use serde_json::{Value, json};
use url::Url;

/// What a refused run shows: its lines, its status, whether it left the binary and record alone,
/// and whether it requested the asset.
#[derive(Debug, PartialEq)]
struct Outcome {
    lines: Vec<String>,
    status: u8,
    untouched: bool,
    downloaded: bool,
}

/// The outcome of a run refused with `sentence`, which places nothing and requests no asset.
fn refused(sentence: &str) -> Outcome {
    Outcome {
        lines: vec![sentence.to_owned()],
        status: 1,
        untouched: true,
        downloaded: false,
    }
}

/// Runs `notes self-update` under the scenario, and reads what it left behind as its outcome.
async fn refuse(scenario: &Scenario) -> (Ran, Outcome) {
    let sandbox = sandbox();
    let ran = run(&sandbox, &["self-update"], scenario).await;
    let asset = scenario
        .asset
        .as_ref()
        .map_or(scenario.release.asset.as_str(), |(name, _)| name.as_str());
    let outcome = Outcome {
        lines: lines(&ran.stderr),
        status: ran.status,
        untouched: fs::read_to_string(&sandbox.binary).unwrap() == OLD_BYTES
            && fs::read_to_string(&sandbox.record).unwrap()
                == self_update_support::record_line(&sandbox.binary, OLD_BYTES),
        downloaded: downloaded_asset(&ran, asset),
    };
    (ran, outcome)
}

fn other_signer(release: &Recorded, workflow: &str) -> String {
    format!(
        "The attestation of {} was not made by {workflow} in {}. Tell its maintainers, and {ANOTHER_VERSION}",
        named(release),
        release.repository
    )
}

fn other_ref(release: &Recorded) -> String {
    format!(
        "The attestation of {} comes from a run that was not on tag v{}. Tell its maintainers to attest from the tag, and {ANOTHER_VERSION}",
        named(release),
        release.version
    )
}

fn other_subject(release: &Recorded, asset: &str) -> String {
    format!(
        "The attestation of {} does not name {asset} with the digest its SHA256SUMS lists. Tell its maintainers, and {ANOTHER_VERSION}",
        named_as(release, asset)
    )
}

fn unreadable_sentence() -> String {
    format!(
        "notes cannot read the attestation of {}. Run self-update again later. If it fails again, install the newest release with install.sh.",
        named(&cargo_dist())
    )
}

fn attestations(entries: Vec<Value>) -> ApiAnswer {
    ApiAnswer::ok(json!({ "attestations": entries }).to_string())
}

#[tokio::test]
async fn a_valid_attestation_from_the_pinned_workflow_on_the_release_tag_passes_and_the_update_completes()
 {
    let sandbox = sandbox();
    let release = cargo_dist();
    let ran = run(
        &sandbox,
        &["-v", "self-update"],
        &Scenario::attested(release.clone()),
    )
    .await;
    let folder = trust_root_folder(&sandbox);
    assert_eq!(
        lines(&ran.stderr),
        [
            "Resolved v0.34.0 on the stable channel.".to_owned(),
            format!("Checked Sigstore's trust root in {}.", folder.display()),
            format!(
                "Verified {} against its attestation from .github/workflows/release.yml.",
                release.asset
            ),
            format!("Downloading {}.", named(&release)),
            format!("Verified {} against SHA256SUMS.", release.asset),
            format!(
                "Binary replaced. from=0.0.1 path={} to=0.34.0",
                sandbox.binary.display()
            ),
            format!("File written. path={}", sandbox.record.display()),
            "Updated notes from 0.0.1 to 0.34.0.".to_owned(),
            "The hook ran for notes.".to_owned(),
        ]
    );
    assert_eq!(ran.status, 0);
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        cargo_dist_asset()
    );
    let github = format!("https://github.com/{}", release.repository);
    let assets = "https://release-assets.example";
    assert_eq!(
        ran.requests,
        [
            format!("{github}/releases/latest"),
            format!("{github}/releases/download/v0.34.0/SHA256SUMS"),
            format!("{assets}/v0.34.0/SHA256SUMS"),
            api_url(&release.repository, &release.digest),
            format!("{TUF}/17.root.json"),
            format!("{TUF}/timestamp.json"),
            format!("{TUF}/166.snapshot.json"),
            format!("{TUF}/14.targets.json"),
            list_of("cargo-dist").1,
            format!("{github}/releases/download/v0.34.0/{}", release.asset),
            format!("{assets}/v0.34.0/{}", release.asset),
        ]
    );
    assert_eq!(
        ran.api_headers,
        [vec![
            (
                "Accept".to_owned(),
                "application/vnd.github+json".to_owned()
            ),
            ("X-GitHub-Api-Version".to_owned(), "2026-03-10".to_owned()),
        ]]
    );
    // The trust root lives in the cache directory, seeded from the root the binary ships.
    assert!(
        folder
            .join("tuf-repo-cdn.sigstore.dev/targets/trusted_root.json")
            .is_file()
    );
}

#[tokio::test]
async fn vv_names_the_api_bundle_and_tuf_requests_the_bundle_url_without_its_query() {
    let sandbox = sandbox();
    let release = cargo_dist();
    let ran = run(
        &sandbox,
        &["-vv", "self-update"],
        &Scenario::attested(release.clone()),
    )
    .await;
    assert_eq!(ran.status, 0);
    let requested: Vec<String> = ran
        .events
        .iter()
        .filter(|event| event.message == "Requested {url}.")
        .filter_map(|event| {
            event
                .fields
                .get("url")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .collect();
    let bundle = Url::parse(&list_of("cargo-dist").1).unwrap();
    assert!(requested.contains(&format!(
        "https://api.github.com/repos/{}/attestations/sha256:{}",
        release.repository, release.digest
    )));
    assert!(requested.contains(&format!(
        "https://{}{}",
        bundle.host_str().unwrap(),
        bundle.path()
    )));
    // A departure from the reference, whose TUF client makes its own requests: here the trust
    // root's requests go through the run's client too, so -vv names them.
    assert!(requested.contains(&format!("{TUF}/timestamp.json")));
    assert!(requested.iter().all(|url| !url.contains('?')));
}

#[tokio::test]
async fn a_bundle_github_gives_inline_passes_with_no_bundle_request() {
    let sandbox = sandbox();
    let scenario = Scenario {
        api: Some(attestations(vec![
            json!({ "bundle": bundle_json("cargo-dist") }),
        ])),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert!(
        !ran.requests
            .iter()
            .any(|url| url.contains("blob.core.windows.net"))
    );
}

#[tokio::test]
async fn a_warm_cache_brings_the_trust_root_current_with_two_requests() {
    let sandbox = sandbox();
    let scenario = Scenario::attested(cargo_dist());
    assert_eq!(run(&sandbox, &["self-update"], &scenario).await.status, 0);
    fs::write(&sandbox.binary, OLD_BYTES).unwrap();
    fs::write(
        &sandbox.record,
        self_update_support::record_line(&sandbox.binary, OLD_BYTES),
    )
    .unwrap();
    let again = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(again.status, 0, "{}", again.stderr);
    let tuf: Vec<&String> = again
        .requests
        .iter()
        .filter(|url| url.starts_with(TUF))
        .collect();
    assert_eq!(
        tuf,
        [
            &format!("{TUF}/17.root.json"),
            &format!("{TUF}/timestamp.json")
        ]
    );
}

#[tokio::test]
async fn a_planted_root_and_other_planted_cache_files_cannot_replace_the_shipped_trust_anchor() {
    let sandbox = sandbox();
    let repository = trust_root_folder(&sandbox).join("tuf-repo-cdn.sigstore.dev");
    fs::create_dir_all(repository.join("targets")).unwrap();
    fs::create_dir_all(repository.join("root_history")).unwrap();
    // A root that claims the next version, signed by no key the seed trusts.
    let mut root: Value = serde_json::from_str(include_str!(
        "../../src/self_update/attestation/seed/root.json"
    ))
    .unwrap();
    root["signed"]["version"] = json!(99);
    fs::write(repository.join("root.json"), root.to_string()).unwrap();
    fs::write(
        repository.join("root_history/17.root.json"),
        root.to_string(),
    )
    .unwrap();
    fs::write(
        repository.join("snapshot.json"),
        r#"{"signed":{"version":9999},"signatures":[]}"#,
    )
    .unwrap();
    fs::write(
        repository.join("targets/trusted_root.json"),
        r#"{"tlogs":[]}"#,
    )
    .unwrap();
    let ran = run(
        &sandbox,
        &["self-update"],
        &Scenario::attested(cargo_dist()),
    )
    .await;
    assert_eq!(
        ran.requests.iter().find(|url| url.ends_with(".root.json")),
        Some(&format!("{TUF}/17.root.json"))
    );
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        cargo_dist_asset()
    );
}

#[tokio::test]
async fn an_attestation_from_another_workflow_fails_and_places_nothing() {
    let (_, outcome) = refuse(&Scenario::new(
        cargo_dist(),
        ".github/workflows/publish.yml",
    ))
    .await;
    assert_eq!(
        outcome,
        refused(&other_signer(
            &cargo_dist(),
            ".github/workflows/publish.yml"
        ))
    );
}

#[tokio::test]
async fn an_attestation_from_another_repository_fails_and_places_nothing() {
    let other = Recorded {
        repository: "acme/notes".to_owned(),
        ..cargo_dist()
    };
    let scenario = Scenario {
        api: Some(ApiAnswer::ok(list_of("cargo-dist").0)),
        bundles: Some(recorded_bundles(&["cargo-dist"])),
        ..Scenario::new(other.clone(), ".github/workflows/release.yml")
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&other_signer(&other, ".github/workflows/release.yml"))
    );
}

#[tokio::test]
async fn a_run_of_another_repository_that_calls_the_pinned_workflow_as_a_reusable_workflow_fails() {
    // The aqua release ran suzuki-shunsuke/go-release-workflow's release.yaml, so its subject
    // alternative name names that repository's file while its Source Repository URI names aqua.
    let reusable = Recorded {
        repository: "suzuki-shunsuke/go-release-workflow".to_owned(),
        ..aqua()
    };
    let scenario = Scenario {
        api: Some(ApiAnswer::ok(list_of("aqua").0)),
        bundles: Some(recorded_bundles(&["aqua"])),
        ..Scenario::attested(reusable.clone())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&other_signer(&reusable, ".github/workflows/release.yaml"))
    );
    // Named as aqua's own, the subject alternative name names another repository's workflow.
    let (_, own) = refuse(&Scenario::attested(aqua())).await;
    assert_eq!(
        own,
        refused(&other_signer(&aqua(), ".github/workflows/release.yaml"))
    );
}

#[tokio::test]
async fn an_attestation_from_a_run_on_a_branch_fails_and_places_nothing() {
    let (_, outcome) = refuse(&Scenario::attested(prek())).await;
    assert_eq!(outcome, refused(&other_ref(&prek())));
}

#[tokio::test]
async fn an_attestation_for_a_release_whose_tag_is_another_version_fails() {
    let later = Recorded {
        version: "0.34.1".to_owned(),
        ..cargo_dist()
    };
    let (_, outcome) = refuse(&Scenario::attested(later.clone())).await;
    assert_eq!(outcome, refused(&other_ref(&later)));
}

#[tokio::test]
async fn a_subject_with_the_digest_under_another_name_fails() {
    // The release lists the attested bytes under another asset name, which the statement does not
    // name: a bundle for another asset.
    let renamed = "cargo-dist-renamed.sha256";
    let scenario = Scenario {
        asset: Some((renamed.to_owned(), cargo_dist_asset())),
        ..Scenario::attested(cargo_dist())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(outcome, refused(&other_subject(&cargo_dist(), renamed)));
}

#[tokio::test]
async fn another_digest_fails() {
    // SHA256SUMS lists other bytes under the asset's name, and GitHub lists the attestation anyway:
    // a bundle for another digest.
    let release = cargo_dist();
    let scenario = Scenario {
        asset: Some((release.asset.clone(), "other bytes\n".to_owned())),
        ..Scenario::attested(release.clone())
    };
    let (ran, outcome) = refuse(&scenario).await;
    assert_eq!(outcome, refused(&other_subject(&release, &release.asset)));
    assert!(
        ran.requests
            .contains(&api_url(&release.repository, &digest_of("other bytes\n")))
    );
}

#[tokio::test]
async fn a_tampered_signature_fails_sigstores_checks() {
    let mut bundle = bundle_json("cargo-dist");
    let sig = bundle["dsseEnvelope"]["signatures"][0]["sig"]
        .as_str()
        .unwrap()
        .to_owned();
    bundle["dsseEnvelope"]["signatures"][0]["sig"] = json!(flip_last_bit(&sig));
    let scenario = Scenario {
        api: Some(attestations(vec![json!({ "bundle": bundle })])),
        ..Scenario::attested(cargo_dist())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&format!(
            "The attestation of {} does not verify against Sigstore's trust root. Tell its maintainers, and {ANOTHER_VERSION}",
            named(&cargo_dist())
        ))
    );
}

#[tokio::test]
async fn a_body_that_does_not_decode_or_parse_does_not_read() {
    let cases: [(&str, Vec<u8>); 4] = [
        (
            "a body that is not a Snappy block",
            b"not snappy at all".to_vec(),
        ),
        // A varint of 2 MiB and no elements: the bound refuses it before anything is allocated.
        (
            "a body that declares more than 1 MiB",
            vec![0x80, 0x80, 0x80, 0x01],
        ),
        (
            "a body that decodes to text that is not JSON",
            snappy_of(b"{not json"),
        ),
        (
            "a body that is not a Sigstore bundle",
            snappy_of(br#"{"mediaType":"application/json"}"#),
        ),
    ];
    for (case, body) in cases {
        let scenario = Scenario {
            bundles: Some(BTreeMap::from([(
                bundle_path("cargo-dist"),
                BundleAnswer::Bytes(body),
            )])),
            ..Scenario::attested(cargo_dist())
        };
        let (_, outcome) = refuse(&scenario).await;
        assert_eq!(outcome, refused(&unreadable_sentence()), "{case}");
    }
}

#[tokio::test]
async fn a_bundle_body_past_its_bound_does_not_read() {
    // Beyond the reference: the bundle body is read to at most 2 MiB.
    let scenario = Scenario {
        bundles: Some(BTreeMap::from([(
            bundle_path("cargo-dist"),
            BundleAnswer::Bytes(vec![0; 2 * 1_048_576 + 1]),
        )])),
        ..Scenario::attested(cargo_dist())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(outcome, refused(&unreadable_sentence()));
}

#[tokio::test]
async fn the_bundle_request_carries_its_bound_to_the_transport() {
    // The transport may stop reading once the body passes the bound, so it reads at most one chunk
    // more than 2 MiB rather than the whole body.
    let ran = run(
        &sandbox(),
        &["self-update"],
        &Scenario::attested(cargo_dist()),
    )
    .await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    let bundle_url = list_of("cargo-dist").1;
    let bound = ran
        .bounds
        .iter()
        .find(|(url, _)| *url == bundle_url)
        .map(|(_, bound)| *bound);
    assert_eq!(bound, Some(Some(2 * 1_048_576)));
}

fn not_verified_sentence() -> String {
    format!(
        "The attestation of {} does not verify against Sigstore's trust root. Tell its maintainers, and {ANOTHER_VERSION}",
        named(&cargo_dist())
    )
}

/// Cargo-dist's bundle with a copy of its log entry, changed by `change`, after the original.
fn with_entry_copy(change: impl FnOnce(&mut Value)) -> Value {
    let mut bundle = bundle_json("cargo-dist");
    let entries = bundle["verificationMaterial"]["tlogEntries"]
        .as_array_mut()
        .unwrap();
    let mut copy = entries[0].clone();
    change(&mut copy);
    entries.push(copy);
    bundle
}

#[tokio::test]
async fn a_bundle_that_repeats_its_log_entry_or_its_timestamp_does_not_verify() {
    // sigstore-js refuses each: an exact copy repeats the timestamp its signed entry timestamp
    // gives, and a copy without one repeats the log entry.
    let cases = [
        ("an exact copy of the entry", with_entry_copy(|_| {})),
        (
            "a copy without its signed entry timestamp",
            with_entry_copy(|copy| {
                copy.as_object_mut().unwrap().remove("inclusionPromise");
            }),
        ),
    ];
    for (case, bundle) in cases {
        let scenario = Scenario {
            api: Some(attestations(vec![json!({ "bundle": bundle })])),
            ..Scenario::attested(cargo_dist())
        };
        let (_, outcome) = refuse(&scenario).await;
        assert_eq!(outcome, refused(&not_verified_sentence()), "{case}");
    }
}

/// A bundle's log entries.
fn entry(bundle: &mut Value) -> &mut Value {
    &mut bundle["verificationMaterial"]["tlogEntries"]
}

#[tokio::test]
async fn a_log_entry_tampered_past_the_bundle_checks_of_sigstore_rust_does_not_read() {
    // A deviation: sigstore-rust checks the bundle's structure further than sigstore-js's
    // `bundleFromJSON`, so these fail as unreadable where the reference's fail as not verified, or,
    // for the root hash, pass.
    let mut intoto = bundle_json("cargo-dist");
    entry(&mut intoto)[0]["kindVersion"]["kind"] = json!("intoto");
    let mut empty = bundle_json("cargo-dist");
    *entry(&mut empty) = json!([]);
    let mut root_hash = bundle_json("cargo-dist");
    let hash = &mut entry(&mut root_hash)[0]["inclusionProof"]["rootHash"];
    *hash = json!(flip_last_bit(hash.as_str().unwrap()));
    for (case, bundle) in [
        ("an entry of another kind", intoto),
        ("no log entry", empty),
        ("a changed root hash", root_hash),
    ] {
        let scenario = Scenario {
            api: Some(attestations(vec![json!({ "bundle": bundle })])),
            ..Scenario::attested(cargo_dist())
        };
        let (_, outcome) = refuse(&scenario).await;
        assert_eq!(outcome, refused(&unreadable_sentence()), "{case}");
    }
}

#[tokio::test]
async fn an_attestation_with_no_bundle_and_no_https_bundle_url_does_not_read_and_makes_no_request()
{
    let scenario = Scenario {
        api: Some(attestations(vec![
            json!({ "bundle": null }),
            json!({ "bundle_url": "http://example.com/bundle" }),
            json!({ "bundle": "x" }),
        ])),
        ..Scenario::attested(cargo_dist())
    };
    let (ran, outcome) = refuse(&scenario).await;
    assert_eq!(outcome, refused(&unreadable_sentence()));
    assert!(!ran.requests.iter().any(|url| url.contains("example.com")));
}

#[tokio::test]
async fn when_every_attestation_fails_the_sentence_is_the_fault_that_got_furthest() {
    let mut entries = vec![json!({ "bundle": null })];
    entries.extend(listed("prek"));
    let scenario = Scenario {
        api: Some(attestations(entries)),
        ..Scenario::attested(prek())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(outcome, refused(&other_ref(&prek())));
}

#[tokio::test]
async fn an_attestation_that_passes_after_one_that_fails_passes() {
    let sandbox = sandbox();
    let mut entries = vec![json!({ "bundle": null })];
    entries.extend(listed("cargo-dist"));
    let scenario = Scenario {
        api: Some(attestations(entries)),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
}

#[tokio::test]
async fn an_attestation_that_fails_after_one_that_passes_passes() {
    let sandbox = sandbox();
    let mut entries = listed("cargo-dist");
    entries.push(json!({ "bundle": null }));
    let scenario = Scenario {
        api: Some(attestations(entries)),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        cargo_dist_asset()
    );
}

#[tokio::test]
async fn a_named_version_or_a_channel_still_verifies_the_attestation_and_places_nothing_when_it_fails()
 {
    for argv in [
        &["self-update", "0.34.0"][..],
        &["self-update", "--channel", "next"][..],
    ] {
        let sandbox = sandbox();
        let release = cargo_dist();
        let ran = run(
            &sandbox,
            argv,
            &Scenario::new(release.clone(), ".github/workflows/publish.yml"),
        )
        .await;
        assert_eq!(
            lines(&ran.stderr),
            [other_signer(&release, ".github/workflows/publish.yml")],
            "{argv:?}"
        );
        assert_eq!(ran.status, 1);
        assert!(!downloaded_asset(&ran, &release.asset));
        untouched(&sandbox);
    }
}

#[tokio::test]
async fn a_bundle_request_that_fails_fails_the_run_under_the_request_rows_and_tries_no_other_bundle()
 {
    let (_, url) = list_of("cargo-dist");
    let shown = Url::parse(&url).unwrap();
    let scenario = Scenario {
        api: Some(attestations(vec![
            json!({ "bundle_url": url }),
            json!({ "bundle": bundle_json("cargo-dist") }),
        ])),
        bundles: Some(BTreeMap::from([(
            shown.path().to_owned(),
            BundleAnswer::Status(503),
        )])),
        ..Scenario::attested(cargo_dist())
    };
    let (ran, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&format!(
            "notes could not download https://{}{} (503). Run self-update again later.",
            shown.host_str().unwrap(),
            shown.path()
        ))
    );
    assert_eq!(
        ran.requests
            .iter()
            .filter(|request| **request == url)
            .count(),
        1
    );
}

#[tokio::test]
async fn no_attestation_fails_before_the_trust_root() {
    let release = cargo_dist();
    let scenario = Scenario {
        api: Some(ApiAnswer::ok(r#"{"attestations":[]}"#)),
        ..Scenario::attested(release.clone())
    };
    let (ran, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&format!(
            "Release v0.34.0 of {} has no attestation for {}. Install a release that has one by naming its version, or ask its maintainers to attest their release assets.",
            release.repository, release.asset
        ))
    );
    assert!(!ran.requests.iter().any(|url| url.starts_with(TUF)));
}

#[tokio::test]
async fn a_list_that_is_not_githubs_form_fails() {
    let scenario = Scenario {
        api: Some(ApiAnswer::ok(r#"{"attestations":[1]}"#)),
        ..Scenario::attested(cargo_dist())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&format!(
            "GitHub's list of the attestations of {} is not in a form notes 0.0.1 reads. Install the newest release with install.sh.",
            named(&cargo_dist())
        ))
    );
}

#[tokio::test]
async fn another_api_status_fails_with_it() {
    let scenario = Scenario {
        api: Some(ApiAnswer {
            status: 404,
            body: r#"{"message":"Not Found"}"#.to_owned(),
            headers: Vec::new(),
        }),
        ..Scenario::attested(cargo_dist())
    };
    let (_, outcome) = refuse(&scenario).await;
    assert_eq!(
        outcome,
        refused(&format!(
            "GitHub could not list the attestations of {} (404). Run self-update again later. If it fails again, install the newest release with install.sh.",
            named(&cargo_dist())
        ))
    );
}

fn reset_in(seconds: u64) -> String {
    (RECORDED_AT_SECONDS + seconds).to_string()
}

#[tokio::test]
async fn a_rate_limit_response_fails_with_the_time_it_resets() {
    let cases = [
        (
            403,
            vec![
                ("x-ratelimit-remaining", "0".to_owned()),
                ("x-ratelimit-reset", reset_in(690)),
            ],
            "Run self-update again in 12 minutes.",
        ),
        (
            429,
            vec![("retry-after", "30".to_owned())],
            "Run self-update again in 1 minute.",
        ),
        (
            403,
            vec![
                ("retry-after", "120".to_owned()),
                ("x-ratelimit-reset", reset_in(3000)),
            ],
            "Run self-update again in 2 minutes.",
        ),
        (
            403,
            vec![("x-ratelimit-remaining", "0".to_owned())],
            "Run self-update again later.",
        ),
    ];
    for (status, headers, step) in cases {
        let scenario = Scenario {
            api: Some(ApiAnswer {
                status,
                body: "{}".to_owned(),
                headers: headers
                    .into_iter()
                    .map(|(name, value)| (name.to_owned(), value))
                    .collect(),
            }),
            ..Scenario::attested(cargo_dist())
        };
        let (ran, outcome) = refuse(&scenario).await;
        assert_eq!(
            outcome,
            refused(&format!(
                "GitHub refused to list the attestations of {}, because this address reached its hourly limit of requests. {step}",
                named(&cargo_dist())
            )),
            "{status} {step}"
        );
        assert!(!ran.requests.iter().any(|url| url.starts_with(TUF)));
    }
}

#[tokio::test]
async fn a_tuf_host_that_answers_503_or_not_at_all_fails_with_the_unreachable_sentence() {
    for (answer, shown) in [
        (TufAnswer::Status(503), "503"),
        (TufAnswer::NoResponse, "no response"),
    ] {
        let sandbox = sandbox();
        let mut tuf = recorded_tuf();
        tuf.insert("/17.root.json".to_owned(), answer);
        let scenario = Scenario {
            tuf: Some(tuf),
            ..Scenario::attested(cargo_dist())
        };
        let ran = run(&sandbox, &["self-update"], &scenario).await;
        assert_eq!(
            lines(&ran.stderr),
            [format!(
                "notes could not reach tuf-repo-cdn.sigstore.dev to bring Sigstore's trust root current ({shown}). Run self-update again later."
            )]
        );
        assert_eq!(ran.status, 1);
        untouched(&sandbox);
    }
}

fn not_current(folder: &std::path::Path, temporary: &str) -> String {
    format!(
        "notes could not bring Sigstore's trust root current from tuf-repo-cdn.sigstore.dev. Check that this computer's clock is right and that {} and the temporary folder {temporary} have free space and can be written, then run self-update again later.",
        folder.display()
    )
}

#[tokio::test]
async fn metadata_that_does_not_verify_or_is_missing_fails_with_the_sentence_that_names_the_clock_and_both_folders()
 {
    let mut timestamp: Value = serde_json::from_slice(&fixture("tuf/timestamp.json")).unwrap();
    timestamp["signed"]["version"] = json!(timestamp["signed"]["version"].as_u64().unwrap() + 1);
    let cases = [
        (
            "timestamp metadata that does not verify",
            "/timestamp.json",
            TufAnswer::Bytes(timestamp.to_string().into_bytes()),
        ),
        (
            "snapshot metadata that is missing",
            "/166.snapshot.json",
            TufAnswer::Status(404),
        ),
    ];
    for (case, path, answer) in cases {
        let sandbox = sandbox();
        let mut tuf = recorded_tuf();
        tuf.insert(path.to_owned(), answer);
        let scenario = Scenario {
            tuf: Some(tuf),
            tmpdir: Some("/tmp".into()),
            ..Scenario::attested(cargo_dist())
        };
        let ran = run(&sandbox, &["self-update"], &scenario).await;
        assert_eq!(
            lines(&ran.stderr),
            [not_current(&trust_root_folder(&sandbox), "/tmp")],
            "{case}"
        );
        assert_eq!(ran.status, 1);
        untouched(&sandbox);
    }
}

#[tokio::test]
async fn metadata_that_has_expired_at_the_run_hosts_time_fails_with_the_clock_sentence() {
    // Beyond the reference: the clock is the run host's, so a host that stands after the recorded
    // timestamp's expiry, 2026-11-25T19:19:46Z, finds the trust root out of date.
    let sandbox = sandbox();
    let scenario = Scenario {
        now: Some(recorded_at() + std::time::Duration::from_secs(7 * 24 * 3600)),
        tmpdir: Some("/tmp".into()),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(
        lines(&ran.stderr),
        [not_current(&trust_root_folder(&sandbox), "/tmp")]
    );
    assert_eq!(ran.status, 1);
    untouched(&sandbox);
}

/// Whether the tests run as root, for whom a read-only folder is writable.
fn is_root_user() -> bool {
    rustix::process::geteuid().is_root()
}

fn folder_sentence(sandbox: &Sandbox) -> String {
    format!(
        "notes could not use {}, where it keeps Sigstore's trust root. Free space there, check its permissions, or remove it, then run self-update again.",
        trust_root_folder(sandbox).display()
    )
}

#[tokio::test]
async fn a_file_in_place_of_the_trust_root_folder_fails_with_the_folder_sentence() {
    let sandbox = sandbox();
    fs::create_dir_all(&sandbox.cache).unwrap();
    fs::write(trust_root_folder(&sandbox), "not a folder").unwrap();
    let scenario = Scenario {
        tmpdir: Some("/tmp".into()),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(lines(&ran.stderr), [folder_sentence(&sandbox)]);
    assert_eq!(ran.status, 1);
    untouched(&sandbox);
}

#[tokio::test]
async fn a_trust_root_folder_that_cannot_be_written_fails_with_the_folder_sentence() {
    if is_root_user() {
        return;
    }
    let sandbox = sandbox();
    let folder = trust_root_folder(&sandbox);
    fs::create_dir_all(&folder).unwrap();
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
    let ran = run(
        &sandbox,
        &["self-update"],
        &Scenario::attested(cargo_dist()),
    )
    .await;
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(lines(&ran.stderr), [folder_sentence(&sandbox)]);
    assert_eq!(ran.status, 1);
}

#[tokio::test]
async fn a_cached_file_that_cannot_be_replaced_fails_with_the_folder_sentence() {
    // Beyond the reference's two folder cases: the repository's own folder is read-only, so the
    // seed's write over the cached trusted root fails.
    if is_root_user() {
        return;
    }
    let sandbox = sandbox();
    let targets = trust_root_folder(&sandbox).join("tuf-repo-cdn.sigstore.dev/targets");
    fs::create_dir_all(&targets).unwrap();
    fs::set_permissions(&targets, fs::Permissions::from_mode(0o555)).unwrap();
    let ran = run(
        &sandbox,
        &["self-update"],
        &Scenario::attested(cargo_dist()),
    )
    .await;
    fs::set_permissions(&targets, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(lines(&ran.stderr), [folder_sentence(&sandbox)]);
    assert_eq!(ran.status, 1);
    untouched(&sandbox);
}

#[tokio::test]
async fn an_attestation_that_names_the_baked_repository_passes_after_github_redirects_it_to_a_new_name()
 {
    // The binary bakes axodotdev/cargo-dist, which the fake GitHub now serves as axodotdev/dist.
    let sandbox = sandbox();
    let moved = Recorded {
        repository: "axodotdev/dist".to_owned(),
        ..cargo_dist()
    };
    let scenario = Scenario {
        api: Some(ApiAnswer::ok(list_of("cargo-dist").0)),
        baked: Some(cargo_dist().repository),
        bundles: Some(recorded_bundles(&["cargo-dist"])),
        ..Scenario::attested(moved)
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert!(
        ran.requests
            .contains(&api_url("axodotdev/dist", &cargo_dist().digest))
    );
    assert_eq!(
        fs::read_to_string(&sandbox.binary).unwrap(),
        cargo_dist_asset()
    );
}

#[tokio::test]
async fn an_attestation_that_names_the_new_name_passes_after_github_redirects_the_baked_repository()
{
    let sandbox = sandbox();
    let scenario = Scenario {
        baked: Some("axodotdev/old-dist".to_owned()),
        ..Scenario::attested(cargo_dist())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0, "{}", ran.stderr);
    assert!(
        ran.requests
            .contains(&api_url(&cargo_dist().repository, &cargo_dist().digest))
    );
}

fn unresolvable_cache() -> Scenario {
    Scenario {
        env: vec![("XDG_CACHE_HOME".to_owned(), String::new())],
        home: Some("relative/home".into()),
        ..Scenario::attested(cargo_dist())
    }
}

#[tokio::test]
async fn check_makes_no_attestation_request_and_still_reports_when_the_cache_directory_cannot_be_resolved()
 {
    let sandbox = sandbox();
    let ran = run(&sandbox, &["self-update", "--check"], &unresolvable_cache()).await;
    assert_eq!(
        lines(&ran.stderr),
        ["notes can update from 0.0.1 to 0.34.0 on the stable channel."]
    );
    assert_eq!(ran.status, 0);
    assert!(!ran.requests.iter().any(|url| {
        !url.starts_with("https://github.com/")
            && !url.starts_with("https://release-assets.example/")
    }));
}

#[tokio::test]
async fn a_run_that_would_replace_refuses_before_any_request_when_the_cache_directory_cannot_be_resolved()
 {
    let sandbox = sandbox();
    let ran = run(&sandbox, &["self-update"], &unresolvable_cache()).await;
    assert_eq!(
        lines(&ran.stderr),
        [
            "notes cannot find its cache directory, where it keeps Sigstore's trust root, because HOME is not an absolute path. Set HOME to an absolute path, then run self-update again."
        ]
    );
    assert_eq!(ran.status, 1);
    assert!(ran.requests.is_empty());
}

#[tokio::test]
async fn without_the_setting_a_run_makes_the_requests_it_made_before() {
    let sandbox = sandbox();
    let release = cargo_dist();
    let scenario = Scenario {
        workflow: None,
        ..Scenario::attested(release.clone())
    };
    let ran = run(&sandbox, &["self-update"], &scenario).await;
    assert_eq!(ran.status, 0);
    let github = format!("https://github.com/{}", release.repository);
    let assets = "https://release-assets.example";
    assert_eq!(
        ran.requests,
        [
            format!("{github}/releases/latest"),
            format!("{github}/releases/download/v0.34.0/SHA256SUMS"),
            format!("{assets}/v0.34.0/SHA256SUMS"),
            format!("{github}/releases/download/v0.34.0/{}", release.asset),
            format!("{assets}/v0.34.0/{}", release.asset),
        ]
    );
    assert_eq!(
        lines(&ran.stderr),
        [
            format!("Downloading {}.", named(&release)),
            "Updated notes from 0.0.1 to 0.34.0.".to_owned(),
        ]
    );
}

#[test]
fn an_attestation_workflow_that_is_not_a_workflow_file_panics_with_its_rule() {
    for workflow in [
        ".github/workflows/ci/release.yml",
        "release.yml",
        ".github/workflows/release.json",
    ] {
        let panic = std::panic::catch_unwind(|| {
            let _ = loomcli_plugins::self_update::self_update().attestation(workflow);
        })
        .unwrap_err();
        let text = panic.downcast_ref::<String>().cloned().unwrap_or_default();
        assert!(
            text.contains("@loomcli/plugins/self-update/attestation-workflow"),
            "{workflow}: {text}"
        );
        assert!(
            text.contains(
                "Plugin \"@loomcli/plugins/self-update\" setting \"attestation.workflow\" is not a workflow file in .github/workflows."
            ),
            "{workflow}: {text}"
        );
        assert!(
            text.contains(
                "Name the workflow file that runs the attestation job, such as .github/workflows/release.yml."
            ),
            "{workflow}: {text}"
        );
    }
    let _ =
        loomcli_plugins::self_update::self_update().attestation(".github/workflows/release.yml");
}

/// Flips the low bit of a base64 value's last byte.
fn flip_last_bit(text: &str) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bits = 0u32;
    let mut count = 0;
    let mut bytes = Vec::new();
    for byte in text.bytes().filter(|byte| *byte != b'=') {
        bits = (bits << 6) | ALPHABET.iter().position(|c| *c == byte).unwrap() as u32;
        count += 6;
        if count >= 8 {
            count -= 8;
            bytes.push((bits >> count) as u8);
        }
    }
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().fold(0u32, |n, b| (n << 8) | u32::from(*b)) << (8 * (3 - chunk.len()));
        for i in 0..=chunk.len() {
            out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
        out.push_str(&"=".repeat(3 - chunk.len()));
    }
    out
}

#[tokio::test]
async fn an_application_with_a_tag_prefix_fails_the_release_step_for_an_attestation_of_the_bare_tag()
 {
    let release = cargo_dist();
    let scenario = Scenario {
        tag_prefix: Some("sync/".to_owned()),
        ..Scenario::attested(release.clone())
    };
    let (ran, outcome) = refuse(&scenario).await;
    let named = format!(
        "{} from sync/v{} of {}",
        release.asset, release.version, release.repository
    );
    assert_eq!(
        outcome,
        refused(&format!(
            "The attestation of {named} comes from a run that was not on tag sync/v{}. Tell its maintainers to attest from the tag, and {ANOTHER_VERSION}",
            release.version
        ))
    );
    // The release under the prefix supplied the digest the attestation was listed for.
    let github = format!("https://github.com/{}", release.repository);
    assert_eq!(
        ran.requests[..3],
        [
            format!("{github}/releases/latest"),
            format!(
                "{github}/releases/download/sync/v{}/SHA256SUMS",
                release.version
            ),
            format!(
                "https://release-assets.example/sync/v{}/SHA256SUMS",
                release.version
            ),
        ]
    );
}
