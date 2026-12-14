//! The checks an attestation passes once Sigstore's checks hold, under ADR-0212: the signing
//! identity, the release, and the statement. Each reads plain facts, so a test can state them.
//! They are Loom's own policy: the verifier runs with no identity constraint, and these decide
//! whose attestation it is.

use serde_json::Value;

/// The issuer every GitHub Actions run's certificate names.
const GITHUB_ACTIONS_ISSUER: &str = "https://token.actions.githubusercontent.com";

/// Where a repository's URI and a workflow's subject alternative name start.
const GITHUB_PREFIX: &str = "https://github.com/";

/// The statement an attestation of a release asset makes.
const IN_TOTO_PAYLOAD_TYPE: &str = "application/vnd.in-toto+json";
const STATEMENT_TYPE: &str = "https://in-toto.io/Statement/v1";
const PROVENANCE_TYPE: &str = "https://slsa.dev/provenance/v1";

/// The signer's identity, as the verified leaf certificate claims it: the OIDC issuer, the subject
/// alternative name, and Fulcio's Source Repository URI (`1.3.6.1.4.1.57264.1.12`) and Source
/// Repository Ref (`1.3.6.1.4.1.57264.1.14`), each decoded from a whole DER `UTF8String`, or `None`
/// when the certificate holds no such value.
#[derive(Clone, Debug, Default)]
pub(crate) struct SignerIdentity {
    pub(crate) issuer: Option<String>,
    pub(crate) subject_alternative_name: Option<String>,
    pub(crate) source_repository_uri: Option<String>,
    pub(crate) source_repository_ref: Option<String>,
}

/// What the identity and release checks compare against.
#[derive(Clone, Debug)]
pub(crate) struct Expected {
    /// The repositories the signer may name: the baked one and the one a redirect resolved.
    pub(crate) repositories: Vec<String>,
    /// The pinned workflow's path.
    pub(crate) workflow: String,
    /// The tag of the release being installed, `<tagPrefix>v<version>`.
    pub(crate) tag: String,
}

/// What follows `repository` in `text`, when `text` is the GitHub prefix and then that repository,
/// whose owner and name compare without regard to case, and `None` otherwise.
fn after_repository<'a>(text: &'a str, repository: &str) -> Option<&'a str> {
    let rest = text.strip_prefix(GITHUB_PREFIX)?;
    let named = rest.get(..repository.len())?;
    // `get` answered, so `repository.len()` is a character boundary of `rest`.
    (named.to_lowercase() == repository.to_lowercase()).then(|| &rest[repository.len()..])
}

/// Whether the subject alternative name is the pinned workflow in one of the repositories, at any
/// ref.
fn is_pinned_workflow(name: &str, expected: &Expected) -> bool {
    let workflow = format!("/{}@", expected.workflow);
    expected.repositories.iter().any(|repository| {
        after_repository(name, repository).is_some_and(|rest| rest.starts_with(&workflow))
    })
}

/// Whether the Source Repository URI names one of the repositories, and nothing more.
fn is_repository(uri: &str, expected: &Expected) -> bool {
    expected
        .repositories
        .iter()
        .any(|repository| after_repository(uri, repository) == Some(""))
}

/// Whether the signer is a GitHub Actions run of the pinned workflow in the application's
/// repository.
pub(crate) fn is_pinned_signer(identity: &SignerIdentity, expected: &Expected) -> bool {
    identity.issuer.as_deref() == Some(GITHUB_ACTIONS_ISSUER)
        && identity
            .subject_alternative_name
            .as_deref()
            .is_some_and(|name| is_pinned_workflow(name, expected))
        && identity
            .source_repository_uri
            .as_deref()
            .is_some_and(|uri| is_repository(uri, expected))
}

/// Whether the run that signed was on the release's own tag, its prefix included.
pub(crate) fn is_release_run(identity: &SignerIdentity, expected: &Expected) -> bool {
    identity.source_repository_ref.as_deref() == Some(&format!("refs/tags/{}", expected.tag))
}

/// Whether one subject of the statement has both the asset's name and its SHA-256 digest, the
/// digest compared without regard to case.
fn names_asset(subjects: &Value, asset: &str, digest: &str) -> bool {
    subjects.as_array().is_some_and(|subjects| {
        subjects.iter().any(|subject| {
            subject.get("name").and_then(Value::as_str) == Some(asset)
                && subject
                    .get("digest")
                    .and_then(|digest| digest.get("sha256"))
                    .and_then(Value::as_str)
                    .is_some_and(|sha256| sha256.eq_ignore_ascii_case(digest))
        })
    })
}

/// Whether the envelope holds an in-toto SLSA provenance statement that names the asset with its
/// digest. This is the check that binds the attestation to the asset: Sigstore's own binding is
/// given the statement's own subject, so nothing else compares the asset's name or digest.
pub(crate) fn is_asset_statement(
    payload_type: &str,
    payload: &[u8],
    asset: &str,
    digest: &str,
) -> bool {
    if payload_type != IN_TOTO_PAYLOAD_TYPE {
        return false;
    }
    let Ok(statement) = serde_json::from_slice::<Value>(payload) else {
        return false;
    };
    statement.get("_type").and_then(Value::as_str) == Some(STATEMENT_TYPE)
        && statement.get("predicateType").and_then(Value::as_str) == Some(PROVENANCE_TYPE)
        && statement
            .get("subject")
            .is_some_and(|subjects| names_asset(subjects, asset, digest))
}

#[cfg(test)]
mod tests {
    //! Ports the identity, release, and statement cases of
    //! `self-update-attestation-parts.test.ts`.

    use serde_json::json;

    use super::*;

    fn signer() -> SignerIdentity {
        SignerIdentity {
            issuer: Some(GITHUB_ACTIONS_ISSUER.to_owned()),
            subject_alternative_name: Some(
                "https://github.com/acme/notes/.github/workflows/release.yml@refs/tags/v1.5.1"
                    .to_owned(),
            ),
            source_repository_uri: Some("https://github.com/acme/notes".to_owned()),
            source_repository_ref: Some("refs/tags/v1.5.1".to_owned()),
        }
    }

    fn expected() -> Expected {
        Expected {
            repositories: vec!["acme/notes".to_owned(), "acme/notes2".to_owned()],
            tag: "v1.5.1".to_owned(),
            workflow: ".github/workflows/release.yml".to_owned(),
        }
    }

    fn with_name(name: &str) -> SignerIdentity {
        SignerIdentity {
            subject_alternative_name: Some(name.to_owned()),
            ..signer()
        }
    }

    fn with_uri(uri: &str) -> SignerIdentity {
        SignerIdentity {
            source_repository_uri: Some(uri.to_owned()),
            ..signer()
        }
    }

    fn with_ref(reference: &str) -> SignerIdentity {
        SignerIdentity {
            source_repository_ref: Some(reference.to_owned()),
            ..signer()
        }
    }

    #[test]
    fn a_signer_of_the_pinned_workflow_in_either_repository_passes_owner_and_name_in_any_case() {
        assert!(is_pinned_signer(&signer(), &expected()));
        let other = SignerIdentity {
            subject_alternative_name: Some(
                "https://github.com/Acme/Notes2/.github/workflows/release.yml@refs/heads/main"
                    .to_owned(),
            ),
            source_repository_uri: Some("https://github.com/ACME/notes2".to_owned()),
            ..signer()
        };
        assert!(is_pinned_signer(&other, &expected()));
    }

    #[test]
    fn an_identity_that_is_not_the_pinned_signer_fails() {
        let cases = [
            (
                "another issuer",
                SignerIdentity {
                    issuer: Some("https://accounts.google.com".to_owned()),
                    ..signer()
                },
            ),
            (
                "no issuer",
                SignerIdentity {
                    issuer: None,
                    ..signer()
                },
            ),
            (
                "no subject alternative name",
                SignerIdentity {
                    subject_alternative_name: None,
                    ..signer()
                },
            ),
            (
                "another workflow",
                with_name(
                    "https://github.com/acme/notes/.github/workflows/ci.yml@refs/tags/v1.5.1",
                ),
            ),
            (
                "a workflow path with the pinned one as a prefix",
                with_name(
                    "https://github.com/acme/notes/.github/workflows/release.yml.bak@refs/tags/v1.5.1",
                ),
            ),
            (
                "a workflow path in another case",
                with_name(
                    "https://github.com/acme/notes/.github/workflows/Release.yml@refs/tags/v1.5.1",
                ),
            ),
            (
                "another repository",
                with_name(
                    "https://github.com/acme/notes3/.github/workflows/release.yml@refs/tags/v1.5.1",
                ),
            ),
            (
                "a Source Repository URI of another repository",
                with_uri("https://github.com/evil/notes"),
            ),
            (
                "a Source Repository URI with more after it",
                with_uri("https://github.com/acme/notes/x"),
            ),
            (
                // GitLab's URL prefix has the same length as GitHub's.
                "a Source Repository URI on another host",
                with_uri("https://gitlab.com/acme/notes"),
            ),
            (
                "a workflow of another host with the repository and the pinned path",
                with_name(
                    "https://gitlab.com/acme/notes/.github/workflows/release.yml@refs/tags/v1.5.1",
                ),
            ),
            (
                // A value that is not a whole DER UTF8String reads as no value.
                "no Source Repository URI",
                SignerIdentity {
                    source_repository_uri: None,
                    ..signer()
                },
            ),
            (
                "a repository name cut inside a character",
                with_uri("https://github.com/acme/note\u{e9}"),
            ),
        ];
        for (case, identity) in cases {
            assert!(!is_pinned_signer(&identity, &expected()), "{case}");
        }
    }

    #[test]
    fn the_run_must_be_on_the_release_tag() {
        assert!(is_release_run(&signer(), &expected()));
        for reference in [
            "refs/tags/v1.5.0",
            "refs/heads/main",
            "refs/tags/1.5.1",
            // A tag that only starts with the release's tag is another release.
            "refs/tags/v1.5.10",
            "refs/tags/v1.5.1-rc.1",
        ] {
            assert!(
                !is_release_run(&with_ref(reference), &expected()),
                "{reference}"
            );
        }
        let none = SignerIdentity {
            source_repository_ref: None,
            ..signer()
        };
        assert!(!is_release_run(&none, &expected()));
    }

    #[test]
    fn a_release_run_of_a_prefixed_tag_is_on_that_tag_and_prefix_alone() {
        let prefixed = Expected {
            repositories: vec!["acme/tools".to_owned()],
            tag: "sync/v1.5.1".to_owned(),
            workflow: ".github/workflows/release.yml".to_owned(),
        };
        assert!(is_release_run(
            &with_ref("refs/tags/sync/v1.5.1"),
            &prefixed
        ));
        for reference in ["refs/tags/v1.5.1", "refs/tags/notes/v1.5.1"] {
            assert!(
                !is_release_run(&with_ref(reference), &prefixed),
                "{reference}"
            );
        }
    }

    const DIGEST: &str = "abababababababababababababababababababababababababababababababab";

    fn statement(overrides: &Value) -> Vec<u8> {
        let mut statement = json!({
            "_type": "https://in-toto.io/Statement/v1",
            "predicateType": "https://slsa.dev/provenance/v1",
            "subject": [{ "digest": { "sha256": DIGEST }, "name": "notes-linux-x64" }],
        });
        if let (Some(target), Some(changes)) = (statement.as_object_mut(), overrides.as_object()) {
            for (key, value) in changes {
                target.insert(key.clone(), value.clone());
            }
        }
        statement.to_string().into_bytes()
    }

    #[test]
    fn a_statement_that_names_the_asset_with_its_digest_passes_the_digest_in_any_case() {
        let passes = |payload: &[u8], digest: &str| {
            is_asset_statement(IN_TOTO_PAYLOAD_TYPE, payload, "notes-linux-x64", digest)
        };
        assert!(passes(&statement(&json!({})), DIGEST));
        assert!(passes(&statement(&json!({})), &DIGEST.to_uppercase()));
        let two = statement(&json!({ "subject": [
            { "digest": { "sha256": "00".repeat(32) }, "name": "notes-darwin-arm64" },
            { "digest": { "sha256": DIGEST }, "name": "notes-linux-x64" },
        ]}));
        assert!(passes(&two, DIGEST));
    }

    #[test]
    fn a_statement_that_does_not_name_the_asset_with_its_digest_fails() {
        let in_toto = IN_TOTO_PAYLOAD_TYPE;
        let cases: [(&str, &str, Vec<u8>); 10] = [
            (
                "another payload type",
                "application/json",
                statement(&json!({})),
            ),
            (
                "another statement type",
                in_toto,
                statement(&json!({ "_type": "https://in-toto.io/Statement/v0.1" })),
            ),
            (
                "another predicate type",
                in_toto,
                statement(&json!({ "predicateType": "https://spdx.dev/Document/v2.3" })),
            ),
            (
                "the name and the digest in two subjects",
                in_toto,
                statement(&json!({ "subject": [
                    { "digest": { "sha256": DIGEST }, "name": "other" },
                    { "digest": { "sha256": "00".repeat(32) }, "name": "notes-linux-x64" },
                ]})),
            ),
            (
                "the asset's digest under another algorithm",
                in_toto,
                statement(&json!({ "subject": [
                    { "digest": { "sha512": DIGEST }, "name": "notes-linux-x64" },
                ]})),
            ),
            ("no subject", in_toto, statement(&json!({ "subject": [] }))),
            (
                "a subject list that is not a list",
                in_toto,
                statement(&json!({ "subject": "notes-linux-x64" })),
            ),
            ("a payload that is not JSON", in_toto, b"{".to_vec()),
            // The two the brief names: a bundle for another asset, and one for another digest.
            (
                "a statement for another asset",
                in_toto,
                statement(&json!({ "subject": [
                    { "digest": { "sha256": DIGEST }, "name": "notes-darwin-arm64" },
                ]})),
            ),
            (
                "a statement for another digest",
                in_toto,
                statement(&json!({ "subject": [
                    { "digest": { "sha256": "cd".repeat(32) }, "name": "notes-linux-x64" },
                ]})),
            ),
        ];
        for (case, payload_type, payload) in cases {
            assert!(
                !is_asset_statement(payload_type, &payload, "notes-linux-x64", DIGEST),
                "{case}"
            );
        }
    }
}
