//! Self-update's attestation, under ADR-0212: before it downloads the asset, the Command verifies a
//! GitHub artifact attestation of the digest `SHA256SUMS` lists, signed by the pinned workflow on
//! the release's tag, and never falls back to the digest alone.
//!
//! The Command lists the digest's provenance attestations through GitHub's API, brings Sigstore's
//! trust root current through TUF in the application's cache directory, then checks each listed
//! attestation in GitHub's order and stops at the first that passes:
//!
//! 1. its bundle reads: inline, or from its HTTPS `bundle_url` as a Snappy block of at most 1 MiB;
//! 2. Sigstore's checks hold, through `sigstore-verify` with every check on: a certificate that
//!    chains to a Fulcio authority at the signing time, its signed certificate timestamp, a
//!    Rekor entry whose inclusion proof and signed entry timestamp verify, a verified timestamp,
//!    and the DSSE signature;
//! 3. the certificate names GitHub Actions' issuer, the pinned workflow in the application's
//!    repository, and that repository as its Source Repository URI;
//! 4. its Source Repository Ref is `refs/tags/v<version>`;
//! 5. its in-toto statement is SLSA provenance v1 with a subject that has the asset's name and
//!    the digest `SHA256SUMS` lists.
//!
//! When none passes, the run fails with the fault of the one that got furthest. Steps 3 to 5 are
//! Loom's own policy.

mod checks;
mod listing;
pub(crate) mod messages;
mod snappy;
mod trust_root;
mod wording;

use std::path::PathBuf;

use loomcli_core::{
    DeclarationError, DiagnosticParts, DiagnosticRule, Error, FailureFacts, FatalError, Finding,
    Host, Literal, LogFields, Phrase, diagnostic_rule,
};
use serde_json::Value;
use sigstore_types::{Bundle, Sha256Hash, SignatureContent};
use sigstore_verify::{VerificationPolicy, VerificationResult, Verifier};
use url::Url;

use self::checks::{
    Expected, SignerIdentity, is_asset_statement, is_pinned_signer, is_release_run,
};
use self::listing::{Listed, list_attestations};
use self::snappy::{Decoded, decode_block};
use self::trust_root::{TrustRootCall, current_trusted_root};
use super::request::{Client, RequestError, Sending, Stop};
use crate::PACKAGE_NAME;

/// The most bytes the plugin reads of a bundle's body: a Snappy block of the 1 MiB a bundle may
/// declare, with the format's worst-case growth, is under 2 MiB.
const BUNDLE_MAX_LENGTH: u64 = 2 * 1_048_576;

/// `@loomcli/plugins/self-update/attestation-workflow`.
const WORKFLOW_RULE: DiagnosticRule = diagnostic_rule(
    "@loomcli/plugins/self-update/attestation-workflow",
    "Invalid attestation workflow",
    "GitHub runs workflows only from .github/workflows, and the signing identity of an attestation names the workflow file that ran the job, so workflow is .github/workflows/ followed by a file name that holds no / and ends in .yml or .yaml.",
);

/// The attestation self-update verifies: the workflow that signs the release's provenance.
#[derive(Clone, Debug)]
pub(crate) struct Attestation {
    pub(crate) workflow: String,
}

/// Whether `workflow` is a workflow file's path in `.github/workflows`: a file name with no `/`
/// that ends in `.yml` or `.yaml`.
fn is_workflow_path(workflow: &str) -> bool {
    workflow
        .strip_prefix(".github/workflows/")
        .and_then(|file| {
            file.strip_suffix(".yml")
                .or_else(|| file.strip_suffix(".yaml"))
        })
        .is_some_and(|stem| !stem.is_empty() && !stem.contains('/'))
}

impl Attestation {
    /// The attestation of `workflow`, or the `attestation-workflow` diagnostic's panic.
    #[track_caller]
    pub(crate) fn new(workflow: &str) -> Self {
        if !is_workflow_path(workflow) {
            let fault = DeclarationError::new(
                WORKFLOW_RULE,
                DiagnosticParts::new(format!(
                    "Plugin \"{PACKAGE_NAME}/self-update\" setting \"attestation.workflow\" is not a workflow file in .github/workflows."
                ))
                .finding(
                    Finding::new(
                        "SelfUpdate::attestation",
                        vec![Literal::String(workflow.to_owned())],
                    )
                    .mark("0"),
                )
                .correction(
                    "Name the workflow file that runs the attestation job, such as .github/workflows/release.yml.",
                ),
            );
            panic!("{}", FailureFacts::message(&fault));
        }
        Self {
            workflow: workflow.to_owned(),
        }
    }
}

/// What verifying an attestation of the asset reads, once `SHA256SUMS` lists its digest.
pub(crate) struct Check<'a> {
    /// The application's name, as the graph holds it.
    pub(crate) name: &'a str,
    /// The running binary's version.
    pub(crate) running: &'a str,
    /// The run's host, whose release facts name the repository the binary bakes.
    pub(crate) host: &'a Host,
    /// The asset's name, as the release facts hold it.
    pub(crate) asset: &'a str,
    /// The repository the Command resolved, after any redirect.
    pub(crate) repository: &'a str,
    /// The version being installed, without its `v`.
    pub(crate) version: &'a str,
    /// The asset's SHA-256 digest that `SHA256SUMS` lists, in lowercase hexadecimal.
    pub(crate) digest: &'a str,
    /// The application's cache directory, which holds Sigstore's trust root.
    pub(crate) cache: PathBuf,
    /// The run's client.
    pub(crate) client: &'a Client,
}

impl Check<'_> {
    /// The run host's time, in seconds since the epoch.
    fn now_seconds(&self) -> f64 {
        self.host
            .now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0.0, |elapsed| elapsed.as_secs_f64())
    }
}

/// A sentence about the release, which every attestation sentence names as its asset, version,
/// and repository.
fn released(check: &Check<'_>, sentence: impl FnOnce(&str, &str, &str) -> Phrase) -> Phrase {
    sentence(check.asset, check.version, check.repository)
}

/// The cancellation's echo, once the run has been cancelled.
fn cancelled(signal: &loomcli_core::RunSignal) -> Stop {
    super::request::cancellation(signal)
}

/// How far an attestation got through the checks, in their order. A fault at a higher step went
/// further.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Step {
    Reads,
    Verifies,
    SignedByWorkflow,
    OnTag,
    NamesAsset,
}

/// Why one attestation did not pass: the step it failed at, its sentence, and the error beneath.
struct Fault {
    step: Step,
    sentence: Phrase,
    beneath: Option<String>,
}

impl Fault {
    fn at(step: Step, sentence: Phrase) -> Self {
        Self {
            step,
            sentence,
            beneath: None,
        }
    }

    fn because(self, beneath: impl std::fmt::Display) -> Self {
        Self {
            beneath: Some(beneath.to_string()),
            ..self
        }
    }

    fn into_error(self) -> Error {
        match self.beneath {
            Some(beneath) => {
                FatalError::with_cause(self.sentence, std::io::Error::other(beneath)).into()
            }
            None => FatalError::new(self.sentence).into(),
        }
    }
}

/// What checking every attestation reads beside the attestation itself.
struct Context<'a> {
    check: &'a Check<'a>,
    workflow: &'a str,
    verifier: Verifier,
}

impl Context<'_> {
    fn unreadable(&self) -> Fault {
        Fault::at(
            Step::Reads,
            released(self.check, |asset, version, repository| {
                messages::unreadable(asset, version, repository, self.check.name)
            }),
        )
    }
}

/// The verification policy: no identity constraint, since Loom's checks decide whose attestation
/// it is, and every one of Sigstore's checks on, which is what sigstore-js's `Verifier` built from
/// the trust material alone requires: the certificate chain and its SCT, the transparency log, and
/// a verified timestamp.
fn policy() -> VerificationPolicy {
    VerificationPolicy::any_identity()
}

/// Whether a listed URL is an absolute HTTPS URL.
fn https_url(value: Option<&Value>) -> Option<Url> {
    let url = Url::parse(value?.as_str()?).ok()?;
    (url.scheme() == "https").then_some(url)
}

/// The bytes at a bundle's URL, or the fault of a body past its bound, which the request carries
/// so the transport can stop reading once the body passes it. A request that fails fails
/// the run under the request rows, naming the URL without its query, which carries a signature;
/// a cancellation propagates as it is.
async fn bundle_bytes(url: &Url, context: &Context<'_>) -> Result<Result<Vec<u8>, Fault>, Stop> {
    let check = context.check;
    let fetched = check
        .client
        .fetch_bounded(
            url,
            &Sending {
                headers: Vec::new(),
                max_length: Some(BUNDLE_MAX_LENGTH),
            },
            BUNDLE_MAX_LENGTH,
        )
        .await;
    match fetched {
        Ok(Some(bytes)) => Ok(Ok(bytes)),
        Ok(None) => Ok(Err(context.unreadable())),
        Err(Stop::Request(failure)) => {
            let sentence = super::messages::request_failed(
                check.name,
                super::request::shown_address(url),
                failure.status(),
                None,
                matches!(failure, RequestError::Insecure { .. }),
                matches!(failure, RequestError::TooMany { .. }),
            );
            Err(Stop::Failed(
                match failure {
                    RequestError::NoResponse { cause, .. } => {
                        FatalError::with_cause(sentence, cause)
                    }
                    _ => FatalError::new(sentence),
                }
                .into(),
            ))
        }
        Err(stop) => Err(stop),
    }
}

/// The JSON a Snappy body decodes and parses to, or the fault of one that does not.
fn decoded_json(body: &[u8], context: &Context<'_>) -> Result<Value, Fault> {
    let Decoded::Bytes(decoded) = decode_block(body) else {
        return Err(context.unreadable());
    };
    serde_json::from_str(&String::from_utf8_lossy(&decoded))
        .map_err(|error| context.unreadable().because(error))
}

/// The bundle's JSON, inline or from its URL, or the fault of an attestation with neither.
async fn bundle_json(listed: &Listed, context: &Context<'_>) -> Result<Result<Value, Fault>, Stop> {
    if let Some(bundle) = listed
        .bundle
        .as_ref()
        .filter(|bundle| bundle.is_object() || bundle.is_array())
    {
        return Ok(Ok(bundle.clone()));
    }
    let Some(url) = https_url(listed.bundle_url.as_ref()) else {
        return Ok(Err(context.unreadable()));
    };
    Ok(match bundle_bytes(&url, context).await? {
        Ok(body) => decoded_json(&body, context),
        Err(fault) => Err(fault),
    })
}

/// The Sigstore bundle with a DSSE envelope the JSON parses as, or the fault of one that does not.
/// The bundle's structure is checked here by sigstore-rust's `validate_bundle`, which covers what
/// sigstore-js's `bundleFromJSON` checks, such as a v0.3 bundle's inclusion proof, and more of a
/// log entry besides, so some tampered entries do not read here where the reference's do.
fn dsse_bundle(json: &Value, context: &Context<'_>) -> Result<Bundle, Fault> {
    let bundle = Bundle::from_json(&json.to_string())
        .map_err(|error| context.unreadable().because(error))?;
    sigstore_bundle::validate_bundle(&bundle)
        .map_err(|error| context.unreadable().because(error))?;
    if !matches!(bundle.content, SignatureContent::DsseEnvelope(_)) {
        return Err(context.unreadable());
    }
    Ok(bundle)
}

/// The digest the verifier binds the statement to: its own first SHA-256 subject. Sigstore's
/// binding then always holds, and Loom's statement check, after the identity checks, compares the
/// asset's name and listed digest, in the reference's order of faults. A statement with no
/// SHA-256 subject binds nothing and fails Sigstore's checks.
fn self_binding(bundle: &Bundle) -> Sha256Hash {
    const UNBOUND: [u8; 32] = [0; 32];
    let SignatureContent::DsseEnvelope(envelope) = &bundle.content else {
        return Sha256Hash::new(UNBOUND);
    };
    serde_json::from_slice::<Value>(envelope.payload.as_bytes())
        .ok()
        .and_then(|statement| {
            statement
                .get("subject")?
                .as_array()?
                .iter()
                .find_map(|subject| {
                    subject
                        .get("digest")?
                        .get("sha256")?
                        .as_str()
                        .map(str::to_owned)
                })
        })
        .and_then(|hex| Sha256Hash::from_hex(&hex).ok())
        .unwrap_or_else(|| Sha256Hash::new(UNBOUND))
}

/// Why a bundle repeats evidence, as sigstore-js's `Verifier` refuses one so that a copy never
/// counts twice: two log entries with the same log and body, two signed entry timestamps with the
/// same log and time, or two RFC 3161 timestamps with the same bytes. sigstore-js compares RFC 3161
/// timestamps by signer serial number and signing time, which only a CMS parser reads, so a copy
/// re-encoded to other bytes is not caught here.
fn repeated_evidence(bundle: &Bundle) -> Option<&'static str> {
    let material = &bundle.verification_material;
    let entries = &material.tlog_entries;
    let repeats = |same: &dyn Fn(usize, usize) -> bool| {
        (0..entries.len()).any(|i| (i + 1..entries.len()).any(|j| same(i, j)))
    };
    if repeats(&|i, j| {
        entries[i].inclusion_promise.is_some()
            && entries[j].inclusion_promise.is_some()
            && entries[i].log_id == entries[j].log_id
            && entries[i].integrated_time == entries[j].integrated_time
    }) {
        return Some("duplicate timestamp");
    }
    let tokens = &material.timestamp_verification_data.rfc3161_timestamps;
    if (0..tokens.len()).any(|i| tokens[i + 1..].contains(&tokens[i])) {
        return Some("duplicate timestamp");
    }
    if repeats(&|i, j| {
        entries[i].log_id == entries[j].log_id
            && entries[i].canonicalized_body == entries[j].canonicalized_body
    }) {
        return Some("duplicate tlog entry");
    }
    None
}

/// The result Sigstore's checks return, or the fault of a bundle that fails them or repeats its
/// evidence.
fn verified(bundle: &Bundle, context: &Context<'_>) -> Result<VerificationResult, Fault> {
    let not_verified = || {
        Fault::at(
            Step::Verifies,
            released(context.check, |asset, version, repository| {
                messages::not_verified(asset, version, repository)
            }),
        )
    };
    if let Some(repeat) = repeated_evidence(bundle) {
        return Err(not_verified().because(repeat));
    }
    context
        .verifier
        .verify(self_binding(bundle), bundle, &policy())
        .map_err(|error| not_verified().because(error))
}

/// The signer's identity as the checks read it, from the verified certificate.
fn identity_of(result: &VerificationResult) -> SignerIdentity {
    let claims = result
        .certificate()
        .map(|certificate| &certificate.ci_claims);
    SignerIdentity {
        issuer: result.issuer().map(str::to_owned),
        subject_alternative_name: result.identity().map(|name| name.as_str().to_owned()),
        source_repository_uri: claims.and_then(|claims| claims.source_repository_uri.clone()),
        source_repository_ref: claims.and_then(|claims| claims.source_repository_ref.clone()),
    }
}

/// What the identity and release checks compare against: both repositories, the workflow, the
/// version.
fn expected_of(context: &Context<'_>) -> Expected {
    let check = context.check;
    let baked = check
        .host
        .release
        .release
        .as_ref()
        .map(|release| release.repository.clone());
    let mut repositories: Vec<String> = baked.into_iter().collect();
    repositories.push(check.repository.to_owned());
    Expected {
        repositories,
        workflow: context.workflow.to_owned(),
        version: check.version.to_owned(),
    }
}

/// The fault of a verified attestation that is not the release's, or `None` when every check
/// holds. The statement check always runs last; nothing passes without it.
fn release_fault(
    bundle: &Bundle,
    result: &VerificationResult,
    context: &Context<'_>,
) -> Option<Fault> {
    let check = context.check;
    let identity = identity_of(result);
    let expected = expected_of(context);
    if !is_pinned_signer(&identity, &expected) {
        return Some(Fault::at(
            Step::SignedByWorkflow,
            released(check, |asset, version, repository| {
                messages::other_signer(asset, version, repository, context.workflow)
            }),
        ));
    }
    if !is_release_run(&identity, &expected) {
        return Some(Fault::at(
            Step::OnTag,
            released(check, |asset, version, repository| {
                messages::other_ref(asset, version, repository)
            }),
        ));
    }
    let SignatureContent::DsseEnvelope(envelope) = &bundle.content else {
        return Some(Fault::at(
            Step::NamesAsset,
            released(check, |asset, version, repository| {
                messages::other_subject(asset, version, repository)
            }),
        ));
    };
    if is_asset_statement(
        &envelope.payload_type,
        envelope.payload.as_bytes(),
        check.asset,
        check.digest,
    ) {
        None
    } else {
        Some(Fault::at(
            Step::NamesAsset,
            released(check, |asset, version, repository| {
                messages::other_subject(asset, version, repository)
            }),
        ))
    }
}

/// The fault of one listed attestation, or `None` when it passes every check.
async fn attempt(listed: &Listed, context: &Context<'_>) -> Result<Option<Fault>, Stop> {
    let json = match bundle_json(listed, context).await? {
        Ok(json) => json,
        Err(fault) => return Ok(Some(fault)),
    };
    let bundle = match dsse_bundle(&json, context) {
        Ok(bundle) => bundle,
        Err(fault) => return Ok(Some(fault)),
    };
    Ok(match verified(&bundle, context) {
        Ok(result) => release_fault(&bundle, &result, context),
        Err(fault) => Some(fault),
    })
}

/// Checks each listed attestation in GitHub's order and stops at the first that passes, answering
/// `None`. When none passes, it answers the fault of the one that got furthest, the first of those
/// when several tie.
async fn furthest_fault(listed: &[Listed], context: &Context<'_>) -> Result<Option<Fault>, Stop> {
    let mut furthest: Option<Fault> = None;
    for entry in listed {
        let Some(fault) = attempt(entry, context).await? else {
            return Ok(None);
        };
        furthest = Some(further(furthest, fault));
    }
    Ok(Some(furthest.unwrap_or_else(|| context.unreadable())))
}

/// The fault that got further of `known` and `fault`, which came after it; `known` wins a tie.
fn further(known: Option<Fault>, fault: Fault) -> Fault {
    match known {
        Some(known) if fault.step <= known.step => known,
        _ => fault,
    }
}

/// Verifies an attestation of the asset under ADR-0212: lists the provenance attestations of the
/// digest, brings Sigstore's trust root current, then checks each in GitHub's order. When none
/// passes, the run fails with the furthest fault. Nothing falls back to the digest alone.
pub(crate) async fn verify_attestation(workflow: &str, check: &Check<'_>) -> Result<(), Stop> {
    let listed = list_attestations(check).await?;
    let root = current_trusted_root(&TrustRootCall {
        client: check.client,
        host: check.host,
        name: check.name,
        cache: &check.cache,
    })
    .await?;
    let verifier = Verifier::new(&root).map_err(|error| {
        let folder = trust_root::trust_root_folder(&check.cache);
        Stop::Failed(
            FatalError::with_cause(
                messages::trust_root_not_current(
                    check.name,
                    folder.to_string_lossy(),
                    check.host.tmpdir.to_string_lossy(),
                ),
                std::io::Error::other(error.to_string()),
            )
            .into(),
        )
    })?;
    let context = Context {
        check,
        workflow,
        verifier,
    };
    if let Some(fault) = furthest_fault(&listed, &context).await? {
        return Err(Stop::Failed(fault.into_error()));
    }
    check.client.log.debug(
        messages::VERIFIED_ATTESTATION_FROM,
        LogFields::new()
            .field("asset", check.asset)
            .field("workflow", workflow),
    );
    Ok(())
}

#[cfg(test)]
mod tests;
