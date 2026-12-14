//! Finding a release on GitHub: a named version's `SHA256SUMS`, the newest stable release through
//! `releases/latest`, and the newest release on a prerelease channel through the releases Atom
//! feed, read page by page. Every tag is `<tagPrefix>v<version>`, and a tag of any other form names
//! no release of the application. Owners and names compare without regard to case, and a redirect
//! GitHub answers for a renamed repository names the repository every later request uses.

use std::io;

use url::Url;

use super::request::{Client, Followed, GITHUB, NOT_FOUND, OK, RequestError, Stop, is_github};
use super::version::{STABLE, Version, channel_of, compare_versions, tag_of, version_of_tag};

/// A release the Command found: its repository after any rename, its version, its tag,
/// `<tagPrefix>v<version>`, and its `SHA256SUMS` when finding the release already downloaded it.
#[derive(Clone, Debug)]
pub(crate) struct Release {
    pub(crate) repository: String,
    pub(crate) version: Version,
    pub(crate) tag: String,
    pub(crate) sums: Option<String>,
}

/// Where a lookup reads: the repository the release facts hold, and the tag prefix, empty for none.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Source<'a> {
    pub(crate) repository: &'a str,
    pub(crate) tag_prefix: &'a str,
}

/// The most pages of the release feed one lookup reads.
const FEED_PAGES: usize = 10;

/// A tag as a link writes it, with each percent-encoded character decoded as UTF-8, or the text as
/// it is when it does not decode, as JavaScript's `decodeURIComponent` reads it.
fn decoded_tag(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while let Some(&byte) = bytes.get(at) {
        if byte == b'%' {
            let Some(value) = text
                .get(at + 1..at + 3)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
            else {
                return text.to_owned();
            };
            decoded.push(value);
            at += 3;
        } else {
            decoded.push(byte);
            at += 1;
        }
    }
    String::from_utf8(decoded).unwrap_or_else(|_| text.to_owned())
}

/// A tag percent-encoded once as a query value, as JavaScript's `encodeURIComponent` writes it.
fn encoded_query(text: &str) -> String {
    text.bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
                char::from(byte).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect()
}

/// The URL a string names, or the foreign error the reference's `new URL` throws for one it cannot
/// parse.
fn parsed(text: &str) -> Result<Url, Stop> {
    Url::parse(text).map_err(|error| {
        Stop::from(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("Invalid URL: {error}"),
        ))
    })
}

/// The owner, name, and tag a github.com tag page's path names: an owner and a name, each one
/// nonempty segment, then `releases/tag/` and a nonempty tag, which may hold a `/`.
fn tag_page(path: &str) -> Option<(&str, &str, &str)> {
    let rest = path.strip_prefix('/')?;
    let mut parts = rest.splitn(3, '/');
    let (owner, name, rest) = (parts.next()?, parts.next()?, parts.next()?);
    let tag = rest.strip_prefix("releases/tag/")?;
    (!owner.is_empty() && !name.is_empty() && !tag.is_empty()).then_some((owner, name, tag))
}

/// The repository a github.com URL names, as `owner/name`, or `fallback` for another path.
fn repository_of(url: &Url, fallback: &str) -> String {
    let path = url.path();
    let mut segments = path.strip_prefix('/').unwrap_or(path).split('/');
    match (segments.next(), segments.next()) {
        (Some(owner), Some(name)) if !owner.is_empty() && !name.is_empty() => {
            format!("{owner}/{name}")
        }
        _ => fallback.to_owned(),
    }
}

/// Whether two repositories are one, comparing owners and names without regard to case.
fn same_repository(left: &str, right: &str) -> bool {
    left.to_lowercase() == right.to_lowercase()
}

/// The URL of a release's file, `https://github.com/<repository>/releases/download/<tag>/<file>`,
/// the tag written as it is, as the installer script does.
pub(crate) fn download_url(repository: &str, tag: &str, file: &str) -> Result<Url, Stop> {
    parsed(&format!(
        "{GITHUB}/{repository}/releases/download/{tag}/{file}"
    ))
}

/// A release's `SHA256SUMS` and the repository it came from after any rename.
pub(crate) async fn fetch_sums(
    client: &Client,
    repository: &str,
    tag: &str,
) -> Result<(String, String), Stop> {
    let url = download_url(repository, tag, "SHA256SUMS")?;
    let (text, github) = client.fetch_text(&url).await?;
    Ok((repository_of(&github, repository), text))
}

/// The stable release of the application a tag page names, or `None` for a page that is not a tag
/// page on github.com, names another package's tag, or a version that is not stable.
fn stable_at(page: &Url, tag_prefix: &str) -> Option<Release> {
    let (owner, name, tag) = tag_page(page.path())?;
    let version = version_of_tag(&decoded_tag(tag), tag_prefix)?;
    if !is_github(page) || channel_of(&version) != STABLE {
        return None;
    }
    Some(Release {
        repository: format!("{owner}/{name}"),
        tag: tag_of(tag_prefix, &version),
        version,
        sums: None,
    })
}

/// The stable release the tag page `releases/latest` redirects to names, which is not requested. A
/// redirect that leaves github.com, a tag page that names no stable release of the application, or
/// a `200` at the end of the redirects names none; any other status fails the request. It also
/// answers the repository the redirects reached on github.com, after any rename.
async fn latest_redirect(
    client: &Client,
    source: Source<'_>,
) -> Result<(Option<Release>, String), Stop> {
    let repository = source.repository;
    let start = parsed(&format!("{GITHUB}/{repository}/releases/latest"))?;
    let stop = |location: &Url| !is_github(location) || tag_page(location.path()).is_some();
    match client.follow(&start, stop).await? {
        Followed::Response { response, .. } if response.status != OK => Err(RequestError::Status {
            url: start.as_str().to_owned(),
            status: Some(response.status),
        }
        .into()),
        Followed::Response { github, .. } => Ok((None, repository_of(&github, repository))),
        Followed::Stopped { stopped, github } => Ok((
            stable_at(&stopped, source.tag_prefix),
            repository_of(&github, repository),
        )),
    }
}

/// The marker every tag link of the feed starts with.
const FEED_LINK: &str = "href=\"https://github.com/";

/// Each tag page the feed links to, as its owner, name, and tag as the link writes it: an `href`
/// attribute holding `https://github.com/<owner>/<name>/releases/tag/<tag>`, the owner and name
/// free of `/` and every part free of `"`.
fn feed_links(feed: &str) -> Vec<(&str, &str, &str)> {
    let mut links = Vec::new();
    let mut rest = feed;
    while let Some(start) = rest.find(FEED_LINK) {
        let after = &rest[start + FEED_LINK.len()..];
        rest = after;
        let Some(end) = after.find('"') else {
            break;
        };
        let mut parts = after[..end].splitn(3, '/');
        if let (Some(owner), Some(name), Some(path)) = (parts.next(), parts.next(), parts.next())
            && let Some(tag) = path.strip_prefix("releases/tag/")
            && !owner.is_empty()
            && !name.is_empty()
            && !tag.is_empty()
        {
            links.push((owner, name, tag));
            rest = &after[end + 1..];
        }
    }
    links
}

/// The tags of the feed's links to `repository`'s tag pages, decoded, in the feed's order.
fn feed_tags(feed: &str, repository: &str) -> Vec<String> {
    feed_links(feed)
        .into_iter()
        .filter(|(owner, name, _)| same_repository(&format!("{owner}/{name}"), repository))
        .map(|(_, _, tag)| decoded_tag(tag))
        .collect()
}

/// The application's versions among `tags` on `channel` or `stable`, highest first, and in feed
/// order among equals.
fn candidates(tags: &[String], tag_prefix: &str, channel: &str) -> Vec<Version> {
    let mut versions: Vec<Version> = tags
        .iter()
        .filter_map(|tag| version_of_tag(tag, tag_prefix))
        .filter(|version| {
            let derived = channel_of(version);
            derived == channel || derived == STABLE
        })
        .collect();
    versions.sort_by(|left, right| compare_versions(right, left));
    versions
}

/// The first of `versions` whose `SHA256SUMS` answers `200`. A tag with no release answers `404`
/// and is passed over; any other failure fails the run.
async fn first_released(
    client: &Client,
    source: Source<'_>,
    versions: Vec<Version>,
) -> Result<Option<Release>, Stop> {
    for version in versions {
        let tag = tag_of(source.tag_prefix, &version);
        match fetch_sums(client, source.repository, &tag).await {
            Ok((repository, sums)) => {
                return Ok(Some(Release {
                    repository,
                    version,
                    tag,
                    sums: Some(sums),
                }));
            }
            Err(Stop::Request(error)) if error.status() == Some(NOT_FOUND) => {}
            Err(other) => return Err(other),
        }
    }
    Ok(None)
}

/// The address of a page of the feed: the first page, or the page after the tag `after`, which is
/// percent-encoded once as a query value.
fn feed_url(repository: &str, after: Option<&str>) -> Result<Url, Stop> {
    let query = after.map_or_else(String::new, |tag| format!("?after={}", encoded_query(tag)));
    parsed(&format!("{GITHUB}/{repository}/releases.atom{query}"))
}

/// The newest release on a channel in the feed, page by page: a page's candidates are the
/// application's versions on `channel` or `stable`, highest first, and the release is the first
/// whose `SHA256SUMS` answers. A page that gives none leads to the page after its last link, any
/// package's. The walk ends with no release after a page with no link, or after the tenth page.
async fn latest_in_feed(
    client: &Client,
    source: Source<'_>,
    channel: &str,
) -> Result<Option<Release>, Stop> {
    let mut repository = source.repository.to_owned();
    let mut after: Option<String> = None;
    for _ in 0..FEED_PAGES {
        let (text, github) = client
            .fetch_text(&feed_url(&repository, after.as_deref())?)
            .await?;
        repository = repository_of(&github, &repository);
        let tags = feed_tags(&text, &repository);
        let versions = candidates(&tags, source.tag_prefix, channel);
        let here = Source {
            repository: &repository,
            tag_prefix: source.tag_prefix,
        };
        if let Some(found) = first_released(client, here, versions).await? {
            return Ok(Some(found));
        }
        match tags.into_iter().last() {
            Some(last) => after = Some(last),
            None => return Ok(None),
        }
    }
    Ok(None)
}

/// The newest stable release: the one `releases/latest` names, or, for an application with a tag
/// prefix, the feed's when it names none of the application's, because a repository has one latest
/// release and it may be another package's. The feed starts from the repository the latest lookup
/// reached, so a rename is followed once.
async fn latest_stable(client: &Client, source: Source<'_>) -> Result<Option<Release>, Stop> {
    let (latest, reached) = latest_redirect(client, source).await?;
    if latest.is_some() || source.tag_prefix.is_empty() {
        return Ok(latest);
    }
    let reached = Source {
        repository: &reached,
        ..source
    };
    latest_in_feed(client, reached, STABLE).await
}

/// The newest release on a channel, through `releases/latest` for stable and the feed otherwise.
pub(crate) async fn latest_release(
    client: &Client,
    source: Source<'_>,
    channel: &str,
) -> Result<Option<Release>, Stop> {
    if channel == STABLE {
        latest_stable(client, source).await
    } else {
        latest_in_feed(client, source, channel).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_feed_links_each_tag_page_and_skips_other_markup() {
        let feed = concat!(
            r#"<link href="https://github.com/acme/notes/releases"/>"#,
            r#"<link href="https://github.com/acme/notes/releases/tag/v1.0.0"/>"#,
            r#"<content>&lt;a href=&quot;https://github.com/acme/notes/releases/tag/v9.0.0&quot;&gt;</content>"#,
            r#"<link href="https://github.com/other/repo/releases/tag/v2.0.0"/>"#,
        );
        assert_eq!(
            feed_links(feed),
            vec![("acme", "notes", "v1.0.0"), ("other", "repo", "v2.0.0")]
        );
    }

    #[test]
    fn a_feed_link_may_write_a_tag_with_its_slash_encoded_or_as_it_is() {
        let feed = concat!(
            r#"<link href="https://github.com/acme/tools/releases/tag/notes%2Fv1.5.0"/>"#,
            r#"<link href="https://github.com/acme/tools/releases/tag/sync/v1.5.1"/>"#,
        );
        assert_eq!(
            feed_tags(feed, "acme/tools"),
            ["notes/v1.5.0", "sync/v1.5.1"]
        );
    }

    #[test]
    fn a_tag_decodes_as_decode_uri_component_does_and_encodes_once_as_a_query_value() {
        assert_eq!(decoded_tag("notes%2Fv1.5.0"), "notes/v1.5.0");
        assert_eq!(decoded_tag("v1.5.0%"), "v1.5.0%");
        assert_eq!(decoded_tag("v1.5.0%zz"), "v1.5.0%zz");
        assert_eq!(decoded_tag("%E2%82%AC"), "\u{20ac}");
        assert_eq!(decoded_tag("%FF"), "%FF");
        assert_eq!(encoded_query("notes/v1.5.0"), "notes%2Fv1.5.0");
        assert_eq!(encoded_query("v1.0.0+build~(x)"), "v1.0.0%2Bbuild~(x)");
    }

    #[test]
    fn a_tag_page_may_name_a_tag_that_holds_a_slash() {
        assert_eq!(
            tag_page("/acme/tools/releases/tag/notes/v1.5.1"),
            Some(("acme", "tools", "notes/v1.5.1"))
        );
        assert_eq!(tag_page("/acme/tools/releases/tag/"), None);
        assert_eq!(tag_page("/acme/tools/releases"), None);
    }

    #[test]
    fn feed_versions_keep_the_channel_and_stable_highest_first() {
        let feed = [
            "v1.7.0-next.1",
            "v1.6.0-beta.1",
            "nightly",
            "v1.6.0",
            "v1.6.0-next.2",
        ]
        .iter()
        .map(|tag| format!(r#"<link href="https://github.com/Acme/Notes/releases/tag/{tag}"/>"#))
        .collect::<String>();
        let tags = feed_tags(&feed, "acme/notes");
        let versions: Vec<String> = candidates(&tags, "", "next")
            .into_iter()
            .map(|version| version.text)
            .collect();
        assert_eq!(versions, ["1.7.0-next.1", "1.6.0", "1.6.0-next.2"]);
    }

    #[test]
    fn a_github_url_names_its_repository_or_the_fallback() {
        let url = Url::parse("https://github.com/acme/notes2/releases/download/v1/x")
            .unwrap_or_else(|_| unreachable!("the URL parses"));
        assert_eq!(repository_of(&url, "acme/notes"), "acme/notes2");
        let bare = Url::parse("https://github.com/acme").unwrap_or_else(|_| unreachable!());
        assert_eq!(repository_of(&bare, "acme/notes"), "acme/notes");
    }
}
