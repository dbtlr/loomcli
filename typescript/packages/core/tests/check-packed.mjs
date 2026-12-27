import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { repositoryLinks } from '../../../scripts/readme-links.mjs';
import { compareSemVer, parseSemVer } from '../../loom/src/helpers/version.ts';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const typescript = require('typescript/package.json');
const compiler = join(dirname(require.resolve('typescript/package.json')), typescript.bin.tsc);
/** The version the libraries share, and the one the loom tool carries of its own. */
const { version } = require('../package.json');
const { version: loomVersion } = require('../../loom/package.json');
const { devDependencies } = require('../../../package.json');
const packageManager = process.env.npm_execpath;
assert.ok(packageManager, 'Run this check through pnpm run check:packed.');
const concurrency = Math.max(1, Math.min(availableParallelism(), 6));

async function mapPool(items, limit, worker) {
  const results = Array.from({ length: items.length });
  const errors = [];
  let cursor = 0;
  const runWorker = async () => {
    while (errors.length === 0 && cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  if (errors.length > 0) {
    throw errors[0];
  }
  return results;
}

// A runtime name selects an executable, the way the process tests select one.
const runtimes = new Map([
  ['bun', 'bun'],
  ['node', process.execPath],
]);
const requested = process.env.LOOM_TEST_RUNTIME ?? '';
const selected = requested === '' ? [...runtimes.keys()] : [requested];
for (const name of selected) {
  assert.ok(runtimes.has(name), `LOOM_TEST_RUNTIME accepts node or bun, not "${name}".`);
}

/** The help page the packed plugins render, written by hand from the page rules. */
const page = [
  'greeter · Greet one subject.',
  '',
  '  The greeting is printed before the subject.',
  '',
  'USAGE',
  '  greeter <subject> [options]',
  '',
  'ARGUMENTS',
  '  subject  Who to greet. Any name.',
  '',
  'OPTIONS',
  '  -g, --greeting <word>  The greeting to print.  (default: hello)',
  '  -h, --help             Show this help.',
  '  -V, --version          Print the version.',
  '',
  'EXAMPLES',
  '  $ greeter world --greeting packed',
  '    The line this check compares.',
  '',
].join('\n');

// Fixed invocations, so the printed bytes are the whole contract the packed packages satisfy.
const styledPage = [
  '\u001b[33;1mgreeter\u001b[39;22m \u001b[90m·\u001b[39m Greet one subject.',
  '',
  '  The greeting is printed before the subject.',
  '',
  '\u001b[90mUSAGE\u001b[39m',
  '  \u001b[33mgreeter\u001b[39m \u001b[90;3m<subject>\u001b[39;23m \u001b[90;3m[options]\u001b[39;23m',
  '',
  '\u001b[90mARGUMENTS\u001b[39m',
  '  \u001b[90;3msubject\u001b[39;23m  Who to greet. Any name.',
  '',
  '\u001b[90mOPTIONS\u001b[39m',
  '  \u001b[33m-g\u001b[90m,\u001b[39m \u001b[33m--greeting\u001b[39m \u001b[90;3m<word>\u001b[39;23m  The greeting to print.  \u001b[90m(default: hello)\u001b[39m',
  '  \u001b[33m-h\u001b[90m,\u001b[39m \u001b[33m--help\u001b[39m             Show this help.',
  '  \u001b[33m-V\u001b[90m,\u001b[39m \u001b[33m--version\u001b[39m          Print the version.',
  '',
  '\u001b[90mEXAMPLES\u001b[39m',
  '  \u001b[90m$\u001b[39m \u001b[33mgreeter\u001b[39m world --greeting packed',
  '    \u001b[90mThe line this check compares.\u001b[39m',
  '',
].join('\n');
/** The compact page `-h` prints: the page without the details and EXAMPLES, and a pointer to them. */
const compactPage = [
  'greeter · Greet one subject.',
  '',
  'USAGE',
  '  greeter <subject> [options]',
  '',
  'ARGUMENTS',
  '  subject  Who to greet. Any name.',
  '',
  'OPTIONS',
  '  -g, --greeting <word>  The greeting to print.  (default: hello)',
  '  -h, --help             Show this help.',
  '  -V, --version          Print the version.',
  '',
  'Run greeter --help for details and examples.',
  '',
].join('\n');
const invocations = [
  {
    argv: ['--help'],
    env: { LOOM_PACKED_STYLES: '1' },
    expected: `greeter help\n${styledPage}`,
    reads: 'the themed help page',
  },
  {
    argv: ['--version'],
    env: { LOOM_PACKED_STYLES: '1' },
    expected: 'greeter build\n\u001b[33;1mgreeter\u001b[39;22m v1.0.0\n',
    reads: 'the themed version line',
  },
  {
    argv: ['world', '--greeting', 'packed'],
    expected: 'packed: world\n',
    reads: 'the action line',
  },
  // The consumer overrides both declared views the packed plugins publish.
  // Each branded line proves the registry resolved through the installed tarballs.
  { argv: ['--help'], expected: `greeter help\n${page}`, reads: 'the overridden help page' },
  {
    argv: ['-h'],
    expected: `greeter help -h\n${compactPage}`,
    reads: 'the compact help page, whose variant the core spelling selected',
  },
  {
    argv: ['--version'],
    expected: 'greeter build\ngreeter v1.0.0\n',
    reads: 'the overridden version line',
  },
];

function run(command, args, cwd, env = {}) {
  const mergedEnv = { ...process.env };
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      delete mergedEnv[key];
    } else {
      mergedEnv[key] = value;
    }
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: mergedEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status, signal) => {
      try {
        assert.equal(signal, null, `${command} received ${signal}`);
      } catch (error) {
        reject(error);
        return;
      }
      resolve({
        output: stdout + stderr,
        status,
        stderr,
        stdout,
      });
    });
  });
}

/** The start and end of a long output, so a failing check names its cause without a flood. */
function excerpt(output) {
  return output.length <= 6000 ? output : `${output.slice(0, 3000)}\n...\n${output.slice(-3000)}`;
}

/**
 * The pnpm workspace file that resolves every first-party package a packed package depends on to
 * its tarball in the directory, so an install never reads a package of the synchronized version
 * from the registry, where a release cut's version is not yet published.
 */
function workspaceOverrides(directory) {
  const names = ['core', 'eslint-plugin', 'plugins', 'prompts', 'testing', 'validators'];
  return `overrides:\n${names
    .map((name) => `  '@loomcli/${name}': 'file:${join(directory, `${name}.tgz`)}'\n`)
    .join('')}`;
}

/** The scaffolds `loom init` writes in an empty directory: the defaults, and the other pair. */
const scaffolds = [
  { args: [], label: 'oxlint-bun', linter: 'oxlint' },
  {
    args: ['--linter', 'eslint', '--test-runner', 'vitest'],
    label: 'eslint-vitest',
    linter: 'eslint',
  },
];

/** The files of the authoring skill in this repository, as paths below its folder. */
const references = await readdir(join(root, 'packages/loom/skills/loom-typescript/references'));
const authoringSkillFiles = ['SKILL.md', ...references.map((name) => `references/${name}`)];

/** The release a skill's `SKILL.md` names as its `metadata.version`, whose tag its links name. */
async function skillReleaseIn(folder) {
  const source = await readFile(join(folder, 'SKILL.md'), 'utf8');
  const frontmatter = /^---\n(?<yaml>[\s\S]*?)\n---\n/u.exec(source)?.groups?.yaml ?? '';
  return /^ {2}version:\s*["']?(?<version>[^"'\s]+)["']?\s*$/mu.exec(frontmatter)?.groups?.version;
}

/** The library release that last reviewed the TypeScript skill. */
const skillReleaseVersion = await skillReleaseIn(
  join(root, 'packages/loom/skills/loom-typescript'),
);

/** Where `loom init` writes the authoring skill, in a package that is its own skill root. */
const authoringSkillFolder = '.agents/skills/loom-typescript';

/** The header of a skill file the packed `loom` writes, which names the packed version. */
const skillHeader = new RegExp(
  `<!-- Managed by loom init ${loomVersion.replaceAll('.', String.raw`\.`)}\\. sha256:[\\da-f]{64} -->`,
  'u',
);

/**
 * Requires the packed `loom init` to have written the authoring skill, which proves the tarball
 * carries the `skills` folder: `SKILL.md` and each reference, with init's header naming the packed
 * version, documentation links at the packed version's tag, and the Claude Code link to the folder.
 */
async function checkAuthoringSkill(directory, label) {
  assert.ok(authoringSkillFiles.length > 1, `${label}: the repository holds no authoring skill`);
  for (const file of authoringSkillFiles) {
    const path = join(directory, authoringSkillFolder, file);
    const text = await readFile(path, 'utf8').catch(() => undefined);
    assert.notEqual(text, undefined, `${label}: init wrote no ${authoringSkillFolder}/${file}`);
    assert.match(text, skillHeader, `${label}: ${file}`);
  }
  const written = await Promise.all(
    authoringSkillFiles.map((file) =>
      readFile(join(directory, authoringSkillFolder, file), 'utf8'),
    ),
  );
  assert.ok(skillReleaseVersion, `${label}: the skill's SKILL.md carries no metadata.version`);
  const links = `https://github.com/dbtlr/loomcli/blob/typescript/v${skillReleaseVersion}/`;
  assert.ok(
    written.some((text) => text.includes(`${links}docs/`)),
    `${label}: no documentation link names ${links}`,
  );
  assert.ok(
    written.every((text) => !/\]\((?:\.\.\/)+docs\//u.test(text)),
    `${label}: a link still reaches into the repository by a relative path`,
  );
  assert.equal(
    await readlink(join(directory, '.claude/skills/loom-typescript')),
    '../../.agents/skills/loom-typescript',
    `${label}: init made no Claude Code link to the authoring skill`,
  );
}

/** The files of the Rust authoring skill in this repository, as paths below its folder. */
const rustSkillSource = join(root, '../rust/skills/loom-rust');
const rustReferences = await readdir(join(rustSkillSource, 'references'));
const rustSkillFiles = ['SKILL.md', ...rustReferences.map((name) => `references/${name}`)];

/** The Rust release the source reviewed, which its links name. */
const rustSkillVersion = await skillReleaseIn(rustSkillSource);

/**
 * Requires the packed `loom init --only skill` to write the Rust authoring skill in a Rust package,
 * which proves the tarball carries `skills/loom-rust`: each file of the source with init's header
 * naming the packed version, links that name the Rust release the source's `SKILL.md` carries, none
 * left as a relative path into the repository, and the Claude Code link to the folder. `command` is
 * the program and the arguments before `init`, and `label` names the run and its directory.
 */
async function checkRustAuthoringSkill(temporary, command, label) {
  assert.ok(rustSkillVersion, `${label}: the Rust skill's SKILL.md carries no metadata.version`);
  const directory = join(temporary, 'rust-skill', label, 'notes');
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, 'Cargo.toml'),
    '[package]\nname = "notes"\nversion = "0.1.0"\nedition = "2024"\n\n[dependencies]\nloomcli-core = "0.1"\n\n[dev-dependencies]\nloomcli-testing = "0.1"\n',
  );
  const [program, ...prefix] = command;
  const initialized = await run(program, [...prefix, 'init', '--only', 'skill'], directory);
  assert.equal(initialized.status, 0, `${label}: ${initialized.output}`);
  const folder = '.agents/skills/loom-rust';
  const written = [];
  for (const file of rustSkillFiles) {
    const text = await readFile(join(directory, folder, file), 'utf8').catch(() => undefined);
    assert.notEqual(text, undefined, `${label}: init wrote no ${folder}/${file}`);
    assert.match(text, skillHeader, `${label}: ${file}`);
    written.push(text);
  }
  const links = `https://github.com/dbtlr/loomcli/blob/rust/v${rustSkillVersion}/`;
  assert.ok(
    written.some((text) => text.includes(links)),
    `${label}: no link names ${links}`,
  );
  assert.ok(
    written.every((text) => !/\]\((?:\.\.\/)+(?:docs|rust)\//u.test(text)),
    `${label}: a link still reaches into the repository by a relative path`,
  );
  /*
   * A link at a tag that carries the running loom's version: loom/v<version>, the typescript/v<version>
   * it shared through 0.22.0, or the bare v<version> through 0.20.0, in a blob, tree, or raw URL. The
   * Rust release at the same version, rust/v<version>, is the tag the skill names, so it does not match.
   */
  const toolRelease = new RegExp(
    `${String.raw`(?:/blob/|/tree/|raw\.githubusercontent\.com/dbtlr/loomcli/)(?:typescript/|loom/)?v`}${loomVersion.replaceAll('.', String.raw`\.`)}/`,
    'u',
  );
  assert.ok(
    written.every((text) => !toolRelease.test(text)),
    `${label}: a link names the running loom's release ${loomVersion}`,
  );
  assert.equal(
    await readlink(join(directory, '.claude/skills/loom-rust')),
    '../../.agents/skills/loom-rust',
    `${label}: init made no Claude Code link to the Rust authoring skill`,
  );
}

/** The files under a folder, by path below it, with their bytes, following no link. */
async function filesUnder(folder, prefix = '') {
  const files = new Map();
  for (const entry of await readdir(join(folder, prefix), { withFileTypes: true })) {
    const path = join(prefix, entry.name);
    if (entry.isDirectory()) {
      for (const [below, bytes] of await filesUnder(folder, path)) {
        files.set(below, bytes);
      }
    } else if (entry.isFile()) {
      const bytes = await readFile(join(folder, path));
      files.set(path, bytes.toString('base64'));
    } else {
      files.set(path, `link to ${await readlink(join(folder, path))}`);
    }
  }
  return files;
}

/**
 * Skill root test 11 checks that an older release leaves files written by the packed
 * `loom init` byte for byte intact. Releases that predate the versioned skill header
 * treat those files as the author's. They may add the earlier `loom` folder beside
 * them, which a later run of this `loom` removes.
 *
 * Compare only when the packed version is newer than the registry's `latest`.
 * Between releases a development build can share the released version, in which
 * case the released tool can legitimately refresh a managed file. Return the
 * released version and whether the comparison ran.
 */
async function checkReleasedLoom(temporary) {
  const directory = join(temporary, 'released', 'notes');
  await mkdir(directory, { recursive: true });
  const bin = join(temporary, 'node_modules/.bin/loom');
  const initialized = await run(bin, ['init', '--only', 'skill'], directory);
  assert.equal(initialized.status, 0, initialized.output);
  const ours = new Map(
    [...(await filesUnder(directory))].filter(([path]) => !path.startsWith(`.agents/skills/loom/`)),
  );
  assert.ok(ours.has('.agents/skills/loom-changelog/SKILL.md'), initialized.output);
  const latestOutput = await pnpmOutput(['view', '@loomcli/loom', 'version'], temporary);
  const latest = latestOutput.trim();
  const [packed, released] = [parseSemVer(loomVersion), parseSemVer(latest)];
  assert.ok(
    packed !== undefined && released !== undefined,
    `versions ${loomVersion} and ${latest}`,
  );
  if (compareSemVer(packed, released) <= 0) {
    return { compared: false, latest };
  }
  await pnpm(['dlx', `@loomcli/loom@${latest}`, 'init', '--only', 'skill'], directory);
  const after = await filesUnder(directory);
  for (const [path, bytes] of ours) {
    assert.equal(
      after.get(path),
      bytes,
      `loom ${latest} changed ${path}, which loom ${loomVersion} wrote`,
    );
  }
  return { compared: true, latest };
}

/**
 * Scaffolds an application with the packed `loom init`, installs it from the packed tarballs, and
 * requires its `check` script to pass under Bun. Then it adds an undescribed option to the
 * application and requires the linter to fail naming the `@loomcli/undescribed` rule, which proves
 * the linter loads the packed lint plugin.
 */
async function checkScaffold(temporary, { args, label, linter }) {
  const directory = join(temporary, 'scaffolds', label, 'notes');
  await mkdir(directory, { recursive: true });
  const initialized = await run(
    join(temporary, 'node_modules/.bin/loom'),
    ['init', ...args],
    directory,
  );
  assert.equal(initialized.status, 0, `${label}: ${initialized.output}`);
  /*
   * Without a Git root here, oxlint obeys the .gitignore of a checkout that holds the temporary
   * directory, and finds no files to lint. It follows init, which scaffolds only an empty directory.
   * An inherited GIT_DIR, which git rebase --exec sets, would aim it at the caller's repository.
   */
  const repository = await run('git', ['init', '--quiet'], directory, { GIT_DIR: undefined });
  assert.equal(repository.status, 0, `${label}: ${repository.output}`);
  await checkAuthoringSkill(directory, label);
  // The scaffold pins the tool's version and the libraries', and each package installs from its tarball.
  const manifestPath = join(directory, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const pins = { ...manifest.dependencies, ...manifest.devDependencies };
  assert.equal(pins['@loomcli/loom'], loomVersion, `${label}: init pinned another loom`);
  for (const name of ['core', 'testing', 'eslint-plugin']) {
    assert.equal(pins[`@loomcli/${name}`], version, `${label}: init pinned another ${name}`);
  }
  for (const group of ['dependencies', 'devDependencies']) {
    for (const name of Object.keys(manifest[group] ?? {})) {
      if (name.startsWith('@loomcli/')) {
        manifest[group][name] = `file:${join(temporary, `${name.slice('@loomcli/'.length)}.tgz`)}`;
      }
    }
  }
  await writeFile(manifestPath, JSON.stringify(manifest));
  await writeFile(join(directory, 'pnpm-workspace.yaml'), workspaceOverrides(temporary));
  await pnpm(['install', '--prefer-offline', '--ignore-scripts', '--lockfile=false'], directory);
  // The compiler the scaffold's `tsc` runs is TypeScript 7 beside an ESLint scaffold's TypeScript 6.
  /*
   * Bun runs the script with `bash -c`. When SHLVL is unset or 0, and stdin is a socket or SSH_CLIENT
   * is set, bash takes itself for a remote login's shell and reads ~/.bashrc, which can replace the
   * PATH Bun built and lose node_modules/.bin. An SHLVL of 1 makes it a nested shell, which does not.
   */
  const [version7, checked] = await Promise.all([
    run(join(directory, 'node_modules/.bin/tsc'), ['--version'], directory),
    run('bun', ['run', 'check'], directory, { SHLVL: '1' }),
  ]);
  assert.match(version7.stdout, /^Version 7\./u, `${label}: tsc is not TypeScript 7`);
  assert.equal(
    checked.status,
    0,
    `${label}: the scaffold's check script failed:\n${excerpt(checked.output)}`,
  );
  const applicationPath = join(directory, 'src/application.ts');
  const application = await readFile(applicationPath, 'utf8');
  const undescribed = application.replace(
    '}).action(',
    "}).option('verbose', { type: 'boolean' }).action(",
  );
  assert.notEqual(undescribed, application, `${label}: the scaffold's application changed shape`);
  await writeFile(applicationPath, undescribed);
  const linted = await run(
    join(directory, 'node_modules/.bin', linter),
    linter === 'oxlint' ? ['src'] : ['.'],
    directory,
  );
  assert.notEqual(
    linted.status,
    0,
    `${label}: ${linter} passed an undescribed option:\n${excerpt(linted.output)}`,
  );
  assert.match(
    linted.output,
    /@loomcli.undescribed/u,
    `${label}: ${linter} did not name the undescribed rule:\n${excerpt(linted.output)}`,
  );
}

/** The `_meta` every request of the MCP revision the packed plugin speaks carries. */
const mcpMeta = {
  'io.modelcontextprotocol/clientCapabilities': {},
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
};

/**
 * One MCP session with a packed application: each request is written once the answer to the one
 * before it arrives, so a tool call is answered before stdin ends, and then stdin ends. Resolves
 * with every message the server wrote, its stderr, and its exit status.
 */
function mcpSession(command, args, cwd, requests) {
  const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: 10_000 });
  let stdout = '';
  let stderr = '';
  let sent = 0;
  const sendNext = () => {
    const next = requests[sent];
    sent += 1;
    if (next === undefined) {
      child.stdin.end();
    } else {
      child.stdin.write(
        `${JSON.stringify({ ...next, jsonrpc: '2.0', params: { ...next.params, _meta: mcpMeta } })}\n`,
      );
    }
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    while (stdout.split('\n').length - 1 >= sent && sent <= requests.length) {
      sendNext();
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  sendNext();
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => {
      const messages = stdout
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line));
      resolve({ messages, status, stderr });
    });
  });
}

/** Runs pnpm, the package manager that runs this check, and returns what it printed. */
async function pnpmOutput(args, cwd) {
  let command = packageManager;
  let commandArgs = args;
  if (/\.[cm]?js$/.test(packageManager)) {
    command = process.execPath;
    commandArgs = [packageManager, ...args];
  }
  const result = await run(command, commandArgs, cwd);
  assert.equal(result.status, 0, result.output);
  return result.stdout;
}

async function pnpm(args, cwd) {
  await pnpmOutput(args, cwd);
}

const source = fileURLToPath(new URL('runtime-consumer', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'loom-runtime-consumer-'));
/** The published packages, each named by its directory under `packages/` and its tarball. */
const published = ['core', 'plugins', 'validators', 'prompts', 'testing', 'eslint-plugin', 'loom'];
/** Each source README before packing, which its postpack script must restore byte for byte. */
const sourceReadmes = new Map();
for (const name of published) {
  sourceReadmes.set(name, await readFile(join(root, 'packages', name, 'README.md'), 'utf8'));
}
try {
  await mapPool(published, concurrency, (name) =>
    pnpm(['pack', '--out', join(temporary, `${name}.tgz`)], join(root, 'packages', name)),
  );
  let loomPackage = undefined;
  const tarballChecks = [
    // Publint fails each tarball on any warning, such as a nested manifest's exports map.
    ...published.map(
      (name) => () => pnpm(['exec', 'publint', '--strict', join(temporary, `${name}.tgz`)], root),
    ),
    // Each packed README links to its own version's docs, because npm shows the README it published.
    ...published.map((name) => async () => {
      const packed = await run('tar', ['-xzOf', `${name}.tgz`, 'package/README.md'], temporary);
      assert.equal(packed.status, 0, packed.output);
      const links = repositoryLinks(packed.stdout);
      const tag = name === 'loom' ? `loom/v${loomVersion}` : `typescript/v${version}`;
      assert.ok(links.length > 0, `The packed ${name} README holds no link into the repository.`);
      for (const link of links) {
        assert.ok(
          link.startsWith(`https://github.com/dbtlr/loomcli/blob/${tag}/`),
          `The packed ${name} README links to ${link}, not to the ${tag} tag.`,
        );
      }
      assert.equal(
        await readFile(join(root, 'packages', name, 'README.md'), 'utf8'),
        sourceReadmes.get(name),
        `Packing ${name} left its source README changed; its postpack script restores it.`,
      );
    }),
    // Attw resolves each export's declarations under the module settings an ESM-only package serves.
    // The toolchain ships only its bin and exports no module, so it has no export to resolve.
    ...['core', 'plugins', 'validators', 'prompts', 'testing', 'eslint-plugin'].map(
      (name) => () =>
        pnpm(['exec', 'attw', join(temporary, `${name}.tgz`), '--profile', 'esm-only'], root),
    ),
    async () => {
      // The toolchain's bin is a bundle that carries every module it runs, so installing it installs no runtime dependency.
      // Its optional peers, pnpm and TypeScript, stay the consumer's own.
      const loomManifest = await run(
        'tar',
        ['-xzOf', 'loom.tgz', 'package/package.json'],
        temporary,
      );
      assert.equal(loomManifest.status, 0, loomManifest.output);
      loomPackage = JSON.parse(loomManifest.stdout);
      assert.deepEqual(
        loomPackage.dependencies ?? {},
        {},
        'The packed @loomcli/loom must declare no runtime dependency, because its bundle carries them.',
      );
      // The toolchain exports no ./build subpath; the build bakes the release facts through a define.
      assert.equal(
        loomPackage.exports?.['./build'],
        undefined,
        'The packed @loomcli/loom exports ./build.',
      );
      // The toolchain ships its commands as the loom bin.
      assert.deepEqual(
        loomPackage.bin,
        { loom: 'dist/main.js' },
        'The packed @loomcli/loom must declare the loom bin.',
      );
    },
    async () => {
      // The bundle carries third-party and workspace code, so the tarball must carry their notices.
      // The build derives the notices from the packages it found in the bundle.
      const loomNotice = await run('tar', ['-xzOf', 'loom.tgz', 'package/dist/NOTICE'], temporary);
      assert.equal(loomNotice.status, 0, loomNotice.output);
      for (const bundled of ['yaml', '@loomcli/core']) {
        assert.match(
          loomNotice.stdout,
          new RegExp(`^${bundled} \\d`, 'm'),
          `The packed @loomcli/loom NOTICE does not name ${bundled}.`,
        );
      }
    },
    async () => {
      // The plugin pack inlines the private MCP protocol package and the private JSON scanner package.
      // No consumer installs either of them.
      const pluginsManifest = await run(
        'tar',
        ['-xzOf', 'plugins.tgz', 'package/package.json'],
        temporary,
      );
      assert.equal(pluginsManifest.status, 0, pluginsManifest.output);
      const { dependencies = {}, peerDependencies = {} } = JSON.parse(pluginsManifest.stdout);
      const privatePackages = ['@loom/mcp', '@loom/json'];
      for (const [field, listed] of Object.entries({ dependencies, peerDependencies })) {
        for (const name of privatePackages) {
          assert.ok(
            !Object.hasOwn(listed, name),
            `The packed @loomcli/plugins must not list ${name} under ${field}.`,
          );
        }
      }
      // No JavaScript or declaration imports the private packages. Source maps can quote the original imports.
      const pluginsFiles = join(temporary, 'plugins-files');
      await mkdir(pluginsFiles);
      const unpacked = await run('tar', ['-xzf', 'plugins.tgz', '-C', pluginsFiles], temporary);
      assert.equal(unpacked.status, 0, unpacked.output);
      const pluginsBuild = join(pluginsFiles, 'package/dist');
      const builtFiles = await readdir(pluginsBuild, { recursive: true, withFileTypes: true });
      const naming = [];
      for (const entry of builtFiles.filter(
        (file) => file.isFile() && /\.(?:[cm]?js|d\.[cm]?ts)$/u.test(file.name),
      )) {
        const path = join(entry.parentPath, entry.name);
        const text = await readFile(path, 'utf8');
        if (privatePackages.some((name) => text.includes(name))) {
          naming.push(relative(pluginsBuild, path));
        }
      }
      assert.deepEqual(
        naming,
        [],
        `No JavaScript or declaration of the packed @loomcli/plugins may name ${privatePackages.join(' or ')}.`,
      );
    },
  ];
  await mapPool(tarballChecks, concurrency, (task) => task());

  await cp(source, temporary, { recursive: true });
  await writeFile(
    join(temporary, 'package.json'),
    JSON.stringify({
      dependencies: {
        '@loomcli/core': 'file:./core.tgz',
        '@loomcli/plugins': 'file:./plugins.tgz',
        '@loomcli/prompts': 'file:./prompts.tgz',
        '@loomcli/testing': 'file:./testing.tgz',
        '@loomcli/validators': 'file:./validators.tgz',
        // A consumer installs its own Node types, which the packed declarations type-check against.
        '@types/node': devDependencies['@types/node'],
        // The packed configuration consumer describes its file with a schema.
        zod: devDependencies.zod,
      },
      // Rolldown bundles the plain fixture below, at the version the repository pins.
      devDependencies: { '@loomcli/loom': 'file:./loom.tgz', rolldown: devDependencies.rolldown },
      private: true,
      type: 'module',
    }),
  );
  // The overrides resolve every first-party package to the packed tarballs.
  // So the check never reads any from the registry, where a release cut's version is not yet published.
  await writeFile(join(temporary, 'pnpm-workspace.yaml'), workspaceOverrides(temporary));
  await pnpm(['install', '--prefer-offline', '--ignore-scripts', '--lockfile=false'], temporary);

  // Prepare read-only fixtures shared by the parallel runtime checks below.
  const home = join(temporary, 'home');
  const notes = join(temporary, 'notes');
  const markdownSource = fileURLToPath(new URL('fixtures/markdown', import.meta.url));
  const plainSource = fileURLToPath(new URL('fixtures/bundled', import.meta.url));
  await Promise.all([
    writeFile(join(temporary, 'settings.toml'), '[greeting]\nword = "named"\n'),
    mkdir(home, { recursive: true }).then(() =>
      writeFile(join(home, '.packed-config.yaml'), 'greeting:\n  word: configured\n'),
    ),
    writeFile(join(temporary, '.env'), 'LOOM_PACKED_DOTENV_TOKEN=packed\nIGNORED=other\n'),
    cp(markdownSource, join(temporary, 'markdown'), { recursive: true }),
    cp(plainSource, join(temporary, 'bundled'), { recursive: true }),
    mkdir(join(notes, '.changes'), { recursive: true }).then(() =>
      Promise.all([
        writeFile(join(notes, 'package.json'), '{"name":"notes","version":"1.4.7"}\n'),
        writeFile(join(notes, '.changes/README.md'), '# Change fragments\n'),
        writeFile(join(notes, '.changes/feature.tags.md'), '- Add tags.\n'),
        writeFile(join(notes, '.changes/output.md'), '- Fix output.\n'),
      ]),
    ),
  ]);

  const paletteExpected = [
    'primary|\x1b[90mdim\x1b[39m|\x1b[33mhighlight\x1b[39m|\x1b[32msuccess\x1b[39m|\x1b[93mwarning\x1b[39m|\x1b[31merror\x1b[39m|\x1b[34minfo\x1b[39m|\x1b[32mrgb\x1b[39m|\x1b[32mindexed\x1b[39m|\x1b[42mbgHex\x1b[49m|\x1b[42mbgRgb\x1b[49m|\x1b[42mbgIndexed\x1b[49m',
    'primary|\x1b[38;5;245mdim\x1b[39m|\x1b[38;5;172mhighlight\x1b[39m|\x1b[38;5;108msuccess\x1b[39m|\x1b[38;5;178mwarning\x1b[39m|\x1b[38;5;131merror\x1b[39m|\x1b[38;5;67minfo\x1b[39m|\x1b[38;5;108mrgb\x1b[39m|\x1b[38;5;108mindexed\x1b[39m|\x1b[48;5;108mbgHex\x1b[49m|\x1b[48;5;108mbgRgb\x1b[49m|\x1b[48;5;108mbgIndexed\x1b[49m',
    'primary|\x1b[38;2;139;147;163mdim\x1b[39m|\x1b[38;2;201;123;54mhighlight\x1b[39m|\x1b[38;2;122;143;123msuccess\x1b[39m|\x1b[38;2;226;185;61mwarning\x1b[39m|\x1b[38;2;192;69;50merror\x1b[39m|\x1b[38;2;91;125;163minfo\x1b[39m|\x1b[38;2;122;143;123mrgb\x1b[39m|\x1b[38;5;108mindexed\x1b[39m|\x1b[48;2;122;143;123mbgHex\x1b[49m|\x1b[48;2;122;143;123mbgRgb\x1b[49m|\x1b[48;5;108mbgIndexed\x1b[49m',
    '\x1b[34mbare\x1b[39m\n',
  ].join('');
  const collectedExpected =
    '[{"details":"Only an agent needs this."},{"examples":[{"command":"read x"}]}]\n';
  const groupedRoot = [
    'grouped',
    '',
    'USAGE',
    '  grouped <command> [options]',
    '',
    'WORK',
    '  READ',
    '    read  Read work.',
    '  EDIT',
    '    edit  Edit work.',
    '',
    'OUTPUT',
    '  -q, --quiet  Say less.',
    '',
    'GLOBAL OPTIONS',
    '  -h, --help  Show this help.',
    '',
  ];
  const groupedLeaf = [
    'grouped read · Read work.',
    '',
    'USAGE',
    '  grouped read [options]',
    '',
    'OUTPUT',
    '  -f, --format <format>  Select the format.',
    '  -q, --quiet            Say less.',
    '',
    'GLOBAL OPTIONS',
    '  -h, --help  Show this help.',
    '',
  ].join('\n');
  const markdownPage = [
    'markdown · Read Markdown Details.',
    '',
    '  Read values',
    '  ───────────',
    '',
    '  ● Read a key, such as `user.name`.',
    '  ● See the format (https://www.json.org/json-en.html).',
    '',
    '    app get user.name',
    '',
    'USAGE',
    '  markdown [options]',
    '',
    'OPTIONS',
    '  -h, --help  Show this help.',
    '',
  ].join('\n');
  const measured = [
    '日本  |',
    'e\u0301     |',
    '👩\u200d💻    |',
    '🇯🇵    |',
    'abc   |',
    'source',
    '',
  ].join('\n');
  const directories = `${JSON.stringify([
    { path: join('/state', 'notes', 'installation') },
    { variable: 'HOME' },
    { path: join('/state', 'notes') },
    { variable: 'HOME' },
    { path: join('/cache', 'notes') },
    { variable: 'HOME' },
  ])}\n`;
  const homes = { HOME: home };
  const bin = join(temporary, 'node_modules/@loomcli/loom', loomPackage.bin.loom);

  // Compile all consumer projects and run independent install-level checks in parallel.
  let released = undefined;
  const buildAndIndependentTasks = [
    // JavaScript emit proves the consumer runs what it compiled, not what a loader interpreted.
    async () => {
      const compiled = await run(
        process.execPath,
        [compiler, '-p', 'tsconfig.json', '--pretty', 'false'],
        temporary,
      );
      assert.equal(compiled.status, 0, compiled.output);
    },
    // Compile the reusable library first, outside the application's registration program.
    async () => {
      for (const project of ['library', 'registered']) {
        const result = await run(
          process.execPath,
          [compiler, '-p', 'tsconfig.json', '--pretty', 'false'],
          join(temporary, project),
        );
        assert.equal(result.status, 0, result.output);
      }
    },
    // The packed loom bin bundles the release facts probe, baking a distributed build's release facts into the packed core.
    async () => {
      const bundled = await run(
        join(temporary, 'node_modules/.bin/loom'),
        ['build', '--target', 'node', '--entry', 'release.ts', '--out', 'release-dist'],
        temporary,
      );
      assert.equal(bundled.status, 0, bundled.output);
    },
    // A text import is bundled by the installed toolchain and renders under either runtime.
    async () => {
      const markdownBuild = await run(
        join(temporary, 'node_modules/.bin/loom'),
        ['build', '--target', 'node', '--entry', 'markdown/main.ts', '--out', 'markdown-dist'],
        temporary,
      );
      assert.equal(markdownBuild.status, 0, markdownBuild.output);
      // Removing the source proves the bundle carries the imported file's text.
      await rm(join(temporary, 'markdown'), { recursive: true });
    },
    // Core carries its Unicode tables as a module, so any bundler bundles an application without a define.
    ...['bun', 'rolldown'].map((bundler) => async () => {
      const builder = bundler === 'bun' ? 'bun' : process.execPath;
      const outdir = join(temporary, 'plain-dist', bundler);
      const plain = await run(
        builder,
        [join(temporary, 'bundled/bundle.mjs'), bundler, outdir],
        temporary,
      );
      assert.equal(plain.status, 0, plain.output);
    }),
    // Each scaffold the packed loom bin writes installs from the packed tarballs.
    ...scaffolds.map((scaffold) => () => checkScaffold(temporary, scaffold)),
    async () => {
      released = await checkReleasedLoom(temporary);
    },
    // The installed loom bin checks the fragments of the package it runs in.
    async () => {
      const linked = await run(
        join(temporary, 'node_modules/.bin/loom'),
        ['changelog', 'check'],
        notes,
      );
      assert.equal(linked.status, 0, linked.output);
      assert.equal(
        linked.stdout,
        'Checked 2 fragments.\n',
        'the linked loom bin checked the fragments',
      );
    },
    ...selected.map((name) => async () => {
      const checked = await run(runtimes.get(name), [bin, 'changelog', 'check'], notes);
      assert.equal(checked.status, 0, checked.output);
      assert.equal(
        checked.stdout,
        'Checked 2 fragments.\n',
        `${name}: the packed loom bin checked`,
      );
    }),
    // The packed loom bin writes the Rust authoring skill, through the linked shim and under each runtime.
    () => checkRustAuthoringSkill(temporary, [join(temporary, 'node_modules/.bin/loom')], 'linked'),
    ...selected.map(
      (name) => () => checkRustAuthoringSkill(temporary, [runtimes.get(name), bin], name),
    ),
  ];
  await mapPool(buildAndIndependentTasks, concurrency, (task) => task());

  const registered = join(temporary, 'registered-dist/main.js');
  const grouped = join(temporary, 'dist/help-sections.js');
  const validators = join(temporary, 'dist/validators.js');
  const configured = join(temporary, 'dist/config.js');
  const completing = join(temporary, 'dist/completion.js');
  const serving = join(temporary, 'dist/mcp.js');
  const serverInfo = { name: 'packed-mcp', version: '1.0.0' };
  const suggesting = join(temporary, 'dist/suggestions.js');
  const mocking = join(temporary, 'dist/mock-process.js');
  const coloring = join(temporary, 'dist/color.js');
  const shading = join(temporary, 'dist/background.js');
  const verbosity = join(temporary, 'dist/verbose.js');
  const patching = join(temporary, 'dist/patch-console.js');
  const logged = join(temporary, 'dist/logging.js');
  const updating = join(temporary, 'dist/self-update.js');
  const servicing = join(temporary, 'dist/service.js');
  const skilling = join(temporary, 'dist/skills.js');
  const paging = join(temporary, 'dist/manpage.js');
  const entry = join(temporary, 'dist/main.js');
  const releaseBundle = join(temporary, 'release-dist/release.js');

  const runtimeChecks = [];
  for (const name of selected) {
    const runtime = runtimes.get(name);
    runtimeChecks.push(
      async () => {
        for (const { argv, env, expected } of [
          { argv: ['greet', 'world', '--trace'], expected: 'hello: world\n' },
          { argv: ['local', '--trace'], expected: 'true\n' },
          { argv: ['local'], expected: 'false\n' },
          { argv: ['styled'], env: { TERM: 'xterm-256color' }, expected: '◉ ok        :4\n' },
        ]) {
          const result = await run(runtime, [registered, ...argv], temporary, env);
          assert.equal(result.status, 0, result.output);
          assert.equal(result.stdout, expected);
        }
        const result = await run(runtime, [registered, 'greet', '--help'], temporary);
        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /Application details\./);
        assert.doesNotMatch(result.stdout, /Library details|greet old/);
      },
      async () => {
        const optionGroups = await run(
          runtime,
          [join(temporary, 'dist/option-groups.js')],
          temporary,
        );
        assert.equal(optionGroups.status, 0, optionGroups.output);
        assert.equal(optionGroups.stderr, '');
        assert.deepEqual(JSON.parse(optionGroups.stdout), {
          accepted: 'completed',
          groups: [
            { kind: 'exclusive', options: ['json', 'yaml'] },
            { kind: 'oneRequired', options: ['json', 'yaml'] },
          ],
          rejected: {
            exitCode: 2,
            problems: [
              {
                inputs: [
                  { global: false, kind: 'option', name: 'json' },
                  { global: false, kind: 'option', name: 'yaml' },
                ],
                reason: 'exclusive',
                spellings: ['json', 'yaml'],
                supplied: ['json', 'yaml'],
              },
            ],
          },
        });
      },
      async () => {
        const result = await run(runtime, [join(temporary, 'dist/palette.js')], temporary);
        assert.equal(result.status, 0, result.output);
        assert.equal(result.stdout, paletteExpected, `${name}: packed palette and fallback output`);
      },
      async () => {
        const result = await run(runtime, [join(temporary, 'dist/manifest.js')], temporary);
        assert.equal(result.status, 0, result.output);
        const [collected, ...document] = result.stdout.split('\n');
        assert.equal(`${collected}\n`, collectedExpected, `${name}: packed manifest values`);
        const printed = JSON.parse(document.join('\n'));
        assert.deepEqual(
          {
            details: printed.command.details,
            examples: printed.command.examples,
            manifestShort: printed.globals.find((option) => option.name === 'manifest').short,
            name: printed.command.name,
          },
          {
            details: ['Only an agent needs this.'],
            examples: [{ command: 'read x', note: null }],
            manifestShort: '-M',
            name: 'read',
          },
          `${name}: packed manifest document`,
        );
      },
      async () => {
        for (const spelling of ['--help', '-h']) {
          const result = await run(runtime, [grouped, spelling], temporary);
          assert.equal(result.status, 0, result.output);
          assert.equal(
            result.stdout,
            [...groupedRoot, `Run grouped <command> ${spelling} for command details.`, ''].join(
              '\n',
            ),
            `${name}: packed grouped ${spelling} page`,
          );
        }
        const result = await run(runtime, [grouped, 'read', '--help'], temporary);
        assert.equal(result.status, 0, result.output);
        assert.equal(
          result.stdout,
          groupedLeaf,
          `${name}: packed combined local/global option section`,
        );
      },
      async () => {
        const accepted = await run(
          runtime,
          [join(temporary, 'dist/prompts.js'), '--port', '443'],
          temporary,
        );
        assert.equal(accepted.status, 0, accepted.output);
        assert.equal(accepted.stdout, '443\n', `${name}: packed linked prompt`);
        assert.equal(accepted.stderr, '', `${name}: skipped prompt is silent`);
      },
      async () => {
        const accepted = await run(
          runtime,
          [validators, '--port', '443', '--mode', 'prod', '--tag', 'a', '--tag', 'b'],
          temporary,
        );
        assert.equal(accepted.status, 0, accepted.output);
        assert.equal(
          accepted.stdout,
          '{"listen":443,"mode":"prod","tags":["a","b"]}\n',
          `${name}: packed validators output`,
        );
        const rejected = await run(runtime, [validators, '--workers', '0', '--tag', ''], temporary);
        assert.equal(rejected.status, 2, rejected.output);
        assert.equal(
          rejected.output,
          'validators: Option "--workers": Expected a whole number from 1 through 64.\nvalidators: Option "--tag" at 0: Expected from 1 through 8 characters.\n',
          `${name}: packed validators rejection`,
        );
      },
      async () => {
        // The packed configuration plugin reads the named TOML file, then the YAML file in the home directory.
        const named = await run(runtime, [configured, '-c', 'settings.toml'], temporary, homes);
        assert.equal(named.status, 0, named.output);
        assert.equal(named.stdout, 'named\n', `${name}: packed configuration from the named file`);
        const found = await run(runtime, [configured], temporary, homes);
        assert.equal(found.status, 0, found.output);
        assert.equal(
          found.stdout,
          'configured\n',
          `${name}: packed configuration from the home file`,
        );
      },
      async () => {
        // The packed dotenv export fills an option and publishes only the argv run's additions.
        const result = await run(runtime, [join(temporary, 'dist/dotenv.js')], temporary, {
          LOOM_PACKED_DOTENV_TOKEN: undefined,
        });
        assert.equal(result.status, 0, result.output);
        assert.equal(result.stderr, '', `${name}: packed dotenv warnings`);
        const [named, argv] = result.stdout
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.deepEqual(
          named,
          {
            messages: '',
            output: '{"env":"packed","process":null,"value":"packed"}\n',
            status: 'completed',
          },
          `${name}: packed dotenv named invocation`,
        );
        assert.deepEqual(
          argv,
          { env: 'packed', process: 'packed', value: 'packed' },
          `${name}: packed dotenv argv`,
        );
      },
      async () => {
        // The packed completion plugin prints each shell's script for the application's name.
        for (const [shell, first] of [
          ['bash', '# Bash completion script, printed by the Loom completion plugin.\n'],
          ['zsh', '#compdef packed-completion\n'],
          ['fish', '# Fish completion script, printed by the Loom completion plugin.\n'],
        ]) {
          const printed = await run(runtime, [completing, 'completion', shell], temporary);
          assert.equal(printed.status, 0, printed.output);
          assert.ok(printed.stdout.startsWith(first), `${name}: packed ${shell} script first line`);
          assert.ok(
            printed.stdout.includes('packed_2d_completion'),
            `${name}: packed ${shell} script function identifier`,
          );
        }
      },
      async () => {
        // The packed MCP plugin serves a session: discovery, the listing, and one call through invoke.
        const session = await mcpSession(runtime, [serving, 'mcp'], temporary, [
          { id: 1, method: 'server/discover', params: {} },
          { id: 2, method: 'tools/list', params: {} },
          {
            id: 3,
            method: 'tools/call',
            params: { arguments: { subject: 'world' }, name: 'greet' },
          },
        ]);
        assert.deepEqual(
          { status: session.status, stderr: session.stderr },
          { status: 0, stderr: '' },
          `${name}: the packed MCP session ended`,
        );
        assert.deepEqual(
          session.messages.map((message) => message.id),
          [1, 2, 3],
          `${name}: the packed MCP session answered each request`,
        );
        const [discovered, listed, called] = session.messages;
        assert.deepEqual(
          discovered.result.supportedVersions,
          ['2026-07-28', '2025-11-25', '2025-06-18'],
          `${name}: packed discovery`,
        );
        assert.deepEqual(
          listed.result.tools,
          [
            {
              annotations: { readOnlyHint: true },
              description: 'Greet one subject.',
              inputSchema: {
                additionalProperties: false,
                properties: { subject: { description: 'The name to greet.', type: 'string' } },
                required: ['subject'],
                type: 'object',
              },
              name: 'greet',
            },
          ],
          `${name}: the packed MCP listing`,
        );
        assert.deepEqual(
          called.result,
          {
            _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo },
            content: [{ text: 'hello: world\n', type: 'text' }],
            isError: false,
            resultType: 'complete',
          },
          `${name}: the packed MCP call`,
        );
      },
      async () => {
        const suggested = await run(runtime, [suggesting, 'gte'], temporary);
        assert.equal(suggested.status, 2, suggested.output);
        assert.equal(
          suggested.output,
          'packed-suggestions: Unknown command "gte". Did you mean "get"?\n',
          `${name}: packed suggestion`,
        );
        const mocked = await run(runtime, [mocking], temporary);
        assert.equal(mocked.status, 0, mocked.output);
        assert.equal(mocked.output, '0 0 got /packed\n', `${name}: packed mockProcess run`);
        const chosen = await run(runtime, [coloring, '--color'], temporary);
        assert.equal(chosen.status, 0, chosen.output);
        assert.equal(chosen.output, '\u001b[31mred\u001b[39m\n', `${name}: packed --color`);
        const unchosen = await run(runtime, [coloring], temporary);
        assert.equal(unchosen.output, 'red\n', `${name}: packed run without a choice`);
      },
      async () => {
        const chosen = await run(runtime, [shading, '--background=light'], temporary);
        assert.equal(chosen.output, 'light\n', `${name}: packed --background=light`);
        const unchosen = await run(runtime, [shading], temporary);
        assert.equal(unchosen.output, 'undefined\n', `${name}: packed run without a background`);
        const loud = await run(runtime, [verbosity, '-vv'], temporary);
        assert.equal(loud.status, 0, loud.output);
        assert.equal(loud.stderr, '› debug\n  ┆ trace\nℹ info\n', `${name}: packed -vv`);
        const quiet = await run(runtime, [verbosity, '-q'], temporary);
        assert.equal(quiet.output, '', `${name}: packed -q`);
        const routed = await run(runtime, [patching], temporary);
        assert.equal(routed.status, 0, routed.output);
        assert.equal(routed.output, '0 true routed\n', `${name}: packed patch-console run`);
      },
      async () => {
        const state = join(temporary, `state-${name}`);
        const written = await run(runtime, [logged], temporary, { XDG_STATE_HOME: state });
        assert.equal(written.status, 0, written.output);
        assert.equal(written.output, 'failures:0\n', `${name}: packed logging run`);
        const file = await readFile(join(state, 'packed-logging', 'packed-logging.jsonl'), 'utf8');
        const records = file
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line));
        assert.equal(records.length, 1, `${name}: packed logging wrote one record`);
        assert.deepEqual(
          records.map(({ level, message, fields, plugin }) => ({ fields, level, message, plugin })),
          [
            {
              fields: { count: 3 },
              level: 'info',
              message: 'Logged from the packed plugin.',
              plugin: null,
            },
          ],
          `${name}: packed logging record`,
        );
      },
      async () => {
        const refusedUpdate = await run(runtime, [updating], temporary);
        assert.equal(refusedUpdate.status, 1, refusedUpdate.output);
        assert.equal(
          refusedUpdate.output,
          'packed-update was not built as a release binary, so it cannot update itself. Update it the way you installed it.\n',
          `${name}: packed self-update refusal`,
        );
        const refusedService = await run(runtime, [servicing], temporary);
        assert.equal(refusedService.status, 1, refusedService.output);
        assert.equal(
          refusedService.output,
          'packed-service cannot run a service on win32. Run it on Linux with systemd or macOS with launchd.\n',
          `${name}: packed service refusal`,
        );
        const refusedSkills = await run(runtime, [skilling], temporary);
        assert.equal(refusedSkills.status, 1, refusedSkills.output);
        assert.equal(
          refusedSkills.output,
          'packed-skills cannot find your home folder because HOME is not an absolute path. Set HOME to an absolute path, then run the command again.\n',
          `${name}: packed skills refusal`,
        );
      },
      async () => {
        // Give each runtime its own working directory so concurrent runs do not share `packed-man/`.
        const manpageDir = join(temporary, `manpage-${name}`);
        await mkdir(manpageDir, { recursive: true });
        const generated = await run(runtime, [paging], manpageDir);
        assert.equal(generated.status, 0, generated.output);
        assert.equal(
          generated.output,
          '8 pages\n.TH "PACKED\\-MAN\\-GREET" "1" "" "packed\\-man 1.0.0" ""\n',
          `${name}: packed man pages`,
        );
        const resolved = await run(runtime, [join(temporary, 'dist/directory.js')], temporary);
        assert.equal(resolved.status, 0, resolved.output);
        assert.equal(resolved.output, directories, `${name}: packed applicationDirectory`);
      },
      async () => {
        for (const { argv, expected, reads, env } of invocations) {
          const result = await run(runtime, [entry, ...argv], temporary, env);
          assert.equal(result.status, 0, `${name} exited with ${result.status}: ${result.output}`);
          assert.equal(
            result.stdout,
            expected,
            `${name} printed unexpected bytes for ${reads}: ${result.output}`,
          );
        }
      },
      async () => {
        const result = await run(
          runtime,
          [join(temporary, 'markdown-dist/main.js'), '--help'],
          temporary,
        );
        assert.equal(result.status, 0, result.output);
        assert.equal(
          result.stdout,
          markdownPage,
          `${name}: packed Markdown Details from a text import`,
        );
        const built = await run(runtime, [releaseBundle, 'build'], temporary);
        assert.equal(built.status, 0, built.output);
        assert.equal(built.stdout, 'distributed\n', `${name}: the packed bundle's release facts`);
        const failed = await run(runtime, [releaseBundle, 'fail'], temporary);
        assert.equal(failed.status, 1, failed.output);
        assert.equal(
          failed.output,
          'release-probe: Something went wrong.\n',
          `${name}: the packed bundle's defect`,
        );
      },
      async () => {
        for (const bundler of ['bun', 'rolldown']) {
          const outdir = join(temporary, 'plain-dist', bundler);
          const measuring = await run(runtime, [join(outdir, 'main.js'), 'measure'], temporary);
          assert.equal(measuring.status, 0, measuring.output);
          assert.equal(measuring.stdout, measured, `${name}: the packed bundle ${bundler} built`);
          const failed = await run(runtime, [join(outdir, 'main.js'), 'fail'], temporary);
          assert.equal(failed.status, 1, failed.output);
          assert.match(
            failed.output,
            /^-- UNHANDLED EXCEPTION -+ @loomcli\/core\/foreign-throw\n\nThe bundle failed\.\n/u,
            `${name}: the packed bundle ${bundler} built reports a defect to its author`,
          );
        }
      },
    );
  }
  // The probe's source, and its compile that no bundler baked, read source.
  for (const [runtime, file] of [
    ['bun', 'release.ts'],
    [process.execPath, 'dist/release.js'],
  ]) {
    runtimeChecks.push(async () => {
      const sourced = await run(runtime, [join(temporary, file), 'build'], temporary);
      assert.equal(sourced.status, 0, sourced.output);
      assert.equal(sourced.stdout, 'source\n', `${file}: the unbundled release facts`);
    });
  }
  await mapPool(runtimeChecks, concurrency, (task) => task());
  process.stdout.write(
    `Packed @loomcli/core, @loomcli/plugins, @loomcli/validators, @loomcli/prompts, @loomcli/testing, and @loomcli/eslint-plugin ${version}, and @loomcli/loom ${loomVersion}: ${selected.join(' and ')} linted the seven tarballs with publint and the declarations of the six libraries with attw, ran the installed tarballs, and printed ${invocations.length} expected outputs, the action line, the overridden help page in both variants, the overridden version line, the collected manifest values, the manifest document, the validated and rejected options, a supplied linked prompt, declared option groups with structured failures, dotenv values in argv and named runs, the configured word from the named TOML file and the home YAML file, the three completion scripts, an MCP session from a pack that lists no protocol dependency, a suggestion, a run on a mock process, a color choice, a background choice, a verbosity, a console line the patch-console plugin routed, a log record appended under the state directory, a self-update refusal, a service refusal, a skills refusal, the generated man pages, the installation, log, and cache directories applicationDirectory resolves, the loom bin checking a package's fragments, ${scaffolds.length} scaffolds the loom bin wrote that passed their own check script and, with oxlint and with ESLint, failed on an undescribed option, the Rust authoring skill the packed loom init wrote in a Rust package, ${released.compared ? `skill files the released loom ${released.latest} left byte for byte` : `no released loom run over the skill files, because ${released.latest} is not older than this loom ${loomVersion}`}, Markdown Details imported as text and rendered from a packed loom bundle, a fixture the loom bin bundled that reads distributed while its source reads source, and a fixture Bun and Rolldown bundled with no define that measures text and reads source.\n`,
  );
} finally {
  await rm(temporary, { force: true, recursive: true });
}
