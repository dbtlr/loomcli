//! The verifier's checks over the recorded bundles: the port of
//! `self-update-attestation-verifier.test.ts`, which pins the policy to every one of Sigstore's
//! checks, and the evidence of the LM-658 spike, which shows each check holding on the recorded
//! attestations and failing on a bundle or trust root changed to break it.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use serde_json::{Value, json};
use sigstore_trust_root::TrustedRoot;
use sigstore_types::{Bundle, Sha256Hash};
use sigstore_verify::{CertificateError, CertificatePolicy, Error, VerificationResult, Verifier};

use super::snappy::{Decoded, decode_block};
use super::{Fault, Step, further, policy, repeated_evidence, self_binding};

const SEED_TRUSTED_ROOT: &str = include_str!("seed/trusted_root.json");

fn recorded(name: &str) -> &'static [u8] {
    match name {
        "cargo-dist" => {
            include_bytes!("../../../tests/fixtures/attestation/cargo-dist.bundle.snappy")
        }
        "aqua" => include_bytes!("../../../tests/fixtures/attestation/aqua.bundle.snappy"),
        "prek" => include_bytes!("../../../tests/fixtures/attestation/prek.bundle.snappy"),
        other => panic!("no recording named {other}"),
    }
}

fn bundle_value(name: &str) -> Value {
    let Decoded::Bytes(json) = decode_block(recorded(name)) else {
        panic!("the {name} bundle does not decode");
    };
    serde_json::from_slice(&json).unwrap()
}

fn trust_root_value() -> Value {
    serde_json::from_str(SEED_TRUSTED_ROOT).unwrap()
}

fn verify(bundle: &Value, root: &Value) -> Result<VerificationResult, Error> {
    let bundle = Bundle::from_json(&bundle.to_string()).unwrap();
    let root = TrustedRoot::from_json(&root.to_string()).unwrap();
    Verifier::new(&root)?.verify(self_binding(&bundle), &bundle, &policy())
}

const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_decode(text: &str) -> Vec<u8> {
    let mut bits = 0u32;
    let mut count = 0;
    let mut out = Vec::new();
    for byte in text.bytes().filter(|byte| *byte != b'=') {
        let value = ALPHABET.iter().position(|c| *c == byte).unwrap() as u32;
        bits = (bits << 6) | value;
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    out
}

fn base64_encode(bytes: &[u8]) -> String {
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

fn flip_last_bit(text: &str) -> String {
    let mut bytes = base64_decode(text);
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    base64_encode(&bytes)
}

#[test]
fn an_attested_update_verifies_with_every_one_of_sigstores_checks() {
    // The port of the verifier case: sigstore-js's `Verifier` built from the trust material alone
    // requires one log entry, one certificate timestamp, and one verified timestamp. The policy
    // skips nothing and constrains no identity, which Loom's own checks decide.
    let policy = policy();
    assert!(policy.verifies_tlog());
    assert!(matches!(
        policy.certificate(),
        CertificatePolicy::Verify {
            verify_sct: true,
            ..
        }
    ));
    assert!(policy.identity().is_none());
    assert!(policy.issuer().is_none());
}

#[test]
fn each_recording_verifies_in_full_at_its_signed_entry_timestamp() {
    for name in ["cargo-dist", "aqua", "prek"] {
        let bundle = bundle_value(name);
        let result = verify(&bundle, &trust_root_value()).unwrap_or_else(|e| panic!("{name}: {e}"));
        let integrated: i64 = bundle["verificationMaterial"]["tlogEntries"][0]["integratedTime"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        let time = jiff1::Timestamp::from_second(integrated).unwrap();
        assert!(result.certificate_verified(), "{name}");
        assert!(result.sct_verified(), "{name}");
        assert!(result.tlog_verified(), "{name}");
        assert_eq!(result.verified_timestamps(), &[time], "{name}");
    }
}

#[test]
fn the_binding_is_the_statements_own_first_sha256_subject() {
    let bundle = Bundle::from_json(&bundle_value("cargo-dist").to_string()).unwrap();
    assert_eq!(
        self_binding(&bundle),
        // CHANGELOG.md, the statement's first subject.
        Sha256Hash::from_hex("526f65d699f34306fe29fcf8f33953ffffe158485165897d337838b08af84187")
            .unwrap()
    );
}

#[test]
fn a_tampered_payload_or_signature_fails_the_dsse_signature() {
    let mut payload = bundle_value("cargo-dist");
    let text = String::from_utf8(base64_decode(
        payload["dsseEnvelope"]["payload"].as_str().unwrap(),
    ))
    .unwrap()
    .replace("cargo-dist-aarch64", "cargo-dist-x86_64x");
    payload["dsseEnvelope"]["payload"] = Value::String(base64_encode(text.as_bytes()));
    let error = verify(&payload, &trust_root_value()).unwrap_err();
    assert!(matches!(error, Error::SignatureInvalid { .. }), "{error:?}");

    let mut signature = bundle_value("cargo-dist");
    let sig = &mut signature["dsseEnvelope"]["signatures"][0]["sig"];
    *sig = Value::String(flip_last_bit(sig.as_str().unwrap()));
    let error = verify(&signature, &trust_root_value()).unwrap_err();
    assert!(matches!(error, Error::SignatureInvalid { .. }), "{error:?}");
}

#[test]
fn a_certificate_of_another_chain_fails() {
    let github: Value =
        serde_json::from_str(sigstore_trust_root::SIGSTORE_GITHUB_TRUSTED_ROOT).unwrap();
    let mut root = trust_root_value();
    root["certificateAuthorities"] = github["certificateAuthorities"].clone();
    let error = verify(&bundle_value("cargo-dist"), &root).unwrap_err();
    assert!(
        matches!(error, Error::Certificate(CertificateError::ChainInvalid(_))),
        "{error:?}"
    );
}

#[test]
fn a_signing_time_outside_a_window_fails() {
    // Every Fulcio authority's window ends before the signing time.
    let mut root = trust_root_value();
    for authority in root["certificateAuthorities"].as_array_mut().unwrap() {
        authority["validFor"] =
            json!({ "start": "2020-01-01T00:00:00Z", "end": "2021-01-01T00:00:00Z" });
    }
    let error = verify(&bundle_value("cargo-dist"), &root).unwrap_err();
    assert!(
        matches!(
            error,
            Error::Certificate(CertificateError::NoValidAuthority { .. })
        ),
        "{error:?}"
    );
    // prek's leaf, issued 2026-11-16, in cargo-dist's bundle, signed 2026-11-02: the SET covers
    // the entry, not the certificate, so the authenticated time is before the leaf was valid.
    let mut bundle = bundle_value("cargo-dist");
    bundle["verificationMaterial"]["certificate"] =
        bundle_value("prek")["verificationMaterial"]["certificate"].clone();
    let error = verify(&bundle, &trust_root_value()).unwrap_err();
    assert!(
        matches!(
            error,
            Error::Certificate(CertificateError::NotYetValid { .. })
        ),
        "{error:?}"
    );
    // A backdated integrated time breaks its signed entry timestamp.
    let mut backdated = bundle_value("cargo-dist");
    let entry = &mut backdated["verificationMaterial"]["tlogEntries"][0];
    let time: i64 = entry["integratedTime"].as_str().unwrap().parse().unwrap();
    entry["integratedTime"] = Value::String((time - 3600).to_string());
    let error = verify(&backdated, &trust_root_value()).unwrap_err();
    assert!(matches!(error, Error::TransparencyLog(_)), "{error:?}");
}

#[test]
fn an_sct_or_entry_of_no_trusted_log_fails() {
    let mut ct = trust_root_value();
    for (i, log) in ct["ctlogs"].as_array_mut().unwrap().iter_mut().enumerate() {
        log["logId"]["keyId"] = Value::String(base64_encode(&[i as u8; 32]));
    }
    let error = verify(&bundle_value("cargo-dist"), &ct).unwrap_err();
    assert!(matches!(error, Error::Certificate(_)), "{error:?}");

    let mut rekor = trust_root_value();
    for (i, log) in rekor["tlogs"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .enumerate()
    {
        log["logId"]["keyId"] = Value::String(base64_encode(&[100 + i as u8; 32]));
    }
    let error = verify(&bundle_value("cargo-dist"), &rekor).unwrap_err();
    assert!(matches!(error, Error::TransparencyLog(_)), "{error:?}");
}

#[test]
fn a_tampered_inclusion_proof_fails() {
    let mut bundle = bundle_value("cargo-dist");
    let hashes = &mut bundle["verificationMaterial"]["tlogEntries"][0]["inclusionProof"]["hashes"];
    hashes[0] = Value::String(flip_last_bit(hashes[0].as_str().unwrap()));
    let error = verify(&bundle, &trust_root_value()).unwrap_err();
    assert!(matches!(error, Error::TransparencyLog(_)), "{error:?}");
}

#[test]
fn with_no_signed_entry_timestamp_there_is_no_verified_time() {
    let mut bundle = bundle_value("cargo-dist");
    bundle["verificationMaterial"]["tlogEntries"][0]
        .as_object_mut()
        .unwrap()
        .remove("inclusionPromise");
    let error = verify(&bundle, &trust_root_value()).unwrap_err();
    assert!(matches!(error, Error::Timestamp(_)), "{error:?}");
}

#[test]
fn a_bundle_with_no_inclusion_proof_does_not_read() {
    // Checked when the bundle is read, as sigstore-js's `bundleFromJSON` checks it.
    let mut bundle = bundle_value("cargo-dist");
    bundle["verificationMaterial"]["tlogEntries"][0]
        .as_object_mut()
        .unwrap()
        .remove("inclusionProof");
    let parsed = Bundle::from_json(&bundle.to_string()).unwrap();
    assert!(sigstore_bundle::validate_bundle(&parsed).is_err());
}

#[test]
fn a_workflow_is_a_file_in_github_workflows() {
    for workflow in [
        ".github/workflows/release.yml",
        ".github/workflows/release.yaml",
    ] {
        assert!(super::is_workflow_path(workflow), "{workflow}");
    }
    for workflow in [
        ".github/workflows/ci/release.yml",
        "release.yml",
        ".github/workflows/release.json",
        ".github/workflows/.yml",
        "./.github/workflows/release.yml",
    ] {
        assert!(!super::is_workflow_path(workflow), "{workflow}");
    }
}

#[test]
fn the_first_of_the_faults_that_got_furthest_wins_a_tie() {
    let fault = |step, beneath: &str| {
        Fault::at(step, super::messages::not_verified("asset", "1.0.0", "o/r")).because(beneath)
    };
    let beneath = |fault: Fault| fault.beneath.unwrap();
    assert_eq!(
        beneath(further(
            Some(fault(Step::Verifies, "first")),
            fault(Step::Verifies, "second")
        )),
        "first"
    );
    assert_eq!(
        beneath(further(
            Some(fault(Step::Reads, "first")),
            fault(Step::Verifies, "second")
        )),
        "second"
    );
    assert_eq!(
        beneath(further(
            Some(fault(Step::OnTag, "first")),
            fault(Step::Verifies, "second")
        )),
        "first"
    );
    assert_eq!(beneath(further(None, fault(Step::Reads, "only"))), "only");
}

/// The evidence a bundle repeats, after `change`.
fn repeated(change: impl FnOnce(&mut Value)) -> Option<&'static str> {
    let mut bundle = bundle_value("cargo-dist");
    change(&mut bundle);
    repeated_evidence(&Bundle::from_json(&bundle.to_string()).unwrap())
}

/// Adds a copy of the bundle's first log entry, changed by `change`.
fn copy_entry(bundle: &mut Value, change: impl FnOnce(&mut Value)) {
    let entries = bundle["verificationMaterial"]["tlogEntries"]
        .as_array_mut()
        .unwrap();
    let mut copy = entries[0].clone();
    change(&mut copy);
    entries.push(copy);
}

#[test]
fn a_bundle_that_repeats_its_evidence_is_refused_as_sigstore_js_refuses_it() {
    for name in ["cargo-dist", "aqua", "prek"] {
        let bundle = Bundle::from_json(&bundle_value(name).to_string()).unwrap();
        assert_eq!(repeated_evidence(&bundle), None, "{name}");
    }
    assert_eq!(
        repeated(|bundle| copy_entry(bundle, |_| {})),
        Some("duplicate timestamp")
    );
    assert_eq!(
        repeated(|bundle| copy_entry(bundle, |copy| {
            copy.as_object_mut().unwrap().remove("inclusionPromise");
        })),
        Some("duplicate tlog entry")
    );
    // Another integrated time is another timestamp, but the same entry.
    assert_eq!(
        repeated(|bundle| copy_entry(bundle, |copy| {
            copy["integratedTime"] = json!("1");
        })),
        Some("duplicate tlog entry")
    );
    // Another body under the same time is the same timestamp.
    assert_eq!(
        repeated(|bundle| copy_entry(bundle, |copy| {
            copy["canonicalizedBody"] = json!(base64_encode(b"{}"));
        })),
        Some("duplicate timestamp")
    );
    // Neither the time nor the body repeats.
    assert_eq!(
        repeated(|bundle| copy_entry(bundle, |copy| {
            copy["integratedTime"] = json!("1");
            copy["canonicalizedBody"] = json!(base64_encode(b"{}"));
        })),
        None
    );
    let tokens = |tokens: &[&str]| {
        let tokens: Vec<Value> = tokens
            .iter()
            .map(|token| json!({ "signedTimestamp": token }))
            .collect();
        move |bundle: &mut Value| {
            bundle["verificationMaterial"]["timestampVerificationData"] =
                json!({ "rfc3161Timestamps": tokens });
        }
    };
    assert_eq!(repeated(tokens(&["AAEC", "AAED"])), None);
    assert_eq!(
        repeated(tokens(&["AAEC", "AAED", "AAEC"])),
        Some("duplicate timestamp")
    );
}
