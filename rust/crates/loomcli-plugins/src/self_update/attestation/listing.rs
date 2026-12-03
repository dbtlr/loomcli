//! GitHub's list of the provenance attestations of the asset's digest: one page of at most ten,
//! read from the REST API with the pinned version header, no `Link` followed.

use loomcli_core::FatalError;
use serde_json::Value;
use url::Url;

use super::messages;
use super::{Check, released};
use crate::self_update::request::{Followed, OK, RequestError, Sending, Stop};

/// The API version the Command asks for, and the media type GitHub's REST API answers in.
const API_HEADERS: [(&str, &str); 2] = [
    ("Accept", "application/vnd.github+json"),
    ("X-GitHub-Api-Version", "2026-03-10"),
];

/// The most bytes the plugin reads of the list. Ten attestations with their bundles inline are a
/// few hundred kilobytes.
const LIST_MAX_LENGTH: u64 = 4 * 1_048_576;

/// The statuses GitHub answers an address that reached its limit with.
const FORBIDDEN: u16 = 403;
const TOO_MANY_REQUESTS: u16 = 429;

/// One attestation the list names: its bundle when GitHub gives it inline, and its bundle's URL,
/// each as the list holds it.
#[derive(Clone, Debug)]
pub(crate) struct Listed {
    pub(crate) bundle: Option<Value>,
    pub(crate) bundle_url: Option<Value>,
}

/// The URL of the one page of provenance attestations the Command reads for the digest.
fn list_url(repository: &str, digest: &str) -> Result<Url, Stop> {
    let text = format!(
        "https://api.github.com/repos/{repository}/attestations/sha256:{digest}?per_page=10&predicate_type=provenance"
    );
    Url::parse(&text).map_err(|error| {
        Stop::Failed(std::io::Error::new(std::io::ErrorKind::InvalidData, error.to_string()).into())
    })
}

/// A header's number as JavaScript's `Number` reads a header: blank is zero, anything else that is
/// not a finite decimal is no number.
fn header_number(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Some(0.0);
    }
    trimmed
        .parse::<f64>()
        .ok()
        .filter(|number| number.is_finite())
}

/// The whole minutes, rounded up and at least one, until `seconds` from now.
fn minutes_from(seconds: f64) -> u64 {
    let minutes = (seconds / 60.0).ceil().max(1.0);
    // A reset further away than u64 minutes is not one GitHub answers.
    if minutes >= u64::MAX as f64 {
        u64::MAX
    } else {
        minutes as u64
    }
}

/// The minutes until the limit resets: from `retry-after` in seconds, else from
/// `x-ratelimit-reset` in epoch seconds against `now_seconds`, or `None` when neither gives a time.
pub(crate) fn minutes_until_reset(
    retry_after: Option<&str>,
    reset: Option<&str>,
    now_seconds: f64,
) -> Option<u64> {
    if let Some(seconds) = retry_after.and_then(header_number) {
        return Some(minutes_from(seconds));
    }
    reset
        .and_then(header_number)
        .map(|reset| minutes_from(reset - now_seconds))
}

/// Whether a response is GitHub's limit for the address.
fn is_rate_limited(status: u16, remaining: Option<&str>, retry_after: Option<&str>) -> bool {
    (status == FORBIDDEN || status == TOO_MANY_REQUESTS)
        && (remaining == Some("0") || retry_after.is_some())
}

/// The attestations a `200` body lists, or `None` for a body that is not that form. An entry is
/// any JSON object or array, as JavaScript's `typeof` reads one.
pub(crate) fn listed_of(text: &str) -> Option<Vec<Listed>> {
    let body: Value = serde_json::from_str(text).ok()?;
    let attestations = body.as_object()?.get("attestations")?.as_array()?;
    attestations
        .iter()
        .map(|entry| match entry {
            Value::Object(members) => Some(Listed {
                bundle: members.get("bundle").cloned(),
                bundle_url: members.get("bundle_url").cloned(),
            }),
            Value::Array(_) => Some(Listed {
                bundle: None,
                bundle_url: None,
            }),
            _ => None,
        })
        .collect()
}

/// The provenance attestations GitHub lists for the digest. A rate limit, another status, a body
/// of another form, and an empty list each fail the run; no response and a redirect fault fail as
/// the Command's request rows say, naming the API URL.
pub(crate) async fn list_attestations(check: &Check<'_>) -> Result<Vec<Listed>, Stop> {
    let url = list_url(check.repository, check.digest)?;
    let sending = Sending {
        headers: API_HEADERS
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect(),
        max_length: Some(LIST_MAX_LENGTH),
    };
    let response = match check
        .client
        .follow_sending(&url, &sending, |_| false)
        .await?
    {
        Followed::Response { response, .. } => response,
        Followed::Stopped { .. } => {
            return Err(RequestError::Status {
                url: url.as_str().to_owned(),
                status: None,
            }
            .into());
        }
    };
    if response.status != OK {
        let retry_after = response.header_value("retry-after");
        let sentence = if is_rate_limited(
            response.status,
            response.header_value("x-ratelimit-remaining"),
            retry_after,
        ) {
            let now = check.now_seconds();
            let minutes =
                minutes_until_reset(retry_after, response.header_value("x-ratelimit-reset"), now);
            released(check, |asset, version, repository| {
                messages::rate_limited(asset, version, repository, minutes)
            })
        } else {
            let status = response.status;
            released(check, |asset, version, repository| {
                messages::not_listed(asset, version, repository, status)
            })
        };
        return Err(FatalError::new(sentence).into());
    }
    let body = check
        .client
        .read_bounded(&url, response, LIST_MAX_LENGTH)
        .await?;
    let listed = body.and_then(|bytes| {
        let text = String::from_utf8_lossy(&bytes);
        listed_of(text.strip_prefix('\u{feff}').unwrap_or(&text))
    });
    let Some(listed) = listed else {
        return Err(
            FatalError::new(released(check, |asset, version, repository| {
                messages::list_unreadable(asset, version, repository, check.name, check.running)
            }))
            .into(),
        );
    };
    if listed.is_empty() {
        return Err(
            FatalError::new(released(check, |asset, version, repository| {
                messages::no_attestation(asset, version, repository)
            }))
            .into(),
        );
    }
    Ok(listed)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_minutes_until_the_limit_resets_round_up_and_are_at_least_one() {
        assert_eq!(minutes_until_reset(Some("30"), None, 0.0), Some(1));
        assert_eq!(minutes_until_reset(Some("120"), Some("3000"), 0.0), Some(2));
        assert_eq!(minutes_until_reset(None, Some("1690"), 1000.0), Some(12));
        assert_eq!(minutes_until_reset(None, Some("900"), 1000.0), Some(1));
        assert_eq!(minutes_until_reset(None, None, 0.0), None);
        assert_eq!(minutes_until_reset(Some("soon"), None, 0.0), None);
        assert_eq!(minutes_until_reset(Some(""), None, 0.0), Some(1));
    }

    #[test]
    fn a_list_reads_only_in_githubs_form() {
        assert_eq!(
            listed_of(r#"{"attestations":[]}"#).map(|list| list.len()),
            Some(0)
        );
        assert_eq!(
            listed_of(r#"{"attestations":[{"bundle_url":"https://x"},[]]}"#).map(|list| list.len()),
            Some(2)
        );
        for text in [
            r#"{"attestations":[1]}"#,
            r#"{"attestations":{}}"#,
            r#"[{"attestations":[]}]"#,
            "{not json",
            r#"{"attestations":[null]}"#,
        ] {
            assert!(listed_of(text).is_none(), "{text}");
        }
    }
}
