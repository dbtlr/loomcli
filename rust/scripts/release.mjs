#!/usr/bin/env node
/**
 * Publishes the Rust crates and records their release, for release-rust.yml, the pull request guard,
 * and a maintainer who publishes by hand. rust/docs/maintaining/release.md is the procedure.
 *
 * With --unit launcher it publishes the Cargo launcher instead, for release.yml, once the loom tool of
 * the same version is released. docs/maintaining/release-workflow.md is that procedure.
 *
 * It acts on the Git checkout that holds the working directory, wherever this file is, because the
 * workflow runs the scripts of the commit that started it on the sources of the release commit.
 * Every write reads first, so a repeated run finishes what is missing and changes nothing else.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

commit, plan, package, and publish take --unit launcher, which acts on the Cargo launcher alone. Its
package is also installed, and both of its commands run, unless --no-verify is given.
`;

const githubRepository = 'dbtlr/loomcli';

/** The published libraries, each after the ones it depends on. The tests hold it to the manifests. */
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

const launcherAdvice =
  'docs/maintaining/release-workflow.md says how to go on, under "When the launcher stops".';

/**
 * What one release publishes: its crates, the table of the manifest that holds their version, and what
 * to do when they cannot be packaged or differ from the checked ones.
 */
const libraries = {
  crates,
  differs:
    'Check that both runs used the release commit and the pinned toolchain, then package again.',
  manifest: 'rust/Cargo.toml',
  table: 'workspace.package',
  unpackaged: 'Correct the cause, then run this again.',
};
const launcher = {
  crates: ['loomcli'],
  differs: `A newer loomcli-style on crates.io changes the package too. Re-run every job, because the failed one alone compares with the old checksum again. ${launcherAdvice}`,
  manifest: 'rust/launcher/Cargo.toml',
  table: 'package',
  unpackaged: launcherAdvice,
};
const units = { launcher, libraries };

/** The loom tool, whose version the launcher carries and whose Release holds the binaries it runs. */
const toolManifest = 'typescript/packages/loom/package.json';
const toolBinaries = [
  'loom-darwin-arm64',
  'loom-darwin-x64',
  'loom-linux-arm64',
  'loom-linux-arm64-musl',
  'loom-linux-x64',
  'loom-linux-x64-musl',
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

/** The version a unit's manifest carries at a commit, or undefined when it holds none to read. */
function versionAt(repository, commit, { manifest, table }) {
  return tomlTable(readAt(repository, commit, manifest) ?? '', table)
    .map((line) => /^version\s*=\s*"([^"]+)"/u.exec(line)?.[1])
    .find((version) => version !== undefined);
}

const workspaceVersion = (repository, commit) => versionAt(repository, commit, libraries);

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
 * The version a unit carries at HEAD, and the first-parent commit that set it. Everything published,
 * checked, and tagged comes from that commit, whatever landed after it.
 */
function findRelease(repository, unit = libraries) {
  if (git(repository, ['rev-parse', '--is-shallow-repository']).trim() === 'true') {
    throw new Failure(
      'This checkout is shallow, so the commit that set the version may be missing. Run git fetch --unshallow, then run this again.',
    );
  }
  const commits = git(repository, ['rev-list', '--first-parent', 'HEAD']).trim().split('\n');
  const version = versionAt(repository, commits[0], unit);
  if (version === undefined || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Failure(
      `${unit.manifest} at HEAD has no version to read in [${unit.table}]. Write it there as version = "<major>.<minor>.<patch>".`,
    );
  }
  const commit = commits.find((_, index) => {
    const parent = commits[index + 1];
    return parent === undefined || versionAt(repository, parent, unit) !== version;
  });
  return { commit, version };
}

/** The bytes at a registry's URL, which a registry on this computer can give as a file, or undefined. */
async function readRegistry(url) {
  if (url.protocol === 'file:') {
    try {
      return readFileSync(url);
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
    throw new Error(`${url.host} answered ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

const indexFile = (index, path) => new URL(`${index.replace(/\/+$/u, '')}/${path}`);

/** Every version the index lists for a crate. */
async function readEntries(index, crate) {
  const text = (await readRegistry(indexFile(index, `lo/om/${crate}`)))?.toString('utf8') ?? '';
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

/** Runs a read of the registry, and says what stays unknown when it fails. */
async function requireRead(read, subject, unknown) {
  try {
    return await read();
  } catch (error) {
    throw new Failure(
      `${subject} (${error.cause?.message ?? error.message}), so ${unknown} is unknown. Run this again once the index answers.`,
    );
  }
}

/** The checksum the index lists for a crate at a version, or undefined when it lists none. */
function readChecksum(index, crate, version) {
  return requireRead(
    async () => {
      const entry = (await readEntries(index, crate)).find((each) => each.vers === version);
      if (entry !== undefined && !/^[0-9a-f]{64}$/u.test(entry.cksum)) {
        throw new Error(`the entry for ${version} has no checksum`);
      }
      return entry?.cksum;
    },
    `${crate} could not be read from the index at ${index}`,
    `whether ${version} is published`,
  );
}

/** Each crate with the checksum the index lists for it, in publishing order. */
async function readIndex(index, version) {
  const checksums = await Promise.all(crates.map((crate) => readChecksum(index, crate, version)));
  return new Map(crates.map((crate, position) => [crate, checksums[position]]));
}

/**
 * Reads the text at one GitHub API path, or posts a body to it. A read that finds nothing gives
 * undefined, and every other refusal fails. `forbiddenAdvice` says what to do about a 403 that signing
 * in cannot mend.
 */
function githubText(path, { accept, body, forbiddenAdvice } = {}) {
  const url = `repos/${githubRepository}/${path}`;
  const { stderr, stdout } = runProgram(
    'gh',
    [
      'api',
      '--include',
      ...(accept === undefined ? [] : ['--header', `Accept: ${accept}`]),
      ...(body === undefined ? [] : ['--method', 'POST', '--input', '-']),
      url,
    ],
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
  return answer;
}

/** Reads one GitHub API path as JSON, or posts a body to it, as githubText does. */
function github(path, body, forbiddenAdvice) {
  const answer = githubText(path, { body, forbiddenAdvice });
  return answer === undefined ? undefined : JSON.parse(answer);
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
function requireReleaseCheckout(repository, unit = libraries) {
  const release = findRelease(repository, unit);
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

const packageFile = (repository, crate, version) =>
  join(repository, 'rust', 'target', 'package', packageName(crate, version));

/**
 * Packages the crates in one cargo run and returns the SHA-256 of each. `verify` also builds each
 * crate from its package, which runs the build scripts of its dependencies.
 */
function packageCrates(repository, version, { registry, unit = libraries, verify }) {
  const target = join(repository, 'rust', 'target');
  const files = new Map(
    unit.crates.map((crate) => [crate, packageFile(repository, crate, version)]),
  );
  const packaged = cargo(repository, [
    'package',
    '--locked',
    ...(verify ? ['-j', '4'] : ['--no-verify']),
    ...registryArguments(registry),
    '--target-dir',
    target,
    ...unit.crates.flatMap((crate) => ['-p', crate]),
  ]);
  if (!packaged) {
    throw new Failure(
      `cargo package failed, and its reason is above. Nothing was uploaded. ${unit.unpackaged}`,
    );
  }
  return new Map(
    [...files].map(([crate, file]) => [
      crate,
      createHash('sha256').update(readFileSync(file)).digest('hex'),
    ]),
  );
}

/**
 * Installs the launcher from its package in a folder of its own, and runs both commands there. With no
 * project and an empty cache, the first prints its version only after it fetched and verified the
 * released binary, as it does for an operator. The second runs that binary from the cache.
 */
function tryLauncher(repository, version) {
  const folder = mkdtempSync(join(tmpdir(), 'loomcli-'));
  try {
    const home = join(folder, 'home');
    mkdirSync(home);
    const file = packageFile(repository, 'loomcli', version);
    const unpacked = runProgram('tar', ['-xzf', file, '-C', folder]);
    const root = join(folder, 'install');
    const source = join(folder, `loomcli-${version}`);
    if (
      unpacked.status !== 0 ||
      !cargo(repository, ['install', '--locked', '-j', '4', '--path', source, '--root', root])
    ) {
      throw new Failure(
        `The packaged launcher does not install, and the reason is above. Nothing was uploaded. ${launcherAdvice}`,
      );
    }
    for (const [name, ...args] of [
      ['loom', '--version'],
      ['cargo-loom', 'loom', '--version'],
    ]) {
      const { stderr, stdout } = runProgram(join(root, 'bin', name), args, {
        cwd: home,
        env: { HOME: home, PATH: process.env.PATH },
      });
      if (stdout.trim() !== `loom v${version}`) {
        throw new Failure(
          `The installed ${[name, ...args].join(' ')} printed "${`${stdout}${stderr}`.trim()}" in place of "loom v${version}". Nothing was uploaded. ${launcherAdvice}`,
        );
      }
    }
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
}

function writePackages({ 'no-verify': unverified = false, registry, sums, unit }) {
  const repository = findRepository();
  const { version } = requireReleaseCheckout(repository, unit);
  // Installing the launcher builds it from its package, so cargo need not build it there first.
  const verify = !unverified && unit === libraries;
  const packages = packageCrates(repository, version, { registry, unit, verify });
  if (!unverified && unit === launcher) {
    tryLauncher(repository, version);
  }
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
function requireSums(sums, packages, version, unit = libraries) {
  const lines = readInput(sums, 'checksums').split('\n');
  const differing = [...packages].filter(
    ([crate, checksum]) => !lines.includes(`${checksum}  ${packageName(crate, version)}`),
  );
  if (differing.length > 0) {
    throw new Failure(
      `${sums} does not hold the checksum of ${differing.map(([crate]) => crate).join(', ')} as packaged here. Nothing was uploaded. ${unit.differs}`,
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

/** Hands values to the steps after this one, in a workflow. */
function writeOutputs(outputs) {
  if (process.env.GITHUB_OUTPUT) {
    const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`);
    appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''));
  }
}

/** Uploads one crate. cargo waits for the index to list it, so the next one resolves it. */
function upload(repository, crate, registry, advice) {
  const args = ['publish', '--no-verify', '--locked', ...registryArguments(registry), '-p', crate];
  if (!cargo(repository, args)) {
    throw new Failure(`cargo publish failed for ${crate}, and its reason is above. ${advice}`);
  }
}

/**
 * Whether the index lists the launcher's version. A crate it lists must be the one packaged from the
 * launcher's commit. The commit cargo records in it says so, where a checksum would not: it also
 * changes with the versions of loomcli-style on crates.io.
 */
async function isLauncherPublished(index, { commit, version }) {
  const listed = await readChecksum(index, 'loomcli', version);
  if (listed === undefined) {
    return false;
  }
  const bytes = await requireRead(
    async () => {
      const { dl } = JSON.parse(await readRegistry(indexFile(index, 'config.json')));
      const address = dl.includes('{crate}') ? dl : `${dl}/{crate}/{version}/download`;
      const url = address.replaceAll('{crate}', 'loomcli').replaceAll('{version}', version);
      const file = await readRegistry(new URL(url));
      if (file === undefined || createHash('sha256').update(file).digest('hex') !== listed) {
        throw new Error('the download does not have the checksum the index lists');
      }
      return file;
    },
    `loomcli ${version} could not be downloaded from the registry of ${index}`,
    'which commit it was packaged from',
  );
  const recorded = runProgram('tar', ['-xzOf', '-', `loomcli-${version}/.cargo_vcs_info.json`], {
    input: bytes,
  });
  const { git: source, path_in_vcs: folder } =
    recorded.status === 0 ? JSON.parse(recorded.stdout) : {};
  const wrong =
    source === undefined
      ? 'records no commit'
      : source.sha1 !== commit
        ? `was packaged from ${source.sha1}`
        : source.dirty
          ? 'was packaged from a changed checkout'
          : folder !== 'rust/launcher'
            ? `was packaged from the folder ${folder}`
            : undefined;
  if (wrong !== undefined) {
    throw new Failure(
      `The published loomcli ${version} ${wrong}, and the launcher's commit is ${commit}. Publish nothing more at this version. ${launcherAdvice}`,
    );
  }
  return true;
}

/** Whether cargo accepts a listed version for a requirement such as "0.23.0", a stable version. */
function satisfies(listed, required) {
  const [found, needed] = [listed, required].map((each) => each.split('.').map(Number));
  if (found.length !== 3 || found.some(Number.isNaN)) {
    return false;
  }
  // The first part above zero, and each part before it, stay as they are.
  const fixed = needed.findIndex((part) => part > 0);
  const kept = needed.slice(0, fixed === -1 ? 3 : fixed + 1);
  return (
    kept.every((part, position) => part === found[position]) &&
    (listed === required || isAbove(listed, required))
  );
}

/** What the tool's GitHub Release lacks of the binaries a launcher downloads, a sentence for each. */
function checkToolBinaries(tag, assets) {
  const finished = new Map(
    assets
      .filter(({ size, state }) => state === 'uploaded' && size > 0)
      .map((each) => [each.name, each]),
  );
  const failures = [...toolBinaries, 'SHA256SUMS']
    .filter((name) => !finished.has(name))
    .map((name) => `The GitHub Release ${tag} lacks ${name}, or its upload did not finish.`);
  const sums = finished.get('SHA256SUMS');
  if (sums === undefined) {
    return failures;
  }
  const listing =
    githubText(`releases/assets/${sums.id}`, { accept: 'application/octet-stream' }) ?? '';
  const lines = listing.split('\n').map((line) => /^([0-9a-f]{64}) [ *](.+)$/u.exec(line) ?? []);
  for (const name of toolBinaries.filter((each) => finished.has(each))) {
    const listed = [...new Set(lines.filter((line) => line[2] === name).map((line) => line[1]))];
    const { digest } = finished.get(name);
    if (listed.length !== 1 || `sha256:${listed[0]}` !== digest) {
      failures.push(
        `SHA256SUMS in the GitHub Release ${tag} lists ${listed.join(' and ') || 'nothing'} for ${name}, whose digest on GitHub is ${digest}.`,
      );
    }
  }
  return failures;
}

/** Stops unless everything the launcher is built from and downloads at its version is released. */
async function requireToolRelease(repository, { commit, version }) {
  const tag = `loom/v${version}`;
  const failures = [];
  const tagged = readTagCommit(tag);
  // GitHub answers for its own main. HEAD is the launcher's commit, which the tool's tag can follow.
  const relation =
    tagged === undefined ? undefined : github(`compare/${tagged}...main?per_page=1`)?.status;
  if (tagged === undefined) {
    failures.push(`The tag ${tag} is missing.`);
  } else if (relation !== 'ahead' && relation !== 'identical') {
    failures.push(`The tag ${tag} names ${tagged}, which is not on main.`);
  } else {
    const carried = JSON.parse(readAt(repository, tagged, toolManifest) ?? '{}').version;
    if (carried !== version) {
      failures.push(`${toolManifest} at ${tagged}, the commit of ${tag}, has ${carried}.`);
    }
  }
  const release = github(`releases/tags/${tag}`);
  if (release === undefined || release.draft) {
    failures.push(`The GitHub Release ${tag} is not published.`);
  } else {
    failures.push(...checkToolBinaries(tag, release.assets));
  }
  const required = requirementVersions(repository, commit).get('loomcli-style');
  const styles = await requireRead(
    () => readEntries(cratesIoIndex, 'loomcli-style'),
    `loomcli-style could not be read from the index at ${cratesIoIndex}`,
    `whether the launcher's dependency is published`,
  );
  if (!styles.some(({ vers, yanked }) => !yanked && satisfies(vers, required))) {
    failures.push(`crates.io lists no loomcli-style that the requirement "${required}" accepts.`);
  }
  if (failures.length > 0) {
    throw new Failure(
      `loomcli ${version} cannot be published yet:\n${failures.join('\n')}\nNothing was uploaded. ${launcherAdvice}`,
    );
  }
}

/** Publishes the launcher when the index misses it, after the checks its plan makes. */
async function publishLauncher({ checkOnly, index, registry, sums }) {
  const repository = findRepository();
  const release = requireReleaseCheckout(repository, launcher);
  const { version } = release;
  if (await isLauncherPublished(index, release)) {
    process.stdout.write(`Nothing to publish: the index lists loomcli ${version}.\n`);
    writeOutputs({ publish: false });
    return;
  }
  await requireToolRelease(repository, release);
  const packages = packageCrates(repository, version, { registry, unit: launcher, verify: false });
  requireSums(sums, packages, version, launcher);
  process.stdout.write(`The index misses loomcli at ${version}.\n`);
  writeOutputs({ publish: true });
  if (!checkOnly) {
    upload(repository, 'loomcli', registry, launcherAdvice);
    process.stdout.write(`Published loomcli ${version}.\n`);
  }
}

/** Publishes the crates the index misses, once every package matches the checked checksums. */
async function publish({ 'check-only': checkOnly = false, index, limit, registry, sums, unit }) {
  if (limit !== undefined && !/^[1-9]\d*$/u.test(limit)) {
    throw new InvalidArguments('--limit takes a whole number above zero.');
  }
  if (unit === launcher) {
    await publishLauncher({ checkOnly, index, registry, sums });
    return;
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
    upload(
      repository,
      crate,
      registry,
      'The crates before it are published. Correct the cause, then run this again, which publishes the rest.',
    );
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

function printCommit({ unit }) {
  process.stdout.write(`${findRelease(findRepository(), unit).commit}\n`);
}

/** Decides whether the launcher is still to be published, and stops when its tool is not ready. */
async function planLauncher({ index }) {
  const repository = findRepository();
  const release = findRelease(repository, launcher);
  const { commit, version } = release;
  const published = await isLauncherPublished(index, release);
  if (!published) {
    await requireToolRelease(repository, release);
  }
  process.stdout.write(
    `loomcli ${version}, set by ${commit}, is ${published ? 'published. Nothing is missing.' : 'missing, and the tool it runs is released.'}\n`,
  );
  writeOutputs({ version, publish: !published });
}

/** Decides what the workflow's other jobs do, and stops a release whose commit is not ready. */
async function plan({ index, unit }) {
  if (unit === launcher) {
    await planLauncher({ index });
    return;
  }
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
  writeOutputs({ version, publish: missesCrate, record: missesRecord, notes: !released });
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

/** The version line of the launcher in each file a tool cut sets it in. */
const launcherVersions = new Map([
  [launcher.manifest, /^(version = ")([^"]*)/mu],
  ['rust/Cargo.lock', /^(name = "loomcli"\nversion = ")([^"]*)/mu],
]);

/**
 * The rules that keep the launcher at the tool's version. A pull request that releases the tool may
 * change nothing else in the launcher's files, because its merge publishes them.
 */
function checkLauncher(repository, base, head, title) {
  const tool = JSON.parse(readAt(repository, head, toolManifest) ?? '{}').version;
  return [...launcherVersions].flatMap(([path, line]) => {
    const [before, now] = [base, head].map((commit) => readAt(repository, commit, path) ?? '');
    const version = line.exec(now)?.[2];
    if (version !== tool) {
      return [
        `${path} has ${version ?? 'no version'} for loomcli, and the loom tool has ${tool ?? 'no version'}. Set it to the version in ${toolManifest}.`,
      ];
    }
    const only = before.replace(line, (_, start) => `${start}${version}`) === now;
    return only || !title.startsWith('chore(release)')
      ? []
      : [
          `${path} changes more than the launcher's version. Move the rest to a pull request of its own, and merge it before the cut.`,
        ];
  });
}

/** Checks a pull request from Git objects alone, and names every check it fails. */
function guard({ base, head, title }) {
  const repository = findRepository();
  const from = resolveCommit(repository, base);
  const to = resolveCommit(repository, head);
  const mergeBase = git(repository, ['merge-base', from, to]).trim();
  const failures = [
    ...(title.startsWith(releasePrefix)
      ? checkRelease(repository, mergeBase, to, title)
      : checkOrdinary(repository, mergeBase, to)),
    ...checkLauncher(repository, mergeBase, to, title),
  ];
  if (failures.length > 0) {
    throw new Failure(failures.join('\n'));
  }
  process.stdout.write('Rust release checks passed.\n');
}

/** Where a command that publishes reads and writes: crates.io, or a registry on this computer. */
const registryOptions = { index: { type: 'string' }, registry: { type: 'string' } };

const indexOption = { default: cratesIoIndex, type: 'string' };

const unitOption = { default: 'libraries', type: 'string' };

const commands = {
  commit: { options: { unit: unitOption }, run: printCommit },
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
      unit: unitOption,
    },
    required: ['sums'],
    run: writePackages,
  },
  plan: { options: { index: indexOption, unit: unitOption }, run: plan },
  publish: {
    options: {
      ...registryOptions,
      'check-only': { type: 'boolean' },
      limit: { type: 'string' },
      sums: { type: 'string' },
      unit: unitOption,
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
  if (values.unit !== undefined) {
    if (!Object.hasOwn(units, values.unit)) {
      throw new InvalidArguments('--unit takes libraries or launcher.');
    }
    values.unit = units[values.unit];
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
