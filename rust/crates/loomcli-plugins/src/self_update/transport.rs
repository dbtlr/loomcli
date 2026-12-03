//! The one HTTPS exchange the plugin makes at a time: a `GET` that follows no redirect. The plugin
//! follows redirects itself, so a [`Transport`] answers each response as it came. The plugin's
//! default is [`HttpsTransport`]; a test substitutes a scripted transport through
//! [`SelfUpdate::transport`](super::SelfUpdate::transport).

use std::fmt;
use std::future::Future;
use std::io;
use std::sync::{Arc, OnceLock};

use loomcli_core::BoxFuture;

/// A response's body, read whole once the plugin asks for it.
pub type BodyFuture = BoxFuture<'static, io::Result<Vec<u8>>>;

/// One request, as the plugin hands it to [`Transport::send`]: the absolute `https:` URL, the
/// headers to send, and the most body bytes the plugin reads.
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct TransportRequest {
    /// The URL to request.
    pub url: String,
    /// The headers to send beside the transport's own, each a name and a value.
    pub headers: Vec<(String, String)>,
    /// The most body bytes the plugin reads. A transport may stop reading once the body passes
    /// it; the plugin refuses a body longer than this however much the transport read.
    pub max_length: Option<u64>,
}

impl TransportRequest {
    /// A request of `url` with no header and no body bound.
    #[must_use]
    pub fn new(url: impl Into<String>) -> Self {
        Self {
            url: url.into(),
            headers: Vec::new(),
            max_length: None,
        }
    }

    /// Adds a header to send.
    #[must_use]
    pub fn header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }

    /// Sets the most body bytes the plugin reads.
    #[must_use]
    pub fn max_length(self, max_length: u64) -> Self {
        Self {
            max_length: Some(max_length),
            ..self
        }
    }
}

/// One response, as a [`Transport`] answers it: the status, the `Location` header when there is
/// one, the headers the plugin reads, and the body, which the plugin reads only for a `200` at the
/// end of the redirects.
#[must_use]
pub struct TransportResponse {
    pub(crate) status: u16,
    pub(crate) location: Option<String>,
    pub(crate) headers: Vec<(String, String)>,
    pub(crate) body: BodyFuture,
}

impl fmt::Debug for TransportResponse {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("TransportResponse")
            .field("status", &self.status)
            .field("location", &self.location)
            .field("headers", &self.headers)
            .finish_non_exhaustive()
    }
}

impl TransportResponse {
    /// A response with this status, no `Location`, and an empty body.
    pub fn new(status: u16) -> Self {
        Self {
            status,
            location: None,
            headers: Vec::new(),
            body: Box::pin(async { Ok(Vec::new()) }),
        }
    }

    /// Adds a response header, such as GitHub's `retry-after` or `x-ratelimit-reset`.
    pub fn header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }

    /// The value of the first header named `name`, compared without regard to case.
    #[cfg(feature = "self-update-attestation")]
    pub(crate) fn header_value(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    /// A redirect: this status and the `Location` header's value, as the server sent it, which the
    /// plugin resolves against the URL it requested.
    pub fn redirect(status: u16, location: impl Into<String>) -> Self {
        Self {
            location: Some(location.into()),
            ..Self::new(status)
        }
    }

    /// Sets the `Location` header's value.
    pub fn location(self, location: impl Into<String>) -> Self {
        Self {
            location: Some(location.into()),
            ..self
        }
    }

    /// Sets the body to these bytes.
    pub fn body(self, bytes: impl Into<Vec<u8>>) -> Self {
        let bytes = bytes.into();
        self.body_with(async move { Ok(bytes) })
    }

    /// Sets the body to what `read` resolves: the whole body, or the error of a connection that
    /// ended before the body did.
    pub fn body_with(
        self,
        read: impl Future<Output = io::Result<Vec<u8>>> + Send + 'static,
    ) -> Self {
        Self {
            body: Box::pin(read),
            ..self
        }
    }
}

/// How the plugin makes one HTTPS request: a `GET` of `url` that follows no redirect, sends no
/// credential, and adds no time limit. It answers the response, or the error of a request that got
/// none. The plugin drops the returned future, or the body's, when the run is cancelled, so neither
/// needs to read the run's signal.
pub trait Transport: Send + Sync + 'static {
    /// Requests `url`, an absolute `https:` URL.
    fn get(&self, url: &str) -> BoxFuture<'static, io::Result<TransportResponse>>;

    /// Requests `request.url` with `request.headers`. The plugin sends headers only for the
    /// attestation's requests, which the `self-update-attestation` feature makes. The default sends
    /// no header and reads the whole body through [`get`](Self::get); the plugin still refuses a
    /// body longer than `request.max_length`.
    fn send(
        &self,
        request: &TransportRequest,
    ) -> BoxFuture<'static, io::Result<TransportResponse>> {
        self.get(&request.url)
    }
}

/// The `User-Agent` every request of [`HttpsTransport`] sends: Loom and its version, never the
/// application's or the operator's name. GitHub's REST API refuses a request without one.
const USER_AGENT: &str = concat!("loomcli/", env!("CARGO_PKG_VERSION"));

/// The plugin's default transport: `reqwest` over rustls, with the platform's certificate
/// verifier, no redirect followed, no proxy, and no time limit. Each request sends
/// `User-Agent: loomcli/<version>`. The client is built on the first request, so a run that makes
/// none reads no certificate store. An error names no URL, since a URL's query may carry a
/// signature.
#[derive(Default)]
pub struct HttpsTransport {
    client: OnceLock<Result<reqwest::Client, Arc<reqwest::Error>>>,
}

impl fmt::Debug for HttpsTransport {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("HttpsTransport")
            .finish_non_exhaustive()
    }
}

impl HttpsTransport {
    /// The transport, with no client built yet.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The client, built once.
    fn client(&self) -> io::Result<reqwest::Client> {
        self.client
            .get_or_init(|| {
                reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .no_proxy()
                    .https_only(true)
                    .build()
                    .map_err(|error| Arc::new(error.without_url()))
            })
            .clone()
            .map_err(io::Error::other)
    }
}

/// The body of `response`, read until it ends or passes `max_length`, so a body past the bound
/// costs at most one chunk more than the bound.
async fn bounded_body(
    mut response: reqwest::Response,
    max_length: Option<u64>,
) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(transport_error)? {
        body.extend_from_slice(&chunk);
        if max_length.is_some_and(|max| body.len() as u64 > max) {
            break;
        }
    }
    Ok(body)
}

/// A `reqwest` error as an I/O error, without the URL `reqwest` appends to its text.
fn transport_error(error: reqwest::Error) -> io::Error {
    io::Error::other(error.without_url())
}

/// The `GET` of `request` on `client`, with Loom's `User-Agent` and the request's headers.
fn request_of(client: &reqwest::Client, request: &TransportRequest) -> reqwest::RequestBuilder {
    let mut builder = client
        .get(&request.url)
        .header(reqwest::header::USER_AGENT, USER_AGENT);
    for (name, value) in &request.headers {
        builder = builder.header(name, value);
    }
    builder
}

impl Transport for HttpsTransport {
    fn get(&self, url: &str) -> BoxFuture<'static, io::Result<TransportResponse>> {
        self.send(&TransportRequest::new(url))
    }

    fn send(
        &self,
        request: &TransportRequest,
    ) -> BoxFuture<'static, io::Result<TransportResponse>> {
        let client = self.client();
        let request = request.clone();
        Box::pin(async move {
            let response = request_of(&client?, &request)
                .send()
                .await
                .map_err(transport_error)?;
            let status = response.status().as_u16();
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .map(|value| String::from_utf8_lossy(value.as_bytes()).into_owned());
            let headers: Vec<(String, String)> = response
                .headers()
                .iter()
                .map(|(name, value)| {
                    (
                        name.as_str().to_owned(),
                        String::from_utf8_lossy(value.as_bytes()).into_owned(),
                    )
                })
                .collect();
            let body = bounded_body(response, request.max_length);
            let mut answer = TransportResponse::new(status).body_with(body);
            answer.headers = headers;
            Ok(match location {
                Some(location) => answer.location(location),
                None => answer,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn the_listing_request_carries_loomclis_user_agent() {
        // GitHub's REST API refuses a request with no User-Agent.
        let request =
            TransportRequest::new("https://api.github.com/repos/o/r/attestations/sha256:00")
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2026-03-10");
        let client = HttpsTransport::new().client().unwrap();
        let built = request_of(&client, &request).build().unwrap();
        let agents: Vec<_> = built
            .headers()
            .get_all(reqwest::header::USER_AGENT)
            .iter()
            .map(|value| value.to_str().unwrap().to_owned())
            .collect();
        assert_eq!(agents, [format!("loomcli/{}", env!("CARGO_PKG_VERSION"))]);
        assert_eq!(
            built.headers()["X-GitHub-Api-Version"].to_str().unwrap(),
            "2026-03-10"
        );
    }

    #[tokio::test]
    async fn a_request_that_fails_names_no_url_in_its_error() {
        // A bundle URL's query carries a signature, and the error reaches the run's log.
        let request = TransportRequest::new("http://bundles.example/bundle?sig=secret");
        let error = HttpsTransport::new().send(&request).await.unwrap_err();
        let shown = format!("{error} {error:?}");
        assert!(!shown.contains("bundles.example"), "{shown}");
        assert!(!shown.contains("sig=secret"), "{shown}");
    }
}
