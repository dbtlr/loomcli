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
      PATH: process.env.PATH,
    };
    this.git('init', '--quiet', '--initial-branch=main');
    this.write('rust/.gitignore', '/target/\n');
    this.write('rust/.changes/README.md', '# Change fragments\n');
    this.write('rust/CHANGELOG.md', '# Changelog\n');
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
    fixture.edit('rust/Cargo.toml', '[workspace.package]\nversion = "0.22.0"', '[workspace.package]');
    fixture.commit('build(rust): drop the version');

    const result = await fixture.run(['commit']);

    assert.equal(result.code, 1);
    assert.match(result.stderr, /rust\/Cargo\.toml .*\[workspace\.package\]/u);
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
