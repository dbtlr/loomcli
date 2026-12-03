//! The attestation's sentences, under ADR-0212: the Command's refusal before any request and every
//! fault of verifying an attestation of the release asset.

use super::wording::{answered, attested_release};
use crate::wording::{nowrap_value, shown};

#[loomcli_core::messages(module = "attestation")]
mod sentences {
    /// The cache directory, which holds Sigstore's trust root, cannot be resolved because of
    /// `variable`.
    pub(crate) fn cache_unresolved(name: &str, variable: &str) -> String {
        let variable = shown(variable);
        format!(
            "{} cannot find its cache directory, where it keeps Sigstore's trust root, because {variable} is not an absolute path. Set {variable} to an absolute path, then run self-update again.",
            shown(name)
        )
    }

    /// GitHub refused the attestations list because the address reached its rate limit, with the
    /// whole minutes until it resets when the response gave a time.
    pub(super) fn rate_limited(
        asset: &str,
        version: &str,
        repository: &str,
        minutes: Option<u64>,
    ) -> String {
        let step = match minutes {
            None => "Run self-update again later.".to_owned(),
            Some(1) => "Run self-update again in 1 minute.".to_owned(),
            Some(minutes) => format!("Run self-update again in {minutes} minutes."),
        };
        format!(
            "GitHub refused to list the attestations of {}, because this address reached its hourly limit of requests. {step}",
            attested_release(asset, version, repository)
        )
    }

    /// GitHub answered the attestations list with another status.
    pub(super) fn not_listed(asset: &str, version: &str, repository: &str, status: u16) -> String {
        format!(
            "GitHub could not list the attestations of {} ({status}). Run self-update again later. If it fails again, install the newest release with install.sh.",
            attested_release(asset, version, repository)
        )
    }

    /// GitHub's attestations list is not in the form this version reads.
    pub(super) fn list_unreadable(
        asset: &str,
        version: &str,
        repository: &str,
        name: &str,
        running: &str,
    ) -> String {
        format!(
            "GitHub's list of the attestations of {} is not in a form {} {} reads. Install the newest release with install.sh.",
            attested_release(asset, version, repository),
            shown(name),
            shown(running)
        )
    }

    /// GitHub lists no attestation of the asset's digest.
    pub(super) fn no_attestation(asset: &str, version: &str, repository: &str) -> String {
        format!(
            "Release v{} of {} has no attestation for {}. Install a release that has one by naming its version, or ask its maintainers to attest their release assets.",
            shown(version),
            shown(repository),
            shown(asset)
        )
    }

    /// Sigstore's TUF repository answered a status other than the one asked for, or no response.
    pub(super) fn trust_root_unreachable(name: &str, status: Option<u16>) -> String {
        format!(
            "{} could not reach tuf-repo-cdn.sigstore.dev to bring Sigstore's trust root current ({}). Run self-update again later.",
            shown(name),
            answered(status)
        )
    }

    /// The trust root's folder could not be read or written.
    pub(super) fn trust_root_folder_unusable(name: &str, folder: &str) -> String {
        format!(
            "{} could not use {}, where it keeps Sigstore's trust root. Free space there, check its permissions, or remove it, then run self-update again.",
            shown(name),
            nowrap_value(folder)
        )
    }

    /// Any other fault that kept the trust root from being brought current.
    pub(super) fn trust_root_not_current(name: &str, folder: &str, temporary: &str) -> String {
        format!(
            "{} could not bring Sigstore's trust root current from tuf-repo-cdn.sigstore.dev. Check that this computer's clock is right and that {} and the temporary folder {} have free space and can be written, then run self-update again later.",
            shown(name),
            nowrap_value(folder),
            nowrap_value(temporary)
        )
    }

    /// An attestation whose bundle does not read.
    pub(super) fn unreadable(asset: &str, version: &str, repository: &str, name: &str) -> String {
        format!(
            "{} cannot read the attestation of {}. Run self-update again later. If it fails again, install the newest release with install.sh.",
            shown(name),
            attested_release(asset, version, repository)
        )
    }

    /// An attestation that fails Sigstore's checks.
    pub(super) fn not_verified(asset: &str, version: &str, repository: &str) -> String {
        format!(
            "The attestation of {} does not verify against Sigstore's trust root. Tell its maintainers, and name another version to install a release that verifies.",
            attested_release(asset, version, repository)
        )
    }

    /// An attestation another workflow or repository signed.
    pub(super) fn other_signer(
        asset: &str,
        version: &str,
        repository: &str,
        workflow: &str,
    ) -> String {
        format!(
            "The attestation of {} was not made by {} in {}. Tell its maintainers, and name another version to install a release that verifies.",
            attested_release(asset, version, repository),
            shown(workflow),
            shown(repository)
        )
    }

    /// An attestation from a run that was not on the release's tag.
    pub(super) fn other_ref(asset: &str, version: &str, repository: &str) -> String {
        format!(
            "The attestation of {} comes from a run that was not on tag v{}. Tell its maintainers to attest from the tag, and name another version to install a release that verifies.",
            attested_release(asset, version, repository),
            shown(version)
        )
    }

    /// An attestation whose statement does not name the asset with its listed digest.
    pub(super) fn other_subject(asset: &str, version: &str, repository: &str) -> String {
        format!(
            "The attestation of {} does not name {} with the digest its SHA256SUMS lists. Tell its maintainers, and name another version to install a release that verifies.",
            attested_release(asset, version, repository),
            shown(asset)
        )
    }

    /// The `debug` line once Sigstore's trust root is current.
    pub(super) const CHECKED_TRUST_ROOT_IN: &str = "Checked Sigstore's trust root in {path}.";

    /// The `debug` line once an attestation of the asset passes.
    pub(super) const VERIFIED_ATTESTATION_FROM: &str =
        "Verified {asset} against its attestation from {workflow}.";
}
