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
import { parseArgs } from 'node:util';

const usage = `Usage: release.mjs <command>

  commit    Print the release commit, which set the version HEAD carries.
`;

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

/** A file's text at a commit, or undefined when the commit has no such file. */
function readAt(repository, commit, path) {
  const entry = git(repository, ['ls-tree', '-z', commit, '--', path]);
  return entry === ''
    ? undefined
    : git(repository, ['cat-file', 'blob', entry.split(/[ \t]/u)[2]]);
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

function printCommit() {
  process.stdout.write(`${findRelease(findRepository()).commit}\n`);
}

const commands = {
  commit: { options: {}, run: printCommit },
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
  await command.run(values);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  const invalid = error instanceof InvalidArguments;
  process.stderr.write(`${error.message}\n${invalid ? `\n${usage}` : ''}`);
  process.exitCode = invalid ? 2 : 1;
}
