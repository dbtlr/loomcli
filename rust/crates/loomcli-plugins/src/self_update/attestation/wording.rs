//! The phrasing the attestation's sentences share.

use crate::wording::shown;

/// The release an attestation sentence names, as `<asset> from <tag> of <repository>`.
pub(super) fn attested_release(asset: &str, tag: &str, repository: &str) -> String {
    format!(
        "{} from {} of {}",
        shown(asset),
        shown(tag),
        shown(repository)
    )
}

/// A response's status as a sentence names it, or `no response` for none.
pub(super) fn answered(status: Option<u16>) -> String {
    status.map_or_else(|| "no response".to_owned(), |code| code.to_string())
}
