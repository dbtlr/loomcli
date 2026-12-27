#!/usr/bin/env node
/**
 * Publishes the Rust crates and records their release, for release-rust.yml, the pull request guard,
 * and a maintainer who publishes by hand. rust/docs/maintaining/release.md is the procedure.
 *
 * It acts on the Git checkout that holds the working directory, wherever this file is, because the
 * workflow runs the scripts of the commit that started it on the sources of the release commit.
 * Every write reads first, so a repeated run finishes what is missing and changes nothing else.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const usage = `Usage: release.mjs <command>

  commit
      Print the release commit, which set the version HEAD carries.
  plan [--index <url>]
      Read what the release still misses, and check the release commit when anything is.
  package --sums <file> [--no-verify] [--registry <name>]
      Package the crates at the release commit, and write the SHA-256 of each one to the file.
  publish --sums <file> [--check-only] [--limit <n>] [--registry <name> --index <url>]
      Compare the packages with the file and the index, then publish the crates the index misses.
  record --notes <file> [--dry-run] [--registry <name> --index <url>]
      Create the tag and the GitHub Release, once the index lists every crate as packaged here.
  guard --base <commit> [--head <commit>] --title <text>
      Check the version a pull request carries, and everything a release pull request pins to it.
`;

const githubRepository = 'dbtlr/loomcli';

/** The published crates, each after the ones it depends on. The tests hold it to the manifests. */
const crates = [
  'loomcli-style',
  'loomcli-derive',
  'loomcli-core',
  'loomcli-validators',
  'loomcli-mcp',
  'loomcli-plugins',
  'loomcli-prompts',
  'loomcli-testing',
];

/** The published crates another one depends on, which `[workspace.dependencies]` versions. */
const requirements = [
  'loomcli-core',
  'loomcli-derive',
  'loomcli-mcp',
  'loomcli-plugins',
  'loomcli-style',
  'loomcli-validators',
];

const cratesIoIndex = 'https://index.crates.io';
const indexTimeout = 30_000;

/** How often, and how far apart in milliseconds, record reads what a write may take time to show. */
const readAttempts = 12;
const readInterval = 10_000;

/** A failed check or operation, whose message says what is wrong and what to do. */
class Failure extends Error {}

/** Arguments no command takes. */
class InvalidArguments extends Error {}

/** Runs a program with its arguments as an array, so no shell ever reads a value. */
function runProgram(program, args, options) {
  const result = spawnSync(program, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  if (result.error !== undefined) {
    throw new Failure(
      `${program} did not run (${result.error.message}). Check that it is installed and on PATH, then run this again.`,
    );
  }
  return result;
}

function git(cwd, args) {
  const result = runProgram('git', args, { cwd });
  if (result.status !== 0) {
    throw new Failure(
      `git ${args[0]} failed: ${result.stderr.trim()}\nCorrect that in the checkout, then run this again.`,
    );
  }
  return result.stdout;
}

function findRepository() {
  return git(process.cwd(), ['rev-parse', '--show-toplevel']).replace(/\n$/u, '');
}

function resolveCommit(repository, revision) {
  const { status, stdout } = runProgram(
    'git',
    ['rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`],
    { cwd: repository },
  );
  if (status !== 0) {
    throw new Failure(
      `This checkout has no commit "${revision}". Fetch it, or name another, then run this again.`,
    );
  }
  return stdout.trim();
}

/** A file's text at a commit, or undefined when the commit has no such file. */
function readAt(repository, commit, path) {
  const entry = git(repository, ['ls-tree', '-z', commit, '--', path]);
  return entry === '' ? undefined : git(repository, ['cat-file', 'blob', entry.split(/[ \t]/u)[2]]);
}

/** The lines of one table of a TOML file. */
function tomlTable(text, name) {
  const lines = [];
  let inside = false;
  for (const line of text.split('\n').map((each) => each.trim())) {
    if (line.startsWith('[')) {
      inside = line.replace(/\s*#.*$/u, '') === `[${name}]`;
    } else if (inside) {
      lines.push(line);
    }
  }
  return lines;
}

/** The version of `[workspace.package]` at a commit, or undefined when it holds none to read. */
function workspaceVersion(repository, commit) {
  const manifest = readAt(repository, commit, 'rust/Cargo.toml') ?? '';
  return tomlTable(manifest, 'workspace.package')
    .map((line) => /^version\s*=\s*"([^"]+)"/u.exec(line)?.[1])
    .find((version) => version !== undefined);
}

/** The version of each requirement on a published crate at a commit, undefined where it has none. */
function requirementVersions(repository, commit) {
  const manifest = readAt(repository, commit, 'rust/Cargo.toml') ?? '';
  const lines = tomlTable(manifest, 'workspace.dependencies');
  return new Map(
    requirements.map((crate) => {
      const entry = lines.find((line) => line.split(/[\s=]/u)[0] === crate) ?? '';
      return [crate, /^[^#]*[{,]\s*version\s*=\s*"([^"]+)"/u.exec(entry)?.[1]];
    }),
  );
}

/**
 * The version HEAD carries, and the first-parent commit that set it. Everything published, checked,
 * and tagged comes from that commit, whatever landed after it.
 */
function findRelease(repository) {
  if (git(repository, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Failure(
      'This checkout is shallow, so the commit that set the version may be missing. Run git fetch --unshallow, then run this again.',
    );
  }
  const commits = git(repository, ['rev-list', '--first-parent', 'HEAD']).trim().split('\n');
  const version = workspaceVersion(repository, commits[0]);
  if (version === undefined || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Failure(
      'rust/Cargo.toml at HEAD has no version to read in [workspace.package]. Write it there as version = "<major>.<minor>.<patch>".',
    );
  }
  const commit = commits.find((_, index) => {
    const parent = commits[index + 1];
    return parent === undefined || workspaceVersion(repository, parent) !== version;
  });
  return { commit, version };
}

/** The text of a crate's index file, or undefined when the index has no such crate. */
async function readIndexFile(index, crate) {
  const url = new URL(`${index.replace(/\/+$/u, '')}/lo/om/${crate}`);
  if (url.protocol === 'file:') {
    try {
      return readFileSync(url, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
  }
  const response = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(indexTimeout),
  });
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`the index answered ${response.status}`);
  }
  return response.text();
}

/** The checksum the index lists for a crate at a version, or undefined when it lists none. */
async function readChecksum(index, crate, version) {
  try {
    const text = (await readIndexFile(index, crate)) ?? '';
    const entry = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line))
      .find((each) => each.vers === version);
    if (entry !== undefined && !/^[0-9a-f]{64}$/u.test(entry.cksum)) {
      throw new Error(`the entry for ${version} has no checksum`);
    }
    return entry?.cksum;
  } catch (error) {
    throw new Failure(
      `${crate} could not be read from the index at ${index} (${error.cause?.message ?? error.message}), so whether ${version} is published is unknown. Run this again once the index answers.`,
    );
  }
}

/** Each crate with the checksum the index lists for it, in publishing order. */
async function readIndex(index, version) {
  const checksums = await Promise.all(crates.map((crate) => readChecksum(index, crate, version)));
  return new Map(crates.map((crate, position) => [crate, checksums[position]]));
}

/**
 * Reads one GitHub API path, or posts a body to it. A read that finds nothing gives undefined, and
 * every other refusal fails. `forbiddenAdvice` says what to do about a 403 that signing in cannot
 * mend.
 */
function github(path, body, forbiddenAdvice) {
  const url = `repos/${githubRepository}/${path}`;
  const { stderr, stdout } = runProgram(
    'gh',
    ['api', '--include', ...(body === undefined ? [] : ['--method', 'POST', '--input', '-']), url],
    { input: body === undefined ? '' : JSON.stringify(body) },
  );
  const [, status, answer] =
    /^HTTP\/[\d.]+ (\d{3})[^\n]*\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*)$/u.exec(stdout) ?? [];
  if (status === '404' && body === undefined) {
    return undefined;
  }
  if (!status?.startsWith('2')) {
    const advice =
      (status === '403' ? forbiddenAdvice : undefined) ??
      `Check that gh is signed in with access to ${githubRepository}, then run this again.`;
    throw new Failure(
      `GitHub refused ${path} (${status ?? 'no answer'}): ${stderr.trim()}\n${advice}`,
    );
  }
  return JSON.parse(answer);
}

const tagOf = (version) => `rust/v${version}`;

/** The commit a tag names on GitHub, through its tag object, or undefined when there is no tag. */
function readTagCommit(tag) {
  let target = github(`git/ref/tags/${tag}`)?.object;
  while (target?.type === 'tag') {
    const object = github(`git/tags/${target.sha}`);
    if (object === undefined) {
      throw new Failure(`GitHub has the tag ${tag} and not its tag object. Run this again.`);
    }
    target = object.object;
  }
  return target?.sha;
}

const hasRelease = (tag) => github(`releases/tags/${tag}`) !== undefined;

const wrongTag = (tag, found, commit) =>
  `The tag ${tag} names ${found}, and the release commit is ${commit}. Settle which source the version was published from before you publish or record anything.`;

/**
 * Checks what a cut pins to its version, and returns a sentence for each file that names another:
 * the repository links of the crates' READMEs, and the authoring skill's version.
 */
function checkPins(repository, commit, version) {
  const tag = tagOf(version);
  const failures = [];
  for (const crate of crates) {
    const path = `rust/crates/${crate}/README.md`;
    const readme = readAt(repository, commit, path);
    if (readme === undefined) {
      failures.push(`${path} is missing. Restore it, because crates.io shows it.`);
    }
    const links = (readme ?? '').matchAll(
      /github\.com\/dbtlr\/loomcli\/((?:blob|tree)\/([^\s()<>[\]"'#?]*))/giu,
    );
    for (const [, link, target] of links) {
      if (target !== tag && !target.startsWith(`${tag}/`)) {
        failures.push(`${path} links to ${link}. Link to ${tag} instead, as the cut does.`);
      }
    }
  }
  const path = 'rust/skills/loom-rust/SKILL.md';
  const [, frontmatter = ''] =
    /^---\n([\s\S]*?\n)---\n/u.exec(readAt(repository, commit, path) ?? '') ?? [];
  const [, skill = 'no version'] =
    /^metadata:\n(?:[ \t]+.*\n)*?[ \t]+version:[ \t]*"?([^"\s]+)"?[ \t]*\n/mu.exec(frontmatter) ??
    [];
  if (skill !== version) {
    failures.push(`${path} names ${skill} as its metadata.version. Set it to ${version}.`);
  }
  return failures;
}

/** The release of a checkout that is exactly at its release commit. Fails on any other checkout. */
function requireReleaseCheckout(repository) {
  const release = findRelease(repository);
  const head = resolveCommit(repository, 'HEAD');
  if (head !== release.commit) {
    throw new Failure(
      `HEAD is ${head}, and ${release.version} is released from ${release.commit}. Keep this script outside the checkout, run git switch --detach ${release.commit}, then run this again.`,
    );
  }
  // Each crate's LICENSE links to the root file, and cargo writes that file's text into the package.
  const packaged = ['rust', 'LICENSE'];
  const changes = git(repository, [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    ...packaged,
  ]);
  if (changes !== '') {
    throw new Failure(
      `The checkout differs from the release commit:\n${changes.trimEnd()}\nRemove or stash the changes, then run this again.`,
    );
  }
  return release;
}

/** Always names the registry, because cargo's configuration can set another default. */
const registryArguments = (registry = 'crates-io') => ['--registry', registry];

/** Runs cargo in rust/, with its progress on this process's stderr. */
function cargo(repository, args) {
  const { status } = runProgram('cargo', args, {
    cwd: join(repository, 'rust'),
    stdio: ['ignore', 2, 2],
  });
  return status === 0;
}

const packageName = (crate, version) => `${crate}-${version}.crate`;

/**
 * Packages the crates in one cargo run and returns the SHA-256 of each. `verify` also builds each
 * crate from its package, which runs the build scripts of its dependencies.
 */
function packageCrates(repository, version, { registry, verify }) {
  const target = join(repository, 'rust', 'target');
  const files = new Map(
    crates.map((crate) => [crate, join(target, 'package', packageName(crate, version))]),
  );
  const packaged = cargo(repository, [
    'package',
    '--locked',
    ...(verify ? ['-j', '4'] : ['--no-verify']),
    ...registryArguments(registry),
    '--target-dir',
    target,
    ...crates.flatMap((crate) => ['-p', crate]),
  ]);
  if (!packaged) {
    throw new Failure(
      'cargo package failed, and its reason is above. Nothing was uploaded. Correct the cause, then run this again.',
    );
  }
  return new Map(
    [...files].map(([crate, file]) => [
      crate,
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ]),
  );
}

function writePackages({ 'no-verify': unverified = false, registry, sums }) {
  const repository = findRepository();
  const { version } = requireReleaseCheckout(repository);
  const packages = packageCrates(repository, version, { registry, verify: !unverified });
  const lines = [...packages].map(
    ([crate, checksum]) => `${checksum}  ${packageName(crate, version)}\n`,
  );
  writeFileSync(sums, lines.join(''));
  process.stdout.write(lines.join(''));
}

function readInput(path, name) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new Failure(
      `The ${name} could not be read (${error.message}). Write the file as rust/docs/maintaining/release.md shows, then run this again.`,
    );
  }
}

/** Stops unless this checkout's packages are the ones whose checksums the file holds. */
function requireSums(sums, packages, version) {
  const lines = readInput(sums, 'checksums').split('\n');
  const differing = [...packages].filter(
    ([crate, checksum]) => !lines.includes(`${checksum}  ${packageName(crate, version)}`),
  );
  if (differing.length > 0) {
    throw new Failure(
      `${sums} does not hold the checksum of ${differing.map(([crate]) => crate).join(', ')} as packaged here. Nothing was uploaded. Check that both runs used the release commit and the pinned toolchain, then package again.`,
    );
  }
}

/** Stops when the index lists a crate with other bytes than its package. */
function requireSameSource(packages, listed, version) {
  const differing = [...packages].filter(
    ([crate, checksum]) => ![undefined, checksum].includes(listed.get(crate)),
  );
  if (differing.length > 0) {
    const lines = differing.map(
      ([crate, checksum]) =>
        `  ${crate}: the index lists ${listed.get(crate)}, packaged ${checksum}`,
    );
    throw new Failure(
      `${version} was published from another source:\n${lines.join('\n')}\nPublish nothing more until that is settled. rust/docs/maintaining/release.md says how, under "When the workflow stops".`,
    );
  }
}

/** Publishes the crates the index misses, once every package matches the checked checksums. */
async function publish({ 'check-only': checkOnly = false, index, limit, registry, sums }) {
  if (limit !== undefined && !/^[1-9]\d*$/u.test(limit)) {
    throw new InvalidArguments('--limit takes a whole number above zero.');
  }
  const repository = findRepository();
  const { version } = requireReleaseCheckout(repository);
  const packages = packageCrates(repository, version, { registry, verify: false });
  requireSums(sums, packages, version);
  const listed = await readIndex(index, version);
  requireSameSource(packages, listed, version);
  const missing = crates.filter((crate) => listed.get(crate) === undefined);
  process.stdout.write(
    missing.length === 0
      ? `Nothing to publish: the index lists all eight crates at ${version}.\n`
      : `The index misses ${missing.join(', ')} at ${version}.\n`,
  );
  if (checkOnly) {
    return;
  }
  for (const crate of missing.slice(0, limit)) {
    // cargo waits for the index to list the crate, so the next one resolves it.
    const args = [
      'publish',
      '--no-verify',
      '--locked',
      ...registryArguments(registry),
      '-p',
      crate,
    ];
    if (!cargo(repository, args)) {
      throw new Failure(
        `cargo publish failed for ${crate}, and its reason is above. The crates before it are published. Correct the cause, then run this again, which publishes the rest.`,
      );
    }
    process.stdout.write(`Published ${crate} ${version}.\n`);
  }
}

/** Reads until `complete` accepts the result, for a bounded time, and returns the last result. */
async function readUntil(read, complete) {
  for (let attempt = 1; ; attempt += 1) {
    const result = await read();
    if (complete(result) || attempt === readAttempts) {
      return result;
    }
    await sleep(readInterval);
  }
}

async function createTag(tag, version, commit) {
  const object = github('git/tags', {
    message: `Loom CLI for Rust ${version}`,
    object: commit,
    tag,
    type: 'commit',
  });
  github(
    'git/refs',
    { ref: `refs/tags/${tag}`, sha: object.sha },
    'GitHub can refuse a tag on a commit when main has changed a workflow file since. The crates are published. rust/docs/maintaining/release.md says how to finish, under "When the workflow stops".',
  );
  // A Release for a tag GitHub does not show yet would create that tag on the head of main.
  const created = await readUntil(
    () => readTagCommit(tag),
    (found) => found !== undefined,
  );
  if (created !== commit) {
    throw new Failure(
      `The tag ${tag} was created, and GitHub shows ${created ?? 'no commit'} for it. Run this again to create the Release.`,
    );
  }
}

/** Creates the tag and the Release that are missing, once the index holds what was packaged here. */
async function record({ 'dry-run': dryRun = false, index, notes, registry }) {
  const repository = findRepository();
  const { commit, version } = requireReleaseCheckout(repository);
  const tag = tagOf(version);
  const packages = packageCrates(repository, version, { registry, verify: false });
  const listed = await readUntil(
    () => readIndex(index, version),
    (found) => ![...found.values()].includes(undefined),
  );
  requireSameSource(packages, listed, version);
  const missing = crates.filter((crate) => listed.get(crate) === undefined);
  if (missing.length > 0) {
    throw new Failure(
      `The index does not list ${missing.join(', ')} at ${version}, so nothing was recorded. Publish what is missing, or run this again once the index lists it.`,
    );
  }

  const tagged = readTagCommit(tag);
  if (tagged !== undefined && tagged !== commit) {
    throw new Failure(wrongTag(tag, tagged, commit));
  }
  const released = hasRelease(tag);
  const text = released ? '' : readInput(notes, 'notes');
  if (!released && text.trim() === '') {
    throw new Failure(
      `The notes in ${notes} are empty. Write them with loom changelog notes ${version}, then run this again.`,
    );
  }

  const report = (made, line) =>
    process.stdout.write(`${made ? 'Kept' : dryRun ? 'Would create' : 'Created'} ${line}\n`);
  if (tagged === undefined && !dryRun) {
    await createTag(tag, version, commit);
  }
  report(tagged !== undefined, `the tag ${tag} on ${commit}.`);
  if (!released && !dryRun) {
    // loom's installer reads the latest Release, which belongs to the loom tool's releases.
    github('releases', {
      body: text,
      draft: false,
      make_latest: 'false',
      name: tag,
      prerelease: false,
      tag_name: tag,
    });
  }
  report(released, `the GitHub Release ${tag}.`);
}

function printCommit() {
  process.stdout.write(`${findRelease(findRepository()).commit}\n`);
}

/** Decides what the workflow's other jobs do, and stops a release whose commit is not ready. */
async function plan({ index }) {
  const repository = findRepository();
  const { commit, version } = findRelease(repository);
  const tag = tagOf(version);
  const listed = await readIndex(index, version);
  const tagged = readTagCommit(tag);
  const released = hasRelease(tag);
  const missesCrate = [...listed.values()].includes(undefined);
  const missesRecord = tagged === undefined || !released;
  const lines = [
    `${tag}, set by ${commit}`,
    ...crates.map(
      (crate) => `  ${crate} ${listed.get(crate) === undefined ? 'is missing' : 'is published'}`,
    ),
    `  The tag ${tagged === undefined ? 'is missing' : `names ${tagged}`}`,
    `  The GitHub Release ${released ? 'exists' : 'is missing'}`,
  ];
  if (!missesCrate && !missesRecord) {
    lines.push('Nothing is missing.');
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  if (missesCrate || missesRecord) {
    const failures = checkPins(repository, commit, version);
    if (tagged !== undefined && tagged !== commit) {
      failures.push(wrongTag(tag, tagged, commit));
    }
    if (failures.length > 0) {
      throw new Failure(`The release commit ${commit} cannot be released:\n${failures.join('\n')}`);
    }
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${version}\npublish=${missesCrate}\nrecord=${missesRecord}\nnotes=${!released}\n`,
    );
  }
}

const releasePrefix = 'chore(rust): Release';
const releaseForm =
  /^chore\(rust\): Release rust\/v((?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}) - \S.*$/u;

/** Whether a stable version comes after another one, which may be a prerelease. */
function isAbove(version, earlier) {
  const [next, last] = [version, earlier].map((each) => each.split('-')[0].split('.').map(Number));
  const position = next.findIndex((part, index) => part !== last[index]);
  return position === -1 ? earlier.includes('-') : next[position] > last[position];
}

/** The rules of a pull request that releases nothing: the version stays as it is. */
function checkOrdinary(repository, base, head) {
  const advice = `Restore it, or give the pull request the title of a release, ${releasePrefix} rust/v<version> - <description>.`;
  const before = new Map([
    ['The version in [workspace.package]', workspaceVersion(repository, base)],
    ...requirementVersions(repository, base),
  ]);
  const now = [
    workspaceVersion(repository, head),
    ...requirementVersions(repository, head).values(),
  ];
  return [...before].flatMap(([name, version], index) =>
    version === now[index]
      ? []
      : [
          `${name} changes from ${version ?? 'no version'} to ${now[index] ?? 'no version'} in rust/Cargo.toml. ${advice}`,
        ],
  );
}

/** The rules of a pull request whose merge publishes a version. */
function checkRelease(repository, base, head, title) {
  const failures = [];
  const carried = workspaceVersion(repository, head);
  const titled = releaseForm.exec(title)?.[1];
  if (titled === undefined) {
    failures.push(
      `The title begins with ${releasePrefix} and is not a release's title. Write it as ${releasePrefix} rust/v<version> - <description>, with a stable version.`,
    );
  }
  // Without a version in the title, the other checks hold the pull request to the one it carries.
  const version = titled ?? carried ?? 'an unknown version';
  if (carried !== version) {
    failures.push(
      `[workspace.package] in rust/Cargo.toml has ${carried ?? 'no version'}. Set it to ${version}, the title's version.`,
    );
  }
  for (const [crate, required] of requirementVersions(repository, head)) {
    if (required !== version) {
      failures.push(
        `The requirement on ${crate} in rust/Cargo.toml has ${required ?? 'no version'}. Set it to ${version}.`,
      );
    }
  }
  const previous = workspaceVersion(repository, base);
  if (previous === undefined || !isAbove(version, previous)) {
    failures.push(
      `${version} is not above ${previous ?? 'a version at the merge base'}. Cut a version that is.`,
    );
  }
  const tag = tagOf(version);
  if (git(repository, ['for-each-ref', `refs/tags/${tag}`]) !== '') {
    failures.push(`The tag ${tag} exists. Cut a version that has no tag.`);
  }
  const changelog = readAt(repository, head, 'rust/CHANGELOG.md') ?? '';
  if (!changelog.split('\n').some((line) => line.startsWith(`## v${version} `))) {
    failures.push(
      `rust/CHANGELOG.md has no section for ${version}. Cut the version with loom changelog write.`,
    );
  }
  const pending = git(repository, ['ls-tree', '--name-only', '-z', head, '--', 'rust/.changes/'])
    .split('\0')
    .filter((path) => path !== '' && !/\/(?:README\.md|\.[^/]*)$/u.test(path));
  for (const path of pending) {
    failures.push(`${path} is still pending. Cut the version again, so its notes hold the entry.`);
  }
  return [...failures, ...checkPins(repository, head, version)];
}

/** Checks a pull request from Git objects alone, and names every check it fails. */
function guard({ base, head, title }) {
  const repository = findRepository();
  const from = resolveCommit(repository, base);
  const to = resolveCommit(repository, head);
  const mergeBase = git(repository, ['merge-base', from, to]).trim();
  const failures = title.startsWith(releasePrefix)
    ? checkRelease(repository, mergeBase, to, title)
    : checkOrdinary(repository, mergeBase, to);
  if (failures.length > 0) {
    throw new Failure(failures.join('\n'));
  }
  process.stdout.write('Rust release checks passed.\n');
}

/** Where a command that publishes reads and writes: crates.io, or a registry on this computer. */
const registryOptions = { index: { type: 'string' }, registry: { type: 'string' } };

const indexOption = { default: cratesIoIndex, type: 'string' };

const commands = {
  commit: { options: {}, run: printCommit },
  guard: {
    options: {
      base: { type: 'string' },
      head: { default: 'HEAD', type: 'string' },
      title: { type: 'string' },
    },
    required: ['base', 'title'],
    run: guard,
  },
  package: {
    options: {
      'no-verify': { type: 'boolean' },
      registry: { type: 'string' },
      sums: { type: 'string' },
    },
    required: ['sums'],
    run: writePackages,
  },
  plan: { options: { index: indexOption }, run: plan },
  publish: {
    options: {
      ...registryOptions,
      'check-only': { type: 'boolean' },
      limit: { type: 'string' },
      sums: { type: 'string' },
    },
    required: ['sums'],
    run: publish,
  },
  record: {
    options: {
      ...registryOptions,
      'dry-run': { type: 'boolean' },
      notes: { type: 'string' },
    },
    required: ['notes'],
    run: record,
  },
};

async function main([name, ...args]) {
  if (name === '--help') {
    process.stdout.write(usage);
    return;
  }
  if (!Object.hasOwn(commands, name ?? '')) {
    throw new InvalidArguments(name === undefined ? 'Name a command.' : `No command "${name}".`);
  }
  const command = commands[name];
  let values;
  try {
    ({ values } = parseArgs({ args, options: command.options }));
  } catch (error) {
    throw new InvalidArguments(error.message);
  }
  const missing = command.required?.find((option) => values[option] === undefined);
  if (missing !== undefined) {
    throw new InvalidArguments(`${name} needs --${missing}.`);
  }
  if (values.index !== undefined && !/^(?:https?|file):\/\//u.test(values.index)) {
    throw new InvalidArguments('--index takes an http://, https://, or file:// URL.');
  }
  // One without the other would compare with one registry and publish to another.
  if (command.options.index === registryOptions.index) {
    if ((values.index === undefined) !== (values.registry === undefined)) {
      throw new InvalidArguments(
        '--registry and --index name one registry, so give both or neither.',
      );
    }
    values.index ??= cratesIoIndex;
  }
  await command.run(values);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const invalid = error instanceof InvalidArguments;
  process.stderr.write(`${error.message}\n${invalid ? `\n${usage}` : ''}`);
  process.exitCode = invalid ? 2 : 1;
}
