/**
 * Tests of release.mjs, run as a child process in disposable Git repositories.
 *
 * `cargo` and `gh` are stand-ins on PATH that record their arguments, and the crates.io index is a
 * folder or a server on the loopback address, so nothing here reaches a network or a real registry.
 * One test asks the real `cargo metadata --no-deps` for this workspace's crates.
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('release.mjs', import.meta.url));
const temporary = mkdtempSync(join(realpathSync(tmpdir()), 'loom-release-test-'));
after(() => rmSync(temporary, { force: true, recursive: true }));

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
const requirements = [
  'loomcli-core',
  'loomcli-derive',
  'loomcli-mcp',
  'loomcli-plugins',
  'loomcli-style',
  'loomcli-validators',
];

/** Runs a program without blocking, so a server in this process can answer it. */
function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr, stdout }));
  });
}

const digest = (text) => createHash('sha256').update(text).digest('hex');

/**
 * Stands in for `gh api --include`, printing what gh prints: the status line, the headers, and the
 * body on stdout, and exit 1 with the reason on stderr for a refusal. Its state is a file of refs,
 * tag objects, and Releases.
 */
const standInGh = `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const state = JSON.parse(readFileSync(process.env.STAND_IN_GITHUB, 'utf8'));
const post = args[args.indexOf('--method') + 1] === 'POST';
const body = post ? JSON.parse(readFileSync(0, 'utf8')) : undefined;
const path = args.find((arg) => arg.startsWith('repos/')).replace('repos/dbtlr/loomcli/', '');
appendFileSync(process.env.STAND_IN_CALLS, JSON.stringify({ program: 'gh', path, body }) + '\\n');
function answer(status, value) {
  process.stdout.write('HTTP/2.0 ' + status + '\\nContent-Type: application/json\\r\\n\\r\\n' + JSON.stringify(value));
  if (!status.startsWith('2')) {
    process.stderr.write('gh: ' + value.message + '\\n');
    process.exitCode = 1;
  }
}
if (body !== undefined && path === process.env.STAND_IN_REFUSE_WRITE) {
  answer(process.env.STAND_IN_REFUSAL ?? '403 Forbidden', { message: 'Resource not accessible by integration' });
  return;
}
if (args[0] !== 'api' || !args.includes('--include')) {
  throw new Error('The stand-in answers gh api --include alone.');
} else if (state.failure) {
  answer(state.failure, { message: 'Refused' });
} else if (post) {
  if (path === 'git/tags') {
    state.tags['f'.repeat(40)] = { sha: body.object, type: body.type };
    answer('201 Created', { sha: 'f'.repeat(40) });
  } else if (path === 'git/refs') {
    state.refs[body.ref] = { sha: body.sha, type: 'tag' };
    answer('201 Created', {});
  } else {
    state.releases.push(body.tag_name);
    answer('201 Created', {});
  }
  writeFileSync(process.env.STAND_IN_GITHUB, JSON.stringify(state));
} else {
  const [, kind, key] = /^(git\\/ref|git\\/tags|releases\\/tags)\\/(.*)$/.exec(path);
  const found = {
    'git/ref': state.refs['refs/' + key] && { object: state.refs['refs/' + key] },
    'git/tags': state.tags[key] && { object: state.tags[key] },
    'releases/tags': state.releases.includes(key) && { tag_name: key },
  }[kind];
  found ? answer('200 OK', found) : answer('404 Not Found', { message: 'Not Found' });
}
`;

/**
 * Stands in for cargo. `package` writes a crate file whose bytes depend on the crate and the commit,
 * and `publish` lists the same bytes in the folder index, as a registry does. It fails for the crate
 * STAND_IN_REFUSE names, and refuses the upload alone of the one STAND_IN_REFUSE_UPLOAD names.
 */
const standInCargo = `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const call = { program: 'cargo', args, cwd: process.cwd() };
appendFileSync(process.env.STAND_IN_CALLS, JSON.stringify(call) + '\\n');
const after = (flag) => args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));
const version = /^version = "(.*)"/m.exec(readFileSync('Cargo.toml', 'utf8'))[1];
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const bytes = (crate) => crate + ' ' + version + ' ' + commit;
for (const crate of after('-p')) {
  const { STAND_IN_REFUSE: any, STAND_IN_REFUSE_UPLOAD: upload } = process.env;
  if (crate === any || (args[0] === 'publish' && crate === upload)) {
    process.stderr.write('error: ' + crate + ' is refused\\n');
    process.exit(101);
  }
  if (args[0] === 'package') {
    const folder = after('--target-dir')[0] + '/package';
    mkdirSync(folder, { recursive: true });
    writeFileSync(folder + '/' + crate + '-' + version + '.crate', bytes(crate));
  } else {
    const cksum = createHash('sha256').update(bytes(crate)).digest('hex');
    mkdirSync(process.env.STAND_IN_INDEX + '/lo/om', { recursive: true });
    const line = JSON.stringify({ name: crate, vers: version, cksum, yanked: false });
    appendFileSync(process.env.STAND_IN_INDEX + '/lo/om/' + crate, line + '\\n');
  }
}
`;

/** A disposable repository that holds the files a release reads, with one commit at 0.22.0. */
class Fixture {
  constructor() {
    this.home = mkdtempSync(join(temporary, 'case-'));
    this.root = join(this.home, 'repository');
    mkdirSync(this.root);
    // Nothing of the caller's environment but PATH, so no Git variable or token reaches a child.
    this.env = {
      GIT_AUTHOR_EMAIL: 'author@example.com',
      GIT_AUTHOR_NAME: 'Author',
      GIT_COMMITTER_EMAIL: 'author@example.com',
      GIT_COMMITTER_NAME: 'Author',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_SYSTEM: '/dev/null',
      HOME: this.home,
    };
    this.index = join(this.home, 'index');
    this.calls = join(this.home, 'calls');
    this.sums = join(this.home, 'SHA256SUMS');
    this.github = join(this.home, 'github.json');
    this.setGithub({});
    const programs = join(this.home, 'bin');
    mkdirSync(programs);
    writeFileSync(join(programs, 'gh'), standInGh, { mode: 0o755 });
    writeFileSync(join(programs, 'cargo'), standInCargo, { mode: 0o755 });
    Object.assign(this.env, {
      PATH: `${programs}${delimiter}${process.env.PATH}`,
      STAND_IN_CALLS: this.calls,
      STAND_IN_GITHUB: this.github,
      STAND_IN_INDEX: this.index,
    });
    this.git('init', '--quiet', '--initial-branch=main');
    this.write('rust/.gitignore', '/target/\n');
    this.write('rust/.changes/README.md', '# Change fragments\n');
    this.write('rust/CHANGELOG.md', '# Changelog\n');
    this.write('LICENSE', 'MIT License\n');
    this.cut('0.22.0');
    this.first = this.commit('chore(rust): Release rust/v0.22.0 - commands');
  }

  git(...args) {
    const result = spawnSync('git', args, { cwd: this.root, encoding: 'utf8', env: this.env });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  }

  read(path) {
    return readFileSync(join(this.root, path), 'utf8');
  }

  write(path, text) {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), text);
  }

  edit(path, from, to) {
    const text = this.read(path);
    assert.ok(text.includes(from), `${path} holds ${from}`);
    this.write(path, text.replace(from, to));
  }

  commit(message) {
    this.git('add', '--all');
    this.git('commit', '--quiet', '--allow-empty', `--message=${message}`);
    return this.git('rev-parse', 'HEAD');
  }

  /** Writes what a cut of `version` changes. */
  cut(version) {
    const entries = requirements.map(
      (crate) => `${crate} = { path = "crates/${crate}", version = "${version}" }`,
    );
    this.write(
      'rust/Cargo.toml',
      `[workspace]
members = ["crates/*"]

# A cut sets \`version\` here.
[workspace.package]
version = "${version}"
rust-version = "1.95"

[workspace.dependencies]
${entries.join('\n')}
loomcli-voice = { path = "tools/voice" }
serde = { version = "1", features = ["derive"] }
`,
    );
    for (const crate of crates) {
      this.write(
        `rust/crates/${crate}/README.md`,
        `# ${crate}

Part of [Loom CLI](https://github.com/dbtlr/loomcli). Read the
[guide](https://github.com/dbtlr/loomcli/blob/rust/v${version}/rust/README.md#start), the
[crates](https://github.com/dbtlr/loomcli/tree/rust/v${version}) and the [LICENSE](LICENSE).
`,
      );
    }
    this.write(
      'rust/skills/loom-rust/SKILL.md',
      `---
name: loom-rust
description: Teaches version control of an application.
metadata:
  version: "${version}"
---

# Author a Loom application in Rust
`,
    );
    this.edit(
      'rust/CHANGELOG.md',
      '# Changelog\n',
      `# Changelog\n\n## v${version} - 2026-12-26\n\n- Add a command.\n`,
    );
  }

  /** What GitHub holds: `tag` is the commit an annotated tag of `version` names. */
  setGithub({ failure, release = false, tag, version = '0.22.0' }) {
    const name = `rust/v${version}`;
    const state = {
      failure,
      refs:
        tag === undefined ? {} : { [`refs/tags/${name}`]: { sha: 'e'.repeat(40), type: 'tag' } },
      releases: release ? [name] : [],
      tags: { ['e'.repeat(40)]: { sha: tag, type: 'commit' } },
    };
    writeFileSync(this.github, JSON.stringify(state));
  }

  /** Lists a crate in the index with a checksum, as crates.io appends a published version. */
  list(crate, version, cksum = digest(`${crate} ${version}`)) {
    mkdirSync(join(this.index, 'lo/om'), { recursive: true });
    const line = { cksum, name: crate, vers: version, yanked: false };
    appendFileSync(join(this.index, 'lo/om', crate), `${JSON.stringify(line)}\n`);
  }

  /** The calls the stand-ins recorded, in order. */
  recorded(program) {
    const lines = existsSync(this.calls) ? readFileSync(this.calls, 'utf8').trim().split('\n') : [];
    return lines.map((line) => JSON.parse(line)).filter((call) => call.program === program);
  }

  /** Runs `plan` and reads the outputs it appended for the workflow. */
  async plan(index = pathToFileURL(this.index).href) {
    const outputs = join(this.home, 'outputs');
    writeFileSync(outputs, '');
    const result = await this.run(['plan', `--index=${index}`], {
      env: { GITHUB_OUTPUT: outputs },
    });
    return { ...result, outputs: readFileSync(outputs, 'utf8') };
  }

  /** Runs release.mjs in `rust/`. */
  run(args, { cwd = join(this.root, 'rust'), env = {}, node = [] } = {}) {
    return run(process.execPath, [...node, script, ...args], {
      cwd,
      env: { ...this.env, ...env },
    });
  }
}

describe('commit', () => {
  test('prints the commit that set the version, after main moved on', async () => {
    const fixture = new Fixture();
    fixture.cut('0.23.0');
    const release = fixture.commit('chore(rust): Release rust/v0.23.0 - services');
    fixture.edit('rust/Cargo.toml', 'rust-version = "1.95"', 'rust-version = "1.96"');
    fixture.commit('build(rust): raise the minimum version');
    fixture.write('docs/page.md', 'A page.\n');
    fixture.commit('docs: add a page');

    const result = await fixture.run(['commit']);

    assert.deepEqual(result, { code: 0, stderr: '', stdout: `${release}\n` });
  });

  test('prints the later of two versions that follow each other', async () => {
    const fixture = new Fixture();
    fixture.cut('0.23.0');
    fixture.commit('chore(rust): Release rust/v0.23.0 - services');
    fixture.cut('0.23.1');
    const release = fixture.commit('chore(rust): Release rust/v0.23.1 - a fix');

    assert.equal((await fixture.run(['commit'])).stdout, `${release}\n`);
  });

  test('follows first parents, so a merged branch is released at its merge', async () => {
    const fixture = new Fixture();
    fixture.git('switch', '--quiet', '--create', 'cut');
    fixture.cut('0.23.0');
    fixture.commit('chore(rust): Release rust/v0.23.0 - services');
    fixture.git('switch', '--quiet', 'main');
    fixture.write('docs/page.md', 'A page.\n');
    fixture.commit('docs: add a page');
    fixture.git('merge', '--quiet', '--no-ff', '--message=Merge the cut', 'cut');

    assert.equal((await fixture.run(['commit'])).stdout, `${fixture.git('rev-parse', 'HEAD')}\n`);
  });

  test('fails in a shallow clone', async () => {
    const fixture = new Fixture();
    fixture.write('docs/page.md', 'A page.\n');
    fixture.commit('docs: add a page');
    const clone = join(fixture.home, 'clone');
    fixture.git('clone', '--quiet', '--depth=1', pathToFileURL(fixture.root).href, clone);

    const result = await fixture.run(['commit'], { cwd: clone });

    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /shallow.*git fetch --unshallow/u);
  });

  test('fails when the workspace version cannot be read', async () => {
    const fixture = new Fixture();
    fixture.edit(
      'rust/Cargo.toml',
      '[workspace.package]\nversion = "0.22.0"',
      '[workspace.package]',
    );
    fixture.commit('build(rust): drop the version');

    const result = await fixture.run(['commit']);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /rust\/Cargo\.toml .*\[workspace\.package\]/u);
  });
});

/** Serves an index on the loopback address: `answer` gives the status and body of each read. */
async function serveIndex(context, answer) {
  const server = createServer((request, response) => {
    const { body = '', status = 200 } = answer(request.url.replace('/lo/om/', ''));
    response.writeHead(status).end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

describe('plan', () => {
  test('finds nothing to do for a complete release, whatever its files hold', async () => {
    const fixture = new Fixture();
    fixture.edit('rust/skills/loom-rust/SKILL.md', '"0.22.0"', '"0.21.0"');
    fixture.git('add', '--all');
    fixture.git('commit', '--quiet', '--amend', '--no-edit');
    crates.forEach((crate) => fixture.list(crate, '0.22.0'));
    fixture.setGithub({ release: true, tag: 'a'.repeat(40) });

    const result = await fixture.plan();

    assert.equal(result.stderr, '');
    assert.equal(result.code, 0);
    assert.equal(result.outputs, 'version=0.22.0\npublish=false\nrecord=false\nnotes=false\n');
    assert.match(result.stdout, /Nothing is missing/u);
  });

  test('publishes and records a version nothing holds yet', async () => {
    const fixture = new Fixture();
    crates.forEach((crate) => fixture.list(crate, '0.22.0'));
    fixture.setGithub({ release: true, tag: fixture.first });
    fixture.cut('0.23.0');
    const release = fixture.commit('chore(rust): Release rust/v0.23.0 - services');

    const result = await fixture.plan();

    assert.equal(result.stderr, '');
    assert.equal(result.outputs, 'version=0.23.0\npublish=true\nrecord=true\nnotes=true\n');
    assert.ok(result.stdout.includes(release));
  });

  test('publishes when one crate is missing', async () => {
    const fixture = new Fixture();
    crates.slice(0, 7).forEach((crate) => fixture.list(crate, '0.22.0'));

    const result = await fixture.plan();

    assert.equal(result.outputs, 'version=0.22.0\npublish=true\nrecord=true\nnotes=true\n');
    assert.match(result.stdout, /loomcli-prompts .*published/u);
    assert.match(result.stdout, /loomcli-testing .*missing/u);
  });

  test('records without notes when the Release exists and the tag does not', async () => {
    const fixture = new Fixture();
    crates.forEach((crate) => fixture.list(crate, '0.22.0'));
    fixture.setGithub({ release: true });

    const result = await fixture.plan();

    assert.equal(result.outputs, 'version=0.22.0\npublish=false\nrecord=true\nnotes=false\n');
  });

  test('names every wrong link, the skill, and the tag at the release commit', async () => {
    const fixture = new Fixture();
    fixture.cut('0.23.0');
    fixture.edit('rust/crates/loomcli-mcp/README.md', 'blob/rust/v0.23.0/', 'blob/main/');
    fixture.edit('rust/crates/loomcli-style/README.md', 'tree/rust/v0.23.0)', 'tree/rust/v0.22.0)');
    fixture.edit('rust/skills/loom-rust/SKILL.md', '"0.23.0"', '"0.22.0"');
    const release = fixture.commit('chore(rust): Release rust/v0.23.0 - services');
    fixture.setGithub({ tag: fixture.first, version: '0.23.0' });
    // The same files corrected on main do not reach the release commit.
    fixture.cut('0.23.0');
    fixture.commit('docs(rust): correct the links');

    const result = await fixture.plan();

    assert.equal(result.code, 1);
    assert.equal(result.outputs, '');
    assert.match(result.stderr, /loomcli-mcp\/README\.md .*blob\/main/u);
    assert.match(result.stderr, /loomcli-style\/README\.md .*tree\/rust\/v0\.22\.0/u);
    assert.match(result.stderr, /SKILL\.md .*0\.22\.0/u);
    assert.ok(result.stderr.includes(fixture.first) && result.stderr.includes(release));
  });

  test('ignores the same mistakes on the tip of main', async () => {
    const fixture = new Fixture();
    fixture.edit('rust/crates/loomcli-mcp/README.md', 'blob/rust/v0.22.0/', 'blob/main/');
    fixture.edit('rust/skills/loom-rust/SKILL.md', '"0.22.0"', '"0.21.0"');
    fixture.commit('docs(rust): change the links');

    const result = await fixture.plan();

    assert.equal(result.stderr, '');
    assert.equal(result.code, 0);
  });

  test('fails when the index answers 500, and takes 404 as a missing crate', async (context) => {
    const fixture = new Fixture();
    let status = 404;
    const index = await serveIndex(context, () => ({ status }));

    assert.match((await fixture.plan(index)).outputs, /publish=true/u);
    status = 500;
    const failed = await fixture.plan(index);

    assert.equal(failed.code, 1);
    assert.equal(failed.outputs, '');
    assert.match(failed.stderr, /500/u);
  });

  test('fails when GitHub refuses a read, rather than taking the tag as absent', async () => {
    const fixture = new Fixture();
    fixture.setGithub({ failure: '403 Forbidden' });

    const result = await fixture.plan();

    assert.equal(result.code, 1);
    assert.equal(result.outputs, '');
    assert.match(result.stderr, /403/u);
  });
});

/** The checksum of the package the stand-in cargo makes of a crate at a commit. */
const packaged = (crate, version, commit) => digest(`${crate} ${version} ${commit}`);

const sumsOf = (version, commit) =>
  crates
    .map((crate) => `${packaged(crate, version, commit)}  ${crate}-${version}.crate\n`)
    .join('');

describe('package', () => {
  test('packages the eight crates together and writes their checksums', async () => {
    const fixture = new Fixture();

    const result = await fixture.run(['package', `--sums=${fixture.sums}`]);

    assert.equal(result.stderr, '');
    assert.equal(result.code, 0);
    assert.equal(readFileSync(fixture.sums, 'utf8'), sumsOf('0.22.0', fixture.first));
    const [call, ...others] = fixture.recorded('cargo');
    assert.deepEqual(others, []);
    assert.equal(call.cwd, join(fixture.root, 'rust'));
    assert.deepEqual(call.args.slice(0, 2), ['package', '--locked']);
    assert.ok(!call.args.includes('--no-verify'));
    assert.equal(call.args[call.args.indexOf('--registry') + 1], 'crates-io');
  });

  test('passes --no-verify and --registry on to cargo', async () => {
    const fixture = new Fixture();

    await fixture.run(['package', '--sums', fixture.sums, '--no-verify', '--registry=local']);

    const [{ args }] = fixture.recorded('cargo');
    assert.ok(args.includes('--no-verify'));
    assert.equal(args[args.indexOf('--registry') + 1], 'local');
  });

  test('refuses a commit after the release commit', async () => {
    const fixture = new Fixture();
    fixture.write('docs/page.md', 'A page.\n');
    fixture.commit('docs: add a page');

    const result = await fixture.run(['package', `--sums=${fixture.sums}`]);

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes(`git switch --detach ${fixture.first}`));
    assert.deepEqual(fixture.recorded('cargo'), []);
  });

  test('refuses a changed or an untracked file under rust/, and no other', async () => {
    const fixture = new Fixture();
    fixture.write('notes.md', 'Notes.\n');
    assert.equal((await fixture.run(['package', `--sums=${fixture.sums}`])).code, 0);
    rmSync(fixture.sums);
    fixture.write('rust/crates/loomcli-core/src/extra.rs', '');

    const result = await fixture.run(['package', `--sums=${fixture.sums}`]);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /loomcli-core\/src\/extra\.rs/u);
    assert.ok(!existsSync(fixture.sums));
  });

  test('refuses a changed root LICENSE, which every crate links to and packages', async () => {
    const fixture = new Fixture();
    fixture.write('LICENSE', 'Another license\n');

    const result = await fixture.run(['package', `--sums=${fixture.sums}`]);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /LICENSE/u);
    assert.ok(!existsSync(fixture.sums));
    assert.deepEqual(fixture.recorded('cargo'), []);
  });

  test('writes no checksums when cargo fails', async () => {
    const fixture = new Fixture();

    const result = await fixture.run(['package', `--sums=${fixture.sums}`], {
      env: { STAND_IN_REFUSE: 'loomcli-mcp' },
    });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /cargo package failed/u);
    assert.ok(!existsSync(fixture.sums));
  });

  test('orders exactly the publishable crates of this workspace after their dependencies', async () => {
    const fixture = new Fixture();
    await fixture.run(['package', `--sums=${fixture.sums}`]);
    const order = readFileSync(fixture.sums, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('  ')[1].replace('-0.22.0.crate', ''));

    const metadata = spawnSync('cargo', ['metadata', '--no-deps', '--format-version=1'], {
      cwd: dirname(dirname(script)),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    assert.equal(metadata.status, 0, metadata.stderr);
    const publishable = JSON.parse(metadata.stdout).packages.filter(
      ({ publish }) => publish === null,
    );

    assert.deepEqual([...order].sort(), publishable.map(({ name }) => name).sort());
    const required = new Set();
    for (const { dependencies, name } of publishable) {
      for (const dependency of dependencies) {
        if (dependency.kind !== 'dev' && order.includes(dependency.name)) {
          required.add(dependency.name);
          assert.ok(
            order.indexOf(dependency.name) < order.indexOf(name),
            `${dependency.name} is published before ${name}`,
          );
        }
      }
    }
    // The guard's tests hold it to this list of requirements.
    assert.deepEqual([...required].sort(), requirements);
  });
});

describe('publish', () => {
  /** A repository whose checksums file holds what its release commit packages. */
  function checkedFixture() {
    const fixture = new Fixture();
    writeFileSync(fixture.sums, sumsOf('0.22.0', fixture.first));
    return fixture;
  }

  const publish = (fixture, args = [], options = {}) =>
    fixture.run(
      [
        'publish',
        `--sums=${fixture.sums}`,
        '--registry=local',
        `--index=${options.index ?? pathToFileURL(fixture.index).href}`,
        ...args,
      ],
      options,
    );

  /** The crates each `cargo publish` named, in order. */
  const uploads = (fixture) =>
    fixture
      .recorded('cargo')
      .filter(({ args }) => args[0] === 'publish')
      .map(({ args }) => args[args.indexOf('-p') + 1]);

  test('publishes every crate in order, from packages it does not build', async () => {
    const fixture = checkedFixture();

    const result = await publish(fixture);

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(uploads(fixture), crates);
    for (const { args, cwd } of fixture.recorded('cargo')) {
      assert.equal(cwd, join(fixture.root, 'rust'));
      assert.ok(args.includes('--no-verify') && args.includes('--locked'));
      assert.equal(args[args.indexOf('--registry') + 1], 'local');
    }
  });

  test('names crates.io to cargo, whose configuration can set another default', async () => {
    const fixture = checkedFixture();
    // crates.io's index answers that it has no such crate, and nothing reaches the network.
    const emptyIndex = `data:text/javascript,${encodeURIComponent(
      'globalThis.fetch = async () => new Response("", { status: 404 });',
    )}`;

    const result = await fixture.run(['publish', `--sums=${fixture.sums}`], {
      node: ['--import', emptyIndex],
    });

    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(uploads(fixture), crates);
    for (const { args } of fixture.recorded('cargo')) {
      assert.equal(args[args.indexOf('--registry') + 1], 'crates-io');
    }
  });

  test('finishes a release that stopped partway, and a third run uploads nothing', async () => {
    const fixture = checkedFixture();

    assert.equal((await publish(fixture, ['--limit=3'])).code, 0);
    assert.deepEqual(uploads(fixture), crates.slice(0, 3));
    assert.equal((await publish(fixture)).code, 0);
    assert.deepEqual(uploads(fixture), crates);
    const third = await publish(fixture);

    assert.equal(third.code, 0);
    assert.match(third.stdout, /Nothing to publish/u);
    assert.deepEqual(uploads(fixture), crates);
  });

  test('stops at the first upload that fails, and a later run continues there', async () => {
    const fixture = checkedFixture();
    // Only the upload is refused, because the packages are made before it.
    const refused = await publish(fixture, [], { env: { STAND_IN_REFUSE_UPLOAD: 'loomcli-mcp' } });

    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /loomcli-mcp/u);
    assert.deepEqual(uploads(fixture), crates.slice(0, 5));
    assert.equal((await publish(fixture)).code, 0);
    assert.deepEqual(uploads(fixture).slice(5), crates.slice(4));
  });

  test('stops before the first upload when a published crate has other bytes', async () => {
    const fixture = checkedFixture();
    fixture.list('loomcli-testing', '0.22.0', digest('another source'));

    const result = await publish(fixture);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /loomcli-testing/u);
    assert.ok(result.stderr.includes(digest('another source')));
    assert.deepEqual(uploads(fixture), []);
  });

  test('stops before it reads the index when its packages differ from the checked ones', async () => {
    const fixture = checkedFixture();
    const sums = sumsOf('0.22.0', fixture.first);
    const wrong = [
      ['another checksum', sums.replace(/^[0-9a-f]{64}(?=  loomcli-core-)/mu, digest('other'))],
      ['a crate left out', sums.replace(/^.*loomcli-core-.*\n/mu, '')],
      ['an empty file', ''],
    ];

    for (const [name, text] of wrong) {
      writeFileSync(fixture.sums, text);
      const result = await publish(fixture, [], { index: 'http://127.0.0.1:1' });

      assert.equal(result.code, 1, name);
      assert.match(result.stderr, /loomcli-core/u, name);
      assert.doesNotMatch(result.stderr, /index/u, name);
    }
    assert.deepEqual(uploads(fixture), []);
  });

  test('publishes nothing when one index read fails', async (context) => {
    const fixture = checkedFixture();
    const index = await serveIndex(context, (crate) => ({
      status: crate === 'loomcli-testing' ? 500 : 404,
    }));

    const result = await publish(fixture, [], { index });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /loomcli-testing.*500/u);
    assert.deepEqual(uploads(fixture), []);
  });

  test('ends after the comparisons with --check-only', async () => {
    const fixture = checkedFixture();

    const passed = await publish(fixture, ['--check-only']);
    fixture.list('loomcli-style', '0.22.0', digest('another source'));
    const failed = await publish(fixture, ['--check-only']);

    assert.equal(passed.code, 0, passed.stderr);
    assert.equal(failed.code, 1);
    assert.deepEqual(uploads(fixture), []);
  });

  test('refuses a commit after the release commit', async () => {
    const fixture = checkedFixture();
    fixture.write('docs/page.md', 'A page.\n');
    fixture.commit('docs: add a page');

    assert.equal((await publish(fixture)).code, 1);
    assert.deepEqual(fixture.recorded('cargo'), []);
  });

  test('refuses a registry without its index, and an index without its registry', async () => {
    const fixture = checkedFixture();
    const sums = `--sums=${fixture.sums}`;

    for (const option of ['--registry=local', `--index=${pathToFileURL(fixture.index).href}`]) {
      const result = await fixture.run(['publish', sums, option]);

      assert.equal(result.code, 2);
      assert.match(result.stderr, /--registry and --index/u);
    }
    assert.deepEqual(fixture.recorded('cargo'), []);
  });

  for (const limit of ['0', '-1', 'three', '']) {
    test(`refuses --limit=${limit} with status 2`, async () => {
      const fixture = checkedFixture();

      const result = await publish(fixture, [`--limit=${limit}`]);

      assert.equal(result.code, 2);
      assert.match(result.stderr, /^--limit/u);
      assert.deepEqual(fixture.recorded('cargo'), []);
    });
  }
});

describe('record', () => {
  /** Ends each wait of the script at once. The timers of its HTTP client stay as they are. */
  const noWaiting = [
    '--import',
    `data:text/javascript,${encodeURIComponent(`
      import { syncBuiltinESMExports } from 'node:module';
      import timers from 'node:timers/promises';
      timers.setTimeout = async () => {};
      syncBuiltinESMExports();
    `)}`,
  ];

  /** A repository whose release commit is published, with notes to record. */
  function publishedFixture() {
    const fixture = new Fixture();
    fixture.notes = join(fixture.home, 'notes.md');
    writeFileSync(fixture.notes, '- Add a "quoted" $(command).\n');
    crates.forEach((crate) =>
      fixture.list(crate, '0.22.0', packaged(crate, '0.22.0', fixture.first)),
    );
    return fixture;
  }

  const record = (fixture, args = [], index = pathToFileURL(fixture.index).href) =>
    fixture.run(
      ['record', `--notes=${fixture.notes}`, '--registry=local', `--index=${index}`, ...args],
      { node: noWaiting },
    );

  const writes = (fixture) => fixture.recorded('gh').filter(({ body }) => body !== undefined);

  const tagWrites = (fixture) => [
    {
      body: {
        message: 'Loom CLI for Rust 0.22.0',
        object: fixture.first,
        tag: 'rust/v0.22.0',
        type: 'commit',
      },
      path: 'git/tags',
      program: 'gh',
    },
    {
      body: { ref: 'refs/tags/rust/v0.22.0', sha: 'f'.repeat(40) },
      path: 'git/refs',
      program: 'gh',
    },
  ];
  const releaseWrite = {
    body: {
      body: '- Add a "quoted" $(command).\n',
      draft: false,
      make_latest: 'false',
      name: 'rust/v0.22.0',
      prerelease: false,
      tag_name: 'rust/v0.22.0',
    },
    path: 'releases',
    program: 'gh',
  };

  test('creates the annotated tag, then the Release, and a second run writes nothing', async () => {
    const fixture = publishedFixture();

    const first = await record(fixture);
    const second = await record(fixture);

    assert.equal(first.code, 0, first.stderr);
    assert.equal(second.code, 0, second.stderr);
    assert.deepEqual(writes(fixture), [...tagWrites(fixture), releaseWrite]);
    assert.ok(fixture.recorded('cargo').every(({ args }) => args.includes('--no-verify')));
  });

  test('keeps a tag on the release commit, and creates the missing Release', async () => {
    const fixture = publishedFixture();
    fixture.setGithub({ tag: fixture.first });

    assert.equal((await record(fixture)).code, 0);
    assert.deepEqual(writes(fixture), [releaseWrite]);
  });

  test('keeps an existing Release, and creates the missing tag without notes', async () => {
    const fixture = publishedFixture();
    fixture.setGithub({ release: true });
    rmSync(fixture.notes);

    assert.equal((await record(fixture)).code, 0);
    assert.deepEqual(writes(fixture), tagWrites(fixture));
  });

  test('fails for a tag on another commit', async () => {
    const fixture = publishedFixture();
    fixture.setGithub({ tag: 'a'.repeat(40) });

    const result = await record(fixture);

    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('a'.repeat(40)) && result.stderr.includes(fixture.first));
    assert.deepEqual(writes(fixture), []);
  });

  test('says how to finish when GitHub refuses the tag, and creates no Release', async () => {
    const fixture = publishedFixture();

    const result = await fixture.run(
      [
        'record',
        `--notes=${fixture.notes}`,
        '--registry=local',
        `--index=${pathToFileURL(fixture.index).href}`,
      ],
      { env: { STAND_IN_REFUSE_WRITE: 'git/refs' }, node: noWaiting },
    );

    assert.equal(result.code, 1);
    assert.match(result.stderr, /git\/refs \(403\): .*Resource not accessible by integration/u);
    assert.match(result.stderr, /changed a workflow file/u);
    assert.match(result.stderr, /"When the workflow stops"/u);
    assert.deepEqual(writes(fixture), tagWrites(fixture));
  });

  test('says to run again when GitHub fails while it creates the tag', async () => {
    const fixture = publishedFixture();

    const result = await fixture.run(
      [
        'record',
        `--notes=${fixture.notes}`,
        '--registry=local',
        `--index=${pathToFileURL(fixture.index).href}`,
      ],
      {
        env: { STAND_IN_REFUSAL: '502 Bad Gateway', STAND_IN_REFUSE_WRITE: 'git/refs' },
        node: noWaiting,
      },
    );

    assert.equal(result.code, 1);
    assert.match(result.stderr, /git\/refs \(502\)/u);
    assert.match(result.stderr, /run this again/u);
    assert.doesNotMatch(result.stderr, /workflow file/u);
    assert.deepEqual(writes(fixture), tagWrites(fixture));
  });

  test('writes nothing when the notes are missing or blank', async () => {
    const fixture = publishedFixture();
    writeFileSync(fixture.notes, '\n');
    assert.equal((await record(fixture)).code, 1);
    rmSync(fixture.notes);

    const result = await record(fixture);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /notes/u);
    assert.deepEqual(writes(fixture), []);
  });

  test('prints what it would create with --dry-run, and writes nothing', async () => {
    const fixture = publishedFixture();

    const result = await record(fixture, ['--dry-run']);

    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Would create the tag rust\/v0\.22\.0/u);
    assert.match(result.stdout, /Would create the GitHub Release rust\/v0\.22\.0/u);
    assert.deepEqual(writes(fixture), []);
  });

  test('waits for an index that lags', async (context) => {
    const fixture = publishedFixture();
    let reads = 0;
    const index = await serveIndex(context, (crate) => {
      const lagging = crate === 'loomcli-testing' && (reads += 1) <= 2;
      return lagging
        ? { status: 404 }
        : { body: readFileSync(join(fixture.index, 'lo/om', crate), 'utf8') };
    });

    assert.equal((await record(fixture, [], index)).code, 0);
    assert.equal(reads, 3);
    assert.equal(writes(fixture).length, 3);
  });

  test('records nothing when a crate never appears', async () => {
    const fixture = publishedFixture();
    rmSync(join(fixture.index, 'lo/om/loomcli-testing'));

    const result = await record(fixture);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /loomcli-testing/u);
    assert.deepEqual(fixture.recorded('gh'), []);
  });

  test('records nothing when a published crate has other bytes', async () => {
    const fixture = publishedFixture();
    rmSync(join(fixture.index, 'lo/om/loomcli-core'));
    fixture.list('loomcli-core', '0.22.0', digest('another source'));

    const result = await record(fixture);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /another source.*\n.*loomcli-core/u);
    assert.deepEqual(fixture.recorded('gh'), []);
  });
});

describe('guard', () => {
  const releaseTitle = 'chore(rust): Release rust/v0.23.0 - system services';
  const passed = { code: 0, stderr: '', stdout: 'Rust release checks passed.\n' };

  /** Commits a cut on a branch, after `change` edits it, and guards it against main. */
  async function guardCut(title, change = () => {}, version = '0.23.0') {
    const fixture = new Fixture();
    fixture.git('switch', '--quiet', '--create', 'release');
    fixture.cut(version);
    change(fixture);
    fixture.commit(title);
    return fixture.run(['guard', '--base=main', `--title=${title}`]);
  }

  /** The failures a run named, one on each line. */
  function failuresOf(result) {
    assert.equal(result.code, 1);
    assert.equal(result.stdout, '');
    return result.stderr.trim().split('\n');
  }

  test('passes a release that satisfies every rule', async () => {
    assert.deepEqual(await guardCut(releaseTitle), passed);
  });

  test('passes an ordinary pull request, and compares it with the merge base', async () => {
    const fixture = new Fixture();
    fixture.git('switch', '--quiet', '--create', 'topic');
    fixture.write('rust/.changes/fix.md', '- Fix a command.\n');
    fixture.edit('rust/Cargo.toml', 'serde = { version = "1"', 'serde = { version = "2"');
    fixture.commit('fix(rust): a command');
    fixture.git('switch', '--quiet', 'main');
    fixture.cut('0.23.0');
    fixture.commit(releaseTitle);

    const args = ['guard', '--base=main', '--head=topic', '--title=fix(rust): a command'];

    assert.deepEqual(await fixture.run(args), passed);
  });

  test('refuses an ordinary pull request that changes the version', async () => {
    const [first, ...others] = failuresOf(await guardCut('feat(rust): system services'));

    assert.match(first, /\[workspace\.package\].*0\.22\.0.*0\.23\.0.*chore\(rust\): Release/u);
    assert.equal(others.length, requirements.length);
  });

  test('refuses an ordinary pull request that changes one requirement', async () => {
    const fixture = new Fixture();
    fixture.git('switch', '--quiet', '--create', 'topic');
    fixture.edit(
      'rust/Cargo.toml',
      'path = "crates/loomcli-mcp", version = "0.22.0"',
      'path = "crates/loomcli-mcp", version = "0.23.0"',
    );
    fixture.commit('fix(mcp): a requirement');

    const failures = failuresOf(
      await fixture.run(['guard', '--base', 'main', '--title', 'fix(mcp): a requirement']),
    );

    assert.equal(failures.length, 1);
    assert.match(failures[0], /loomcli-mcp.*0\.22\.0.*0\.23\.0/u);
  });

  for (const title of [
    'chore(rust): Release rust/v0.23.0',
    'chore(rust): Release rust/v0.23.0 - ',
    'chore(rust): Release 0.23.0 - system services',
    'chore(rust): Release rust/v0.23.0-rc.1 - system services',
    'chore(rust): Release rust/v0.23.0 - system services\nand more',
    'chore(rust): Released',
  ]) {
    test(`refuses the title ${JSON.stringify(title)}`, async () => {
      const failures = failuresOf(await guardCut(title));

      assert.equal(failures.length, 1);
      assert.match(failures[0], /title.*chore\(rust\): Release rust\/v<version> - <description>/u);
    });
  }

  const rules = [
    [
      'a workspace version',
      'rust/Cargo.toml',
      '\nversion = "0.23.0"',
      '\nversion = "0.23.1"',
      /\[workspace\.package\].*0\.23\.1/u,
    ],
    [
      'a requirement',
      'rust/Cargo.toml',
      'style", version = "0.23.0"',
      'style", version = "0.22.0"',
      /loomcli-style.*0\.22\.0/u,
    ],
    [
      'a requirement with no version',
      'rust/Cargo.toml',
      'style", version = "0.23.0"',
      'style"',
      /loomcli-style.*no version/u,
    ],
    [
      'a changelog section',
      'rust/CHANGELOG.md',
      '## v0.23.0 ',
      '## v0.23.01 ',
      /CHANGELOG\.md.*0\.23\.0/u,
    ],
    [
      'a README link',
      'rust/crates/loomcli-core/README.md',
      'blob/rust/v0.23.0/',
      'blob/main/',
      /loomcli-core\/README\.md.*blob\/main/u,
    ],
    ['the skill', 'rust/skills/loom-rust/SKILL.md', '"0.23.0"', '"0.22.0"', /SKILL\.md.*0\.22\.0/u],
  ];
  for (const [name, path, from, to, expected] of rules) {
    test(`refuses a release that misses ${name}`, async () => {
      const result = await guardCut(releaseTitle, (fixture) => fixture.edit(path, from, to));
      const failures = failuresOf(result);

      assert.equal(failures.length, 1);
      assert.match(failures[0], expected);
    });
  }

  test('refuses a release that leaves a fragment pending', async () => {
    const result = await guardCut(releaseTitle, (fixture) =>
      fixture.write('rust/.changes/feature.list.md', '- Add a list.\n'),
    );

    const failures = failuresOf(result);

    assert.equal(failures.length, 1);
    assert.match(failures[0], /^rust\/\.changes\/feature\.list\.md is still pending/u);
  });

  test('refuses a release whose tag exists', async () => {
    const result = await guardCut(releaseTitle, (fixture) => fixture.git('tag', 'rust/v0.23.0'));

    const failures = failuresOf(result);

    assert.equal(failures.length, 1);
    assert.match(failures[0], /^The tag rust\/v0\.23\.0 exists/u);
  });

  for (const version of ['0.22.0', '0.9.0']) {
    test(`refuses a release of ${version} over 0.22.0`, async () => {
      const title = `chore(rust): Release rust/v${version} - services`;
      const failures = failuresOf(await guardCut(title, () => {}, version));

      assert.equal(failures.length, 1);
      assert.match(failures[0], /above 0\.22\.0/u);
    });
  }

  test('names every failed check in one run', async () => {
    const result = await guardCut(releaseTitle, (fixture) => {
      for (const [, path, from, to] of rules.filter(([name]) => !name.includes('no version'))) {
        fixture.edit(path, from, to);
      }
      fixture.write('rust/.changes/fix.md', '- Fix a command.\n');
      fixture.git('tag', 'rust/v0.23.0');
    });

    assert.equal(failuresOf(result).length, 7);
  });

  test('reads commits, not the working tree', async () => {
    const fixture = new Fixture();
    fixture.cut('0.23.0');

    assert.deepEqual(await fixture.run(['guard', '--base=HEAD', '--title=docs: a page']), passed);
  });

  test('fails for a base the checkout does not hold', async () => {
    const result = await new Fixture().run(['guard', '--base=--all', '--title=docs: a page']);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /--all/u);
  });

  test('requires a base and a title', async () => {
    const fixture = new Fixture();

    assert.equal((await fixture.run(['guard', '--base=main'])).code, 2);
    assert.equal((await fixture.run(['guard', '--title=docs: a page'])).code, 2);
  });
});

describe('arguments', () => {
  for (const args of [[], ['ship'], ['commit', '--force'], ['commit', 'main']]) {
    test(`refuses "${args.join(' ')}" with status 2`, async () => {
      const result = await new Fixture().run(args);

      assert.equal(result.code, 2);
      assert.match(result.stderr, /Usage: release\.mjs/u);
    });
  }
});
