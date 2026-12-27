// A fake npm registry and GitHub API for the release command tests.
// Its event loop stays independent of the real git and pnpm programs the fixtures run.
// It serves the registry under /registry, the GitHub API under /github, and reports every write it received at /state.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const state = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const writes = [];
let tarballRequests = 0;
// The packument requests the registry received and held without answering.
let heldPackumentRequests = 0;
// The tag of the Release GitHub serves as the latest, by default an earlier release's.
let latestTag = state.latestTag ?? 'earlier';

function assetName(name, version) {
  return `${name.replace(/^@/u, '').replace('/', '-')}-${version}.tgz`;
}

function tarballBytes(entry) {
  return Buffer.from(entry.tarball ?? 'tarball bytes', 'utf8');
}

function integrity(entry) {
  return (
    entry.integrity ?? `sha512-${createHash('sha512').update(tarballBytes(entry)).digest('base64')}`
  );
}

function send(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(body);
}

function missing(response) {
  send(response, 404, { message: 'Not Found' });
}

// A package that exists carries an earlier version, and the released version only once it is published.
function packument(entry, name, host) {
  const version = entry.version ?? state.version;
  const earlier = {
    dist: { integrity: 'sha512-earlier', tarball: `http://${host}/registry/tarballs/earlier.tgz` },
    name,
    version: '0.0.1',
  };
  const released = {
    dist: {
      integrity: integrity(entry),
      tarball: `http://${host}/registry/tarballs/${assetName(name, version)}`,
    },
    name,
    version,
  };
  return {
    name,
    versions: entry.published ? { '0.0.1': earlier, [version]: released } : { '0.0.1': earlier },
  };
}

function provenance(entry, name) {
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicate: {
      buildDefinition: {
        buildType: 'https://actions.github.io/buildtypes/workflow/v1',
        resolvedDependencies: [
          {
            digest: { gitCommit: entry.provenanceCommit },
            uri: `git+https://github.com/${entry.provenanceRepository ?? state.repository}@${entry.provenanceRef ?? 'refs/heads/main'}`,
          },
        ],
      },
    },
    predicateType: 'https://slsa.dev/provenance/v1',
    subject: [
      {
        name: entry.provenanceSubject ?? `pkg:npm/${name.replace('@', '%40')}@${state.version}`,
      },
    ],
  };
  return {
    attestations: [
      {
        bundle: { dsseEnvelope: { payload: 'e30=' } },
        predicateType: 'https://example.invalid/other/v1',
      },
      {
        bundle: {
          dsseEnvelope: {
            payload: Buffer.from(JSON.stringify(statement), 'utf8').toString('base64'),
            payloadType: 'application/vnd.in-toto+json',
          },
        },
        predicateType: 'https://slsa.dev/provenance/v1',
      },
    ],
  };
}

function findPackage(name) {
  return Object.hasOwn(state.packages, name) ? state.packages[name] : undefined;
}

function registry(request, response, path, host) {
  const attestations = '/-/npm/v1/attestations/';
  if (path.startsWith(attestations)) {
    const spec = decodeURIComponent(path.slice(attestations.length));
    const name = spec.slice(0, spec.lastIndexOf('@'));
    const entry = findPackage(name);
    if (entry?.provenanceCommit === undefined) {
      missing(response);
      return;
    }
    send(response, 200, provenance(entry, name));
    return;
  }
  if (path.startsWith('/tarballs/')) {
    tarballRequests += 1;
    const file = path.slice('/tarballs/'.length);
    const found = Object.entries(state.packages).find(
      ([name]) => assetName(name, state.version) === file,
    );
    if (!found) {
      missing(response);
      return;
    }
    if (found[1].tarballStalls > 0) {
      found[1].tarballStalls -= 1;
      // The endpoint holds the connection and never answers, so the client's own deadline ends the request.
      return;
    }
    if (found[1].tarballMisses > 0) {
      found[1].tarballMisses -= 1;
      send(response, 503, { message: 'Service Unavailable' });
      return;
    }
    response.writeHead(200, { 'content-type': 'application/gzip' });
    response.end(tarballBytes(found[1]));
    return;
  }
  const name = decodeURIComponent(path.slice(1));
  const entry = findPackage(name);
  if (!entry) {
    missing(response);
    return;
  }
  if (entry.stalls > 0) {
    entry.stalls -= 1;
    heldPackumentRequests += 1;
    // The endpoint holds the connection and never answers, so the client's own deadline ends the request.
    return;
  }
  if (entry.misses > 0) {
    entry.misses -= 1;
    missing(response);
    return;
  }
  send(response, 200, packument(entry, name, host));
}

// GitHub reports the upload state of every asset, and an asset the fixture leaves unstated finished its upload.
// An asset's bytes stay on the server, so the listing reports its digest and not its content.
function releaseAssets() {
  return state.release.assets.map(({ content: _content, ...asset }) => ({
    state: 'uploaded',
    ...asset,
  }));
}

function sha256Digest(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function releaseBody(host) {
  return {
    assets: releaseAssets(),
    draft: state.release.draft === true,
    id: state.release.id,
    tag_name: `${state.tagName}`,
    upload_url: `http://${state.release.uploadHost ?? host}/github/uploads/repos/${state.repository}/releases/${state.release.id}/assets{?name,label}`,
  };
}

// A write the fixture refuses stops the command there, once, so a second run goes past it.
function refusesWrite(response) {
  if (state.refuseWrite !== writes.length + 1) {
    return false;
  }
  state.refuseWrite = undefined;
  send(response, 503, { message: 'Service Unavailable' });
  return true;
}

// GitHub never makes a draft the latest release.
function markLatest(makeLatest) {
  if (state.release.draft !== true && makeLatest === 'true') {
    latestTag = state.tagName;
  }
}

function acceptsMakeLatest(response, body) {
  // GitHub types make_latest as a string, and the default of a request without one is the latest.
  const accepted = ['false', 'legacy', 'true'].includes(body.make_latest);
  if (!accepted) {
    send(response, 422, { message: 'make_latest is not one of "true", "false", "legacy".' });
  }
  return accepted;
}

function github(request, response, url, host, body) {
  const path = url.pathname.slice('/github'.length);
  const repository = `/repos/${state.repository}`;
  if (request.method === 'GET' && path === `${repository}/git/ref/tags/${state.tagName}`) {
    if (!state.tag) {
      missing(response);
      return;
    }
    send(response, 200, {
      object: state.tag.annotated
        ? { sha: `tagobject-${state.tag.commit}`, type: 'tag' }
        : { sha: state.tag.commit, type: 'commit' },
      ref: `refs/tags/${state.tagName}`,
    });
    return;
  }
  if (request.method === 'GET' && path.startsWith(`${repository}/git/tags/`)) {
    if (state.tag?.missingObject) {
      missing(response);
      return;
    }
    const sha = path.slice(`${repository}/git/tags/`.length);
    send(response, 200, {
      object: { sha: sha.replace('tagobject-', ''), type: 'commit' },
      sha,
      tag: `${state.tagName}`,
    });
    return;
  }
  if (request.method === 'POST' && path === `${repository}/git/tags`) {
    writes.push({ body, method: 'POST', path });
    send(response, 201, { sha: `tagobject-${body.object}` });
    return;
  }
  if (request.method === 'POST' && path === `${repository}/git/refs`) {
    writes.push({ body, method: 'POST', path });
    state.tag = { annotated: true, commit: body.sha.replace('tagobject-', '') };
    send(response, 201, { object: { sha: body.sha, type: 'tag' }, ref: body.ref });
    return;
  }
  if (request.method === 'GET' && path === `${repository}/releases/tags/${state.tagName}`) {
    // This endpoint serves published Releases alone, so a draft is missing here, and it can lag behind the list.
    const lags = state.tagMisses > 0;
    if (lags) {
      state.tagMisses -= 1;
    }
    if (!state.release || state.release.draft || lags) {
      missing(response);
      return;
    }
    send(response, 200, releaseBody(host));
    return;
  }
  if (request.method === 'POST' && path === `${repository}/releases`) {
    if (!acceptsMakeLatest(response, body)) {
      return;
    }
    writes.push({ body, method: 'POST', path });
    state.release = { assets: [], draft: body.draft, id: 900 };
    markLatest(body.make_latest);
    send(response, 201, releaseBody(host));
    return;
  }
  if (request.method === 'GET' && path === `${repository}/releases/latest`) {
    send(response, 200, {
      assets: [],
      draft: false,
      id: 2000,
      tag_name: latestTag,
      upload_url: `http://${host}/github/uploads/latest`,
    });
    return;
  }
  // GitHub can take some time to serve a Release it just created, and answers 404 until then.
  if (request.method === 'GET' && state.releaseMisses > 0 && state.release?.draft) {
    state.releaseMisses -= 1;
    missing(response);
    return;
  }
  if (request.method === 'GET' && path === `${repository}/releases/${state.release?.id}`) {
    send(response, 200, releaseBody(host));
    return;
  }
  // The list holds the drafts too, for a token that can write, after the published Releases the fixture puts first.
  if (request.method === 'GET' && path === `${repository}/releases`) {
    const size = Number(url.searchParams.get('per_page') ?? 30);
    const start = (Number(url.searchParams.get('page') ?? 1) - 1) * size;
    const others = Array.from({ length: state.otherReleases ?? 0 }, (_unused, index) => ({
      assets: [],
      // The first is a draft of another tag, which no command may take for its own.
      draft: index === 0,
      id: 1000 + index,
      tag_name: `other/v0.0.${index}`,
      upload_url: `http://${host}/github/uploads/other`,
    }));
    const visible =
      state.release && (!state.release.draft || request.headers.authorization !== undefined);
    const all = visible ? [...others, releaseBody(host)] : others;
    send(response, 200, all.slice(start, start + size));
    return;
  }
  if (request.method === 'PATCH' && path === `${repository}/releases/${state.release?.id}`) {
    if (!acceptsMakeLatest(response, body)) {
      return;
    }
    writes.push({ body, method: 'PATCH', path });
    state.release.draft = body.draft;
    markLatest(body.make_latest);
    send(response, 200, releaseBody(host));
    return;
  }
  if (request.method === 'GET' && path === `${repository}/releases/${state.release?.id}/assets`) {
    // GitHub pages the assets list, and a client that wants the whole list asks for a page large enough to hold it.
    const size = Number(url.searchParams.get('per_page') ?? 30);
    send(response, 200, releaseAssets().slice(0, size));
    return;
  }
  // An asset's bytes, which GitHub serves at the asset's API URL to a request that accepts a binary.
  if (
    request.method === 'GET' &&
    path.startsWith(`${repository}/releases/assets/`) &&
    request.headers.accept === 'application/octet-stream'
  ) {
    const id = Number(path.slice(`${repository}/releases/assets/`.length));
    const found = state.release?.assets.find((asset) => asset.id === id);
    if (found?.content === undefined) {
      missing(response);
      return;
    }
    response.writeHead(200, { 'content-type': 'application/octet-stream' });
    response.end(Buffer.from(found.content, 'utf8'));
    return;
  }
  if (request.method === 'DELETE' && path.startsWith(`${repository}/releases/assets/`)) {
    const id = Number(path.slice(`${repository}/releases/assets/`.length));
    writes.push({ method: 'DELETE', path });
    state.release.assets = state.release.assets.filter((asset) => asset.id !== id);
    response.writeHead(204);
    response.end();
    return;
  }
  missing(response);
}

function upload(request, response, url, body) {
  const name = url.searchParams.get('name');
  if (state.refuseWrite === writes.length + 1) {
    // GitHub keeps an unfinished asset of an upload that broke off.
    state.release.assets = [...state.release.assets, { id: 400, name, size: 0, state: 'starter' }];
  }
  if (refusesWrite(response)) {
    return;
  }
  writes.push({
    contentType: request.headers['content-type'],
    method: 'POST',
    name,
    path: url.pathname,
    size: body.length,
  });
  // GitHub reports the SHA-256 digest of each asset it stores.
  const asset = {
    content: body.toString('utf8'),
    digest: sha256Digest(body),
    id: 500 + state.release.assets.length,
    name,
    size: body.length,
    state: 'uploaded',
  };
  state.release.assets = [...state.release.assets, asset];
  const { content: _content, ...reported } = asset;
  send(response, 201, reported);
}

function collect(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  const host = request.headers.host ?? 'localhost';
  try {
    const raw = await collect(request);
    if (url.pathname === '/state') {
      const release = state.release && {
        assets: releaseAssets().map(({ name, state: uploadState }) => ({
          name,
          state: uploadState,
        })),
        draft: state.release.draft === true,
      };
      send(response, 200, { heldPackumentRequests, latestTag, release, tarballRequests, writes });
    } else if (url.pathname.startsWith('/registry/')) {
      registry(request, response, url.pathname.slice('/registry'.length), host);
    } else if (url.pathname.startsWith('/github/uploads/')) {
      upload(request, response, url, raw);
    } else if (url.pathname.startsWith('/github/')) {
      const body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : undefined;
      if (request.method !== 'GET' && refusesWrite(response)) {
        return;
      }
      github(request, response, url, host, body);
    } else {
      missing(response);
    }
  } catch (error) {
    response.writeHead(500, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ message: String(error) }));
  }
});

const retryableListenCodes = new Set(['ENOBUFS', 'EADDRNOTAVAIL', 'EADDRINUSE']);
const maxListenAttempts = 5;

// Listens on a free loopback port, announcing it on stdout once it is listening.
// Socket pressure can make listen fail transiently, so retryable codes try again with a growing delay.
// The last failed attempt, or any other error, goes to stderr with a non-zero exit so the harness reports it.
let attemptNumber = 0;

function onListenError(error) {
  if (retryableListenCodes.has(error.code) && attemptNumber < maxListenAttempts) {
    setTimeout(listen, 50 * attemptNumber);
    return;
  }
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exit(1);
}

function listen() {
  attemptNumber += 1;
  server.once('error', onListenError);
  server.listen(0, '127.0.0.1');
}

server.once('listening', () => {
  server.removeListener('error', onListenError);
  process.stdout.write(`${JSON.stringify({ port: server.address().port })}\n`);
});

listen();
