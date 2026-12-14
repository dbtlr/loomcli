import { fetchText, follow, notFound, ok, RequestError } from './request.js';
import type { Requesting } from './request.js';
import { channelOf, compareVersions, equalPrecedence, tagOf, versionOfTag } from './version.js';
import type { Version } from './version.js';

/** A release the Command found: its repository after any rename, its version and tag, and its sums. */
interface Release {
  readonly repository: string;
  readonly version: Version;
  /** The release's tag, `<tagPrefix>v<version>`. */
  readonly tag: string;
  /** The release's `SHA256SUMS`, when finding the release already downloaded it. */
  readonly sums?: string;
}

/** Where a lookup reads: the repository the release facts hold, and the tag prefix, empty for none. */
interface Source {
  readonly repository: string;
  readonly tagPrefix: string;
}

/** The characters before an owner in a URL path: the leading slash. */
const leadingSlash = 1;

/** The most pages of the release feed one lookup reads. */
const feedPages = 10;

/** The first page of the feed, which no `after` names. */
const firstPage = 0;

/** Where the last link of a page starts, counted from its end. */
const lastLink = -1;

/** The step from one page of the feed to the next. */
const nextPage = 1;

/** A tag page on github.com, its owner, name, and tag captured; a tag may hold a `/`. */
const tagPage = /^\/(?<owner>[^/]+)\/(?<name>[^/]+)\/releases\/tag\/(?<tag>.+)$/u;

/** Each tag page the feed links to, its owner, name, and tag, `/` written `%2F`, captured. */
const feedLink =
  /href="https:\/\/github\.com\/(?<owner>[^/"]+)\/(?<name>[^/"]+)\/releases\/tag\/(?<tag>[^"]+)"/gu;

/** The repository a github.com URL names, as `owner/name`, or `fallback` for another path. */
function repositoryOf(url: URL, fallback: string): string {
  const [owner, name] = url.pathname.slice(leadingSlash).split('/');
  return owner && name ? `${owner}/${name}` : fallback;
}

/** Whether two repositories are one, comparing owners and names without regard to case. */
function sameRepository(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * A tag as a link writes it, with each percent-encoded character decoded, or the text as it is
 * when it does not decode.
 */
function decodedTag(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The URL of a file of the release `tag`, the tag written as it is, as the installer script does. */
function downloadUrl(repository: string, tag: string, file: string): URL {
  return new URL(`https://github.com/${repository}/releases/download/${tag}/${file}`);
}

/** A release's `SHA256SUMS` and the repository it came from after any rename. */
async function fetchSums(
  repository: string,
  tag: string,
  requesting: Requesting,
): Promise<{ repository: string; sums: string }> {
  const { github, text } = await fetchText(downloadUrl(repository, tag, 'SHA256SUMS'), requesting);
  return { repository: repositoryOf(github, repository), sums: text };
}

/**
 * The stable release of the application a tag page names, or `undefined` for a page that is not a
 * tag page on github.com, names another package's tag, or a version that is not stable.
 */
function stableAt(page: URL, tagPrefix: string): Release | undefined {
  const groups = tagPage.exec(page.pathname)?.groups;
  const version =
    groups?.tag === undefined ? undefined : versionOfTag(decodedTag(groups.tag), tagPrefix);
  if (page.origin !== 'https://github.com' || version === undefined) {
    return undefined;
  }
  if (channelOf(version) !== 'stable') {
    return undefined;
  }
  const repository = `${groups?.owner}/${groups?.name}`;
  return { repository, tag: tagOf(tagPrefix, version), version };
}

/**
 * The stable release the tag page `releases/latest` redirects to names, which is not requested. A
 * redirect that leaves github.com, a tag page that names no stable release of the application, or a
 * 200 at the end of the redirects names none; any other status fails the request. It also answers
 * the repository the redirects reached on github.com, after any rename.
 */
async function latestRedirect(
  { repository, tagPrefix }: Source,
  requesting: Requesting,
): Promise<{ readonly found: Release | undefined; readonly reached: string }> {
  const start = new URL(`https://github.com/${repository}/releases/latest`);
  const followed = await follow(
    start,
    requesting,
    (location) => location.origin !== 'https://github.com' || tagPage.test(location.pathname),
  );
  const reached = repositoryOf(followed.github, repository);
  if ('response' in followed) {
    await followed.response.body?.cancel();
    if (followed.response.status !== ok) {
      throw new RequestError('status', start.href, { status: followed.response.status });
    }
    return { found: undefined, reached };
  }
  return { found: stableAt(followed.stopped, tagPrefix), reached };
}

/** `sorted`, highest first, with `version` inserted after every version that is not lower. */
function insertHighestFirst(sorted: Version[], version: Version): Version[] {
  const notLower = sorted.filter((other) => compareVersions(other, version) >= equalPrecedence);
  return [...notLower, version, ...sorted.slice(notLower.length)];
}

/** The tags of a feed page's links to `repository`'s tag pages, decoded, in the page's order. */
function feedTags(feed: string, repository: string): string[] {
  return [...feed.matchAll(feedLink)]
    .filter(({ groups }) => sameRepository(`${groups?.owner}/${groups?.name}`, repository))
    .map(({ groups }) => decodedTag(groups?.tag ?? ''));
}

/** The application's versions among `tags` on `channel` or `stable`, highest first. */
function candidates(tags: readonly string[], tagPrefix: string, channel: string): Version[] {
  return tags
    .map((tag) => versionOfTag(tag, tagPrefix))
    .filter((version): version is Version => version !== undefined)
    .filter((version) => [channel, 'stable'].includes(channelOf(version)))
    .reduce<Version[]>(insertHighestFirst, []);
}

/**
 * The first of `versions` whose `SHA256SUMS` answers 200. A tag with no release answers 404 and is
 * passed over; any other failure fails the run.
 */
async function firstReleased(
  { repository, tagPrefix }: Source,
  versions: readonly Version[],
  requesting: Requesting,
): Promise<Release | undefined> {
  for (const version of versions) {
    const tag = tagOf(tagPrefix, version);
    try {
      const { repository: found, sums } = await fetchSums(repository, tag, requesting);
      return { repository: found, sums, tag, version };
    } catch (error) {
      if (!(error instanceof RequestError && error.status === notFound)) {
        throw error;
      }
    }
  }
  return undefined;
}

/**
 * The address of a page of the feed: the first page, or the page after the tag `after`, which is
 * percent-encoded once as a query value.
 */
function feedUrl(repository: string, after: string | undefined): URL {
  const query = after === undefined ? '' : `?after=${encodeURIComponent(after)}`;
  return new URL(`https://github.com/${repository}/releases.atom${query}`);
}

/** What a walk through the feed looks for: the application's prefix, the channel, the requests. */
interface FeedLookup {
  readonly tagPrefix: string;
  readonly channel: string;
  readonly requesting: Requesting;
}

/** Where a walk through the feed has got to: the page it reads, and the tag the page follows. */
interface FeedWalk {
  readonly repository: string;
  readonly page: number;
  readonly after: string | undefined;
}

/**
 * The newest release in the feed, page by page: a page's candidates are the application's versions
 * on `channel` or `stable`, highest first, and the release is the first whose `SHA256SUMS` answers.
 * A page that gives none leads to the page after its last link, any package's. The walk ends with
 * no release after a page with no link, or after the tenth page.
 */
async function walkFeed(lookup: FeedLookup, walk: FeedWalk): Promise<Release | undefined> {
  const { channel, requesting, tagPrefix } = lookup;
  const { github, text } = await fetchText(feedUrl(walk.repository, walk.after), requesting);
  const repository = repositoryOf(github, walk.repository);
  const tags = feedTags(text, repository);
  const versions = candidates(tags, tagPrefix, channel);
  const found = await firstReleased({ repository, tagPrefix }, versions, requesting);
  const [last] = tags.slice(lastLink);
  if (found !== undefined || last === undefined || walk.page + nextPage >= feedPages) {
    return found;
  }
  return walkFeed(lookup, { after: last, page: walk.page + nextPage, repository });
}

/** The newest release on a channel in the feed, from its first page. */
function latestInFeed(
  source: Source,
  channel: string,
  requesting: Requesting,
): Promise<Release | undefined> {
  const { repository, tagPrefix } = source;
  return walkFeed(
    { channel, requesting, tagPrefix },
    { after: undefined, page: firstPage, repository },
  );
}

/**
 * The newest stable release: the one `releases/latest` names, or, for an application with a tag
 * prefix, the feed's when it names none of the application's, because a repository has one latest
 * release and it may be another package's. The feed starts from the repository the latest lookup
 * reached, so a rename is followed once.
 */
async function latestStable(source: Source, requesting: Requesting): Promise<Release | undefined> {
  const { found, reached } = await latestRedirect(source, requesting);
  return found !== undefined || source.tagPrefix === ''
    ? found
    : latestInFeed({ ...source, repository: reached }, 'stable', requesting);
}

/** The newest release on a channel, through `releases/latest` for stable and the feed otherwise. */
function latestRelease(
  source: Source,
  channel: string,
  requesting: Requesting,
): Promise<Release | undefined> {
  return channel === 'stable'
    ? latestStable(source, requesting)
    : latestInFeed(source, channel, requesting);
}

export type { Release, Source };
export { downloadUrl, fetchSums, latestRelease };
