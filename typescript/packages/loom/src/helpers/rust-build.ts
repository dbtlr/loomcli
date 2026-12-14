import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { array, literal, nullable, object, safeParse, string } from 'valibot';

import {
  cargoBuildFailed,
  missingCargo,
  missingRustc,
  noCargoExecutable,
  noCargoRepository,
  noHostTriple,
  noReleasePlatform,
  rustcFailed,
  unreadableCargoRepository,
} from '../commands/build/messages.js';
import { releaseAssetName } from './build-facts.js';
import type { Build, BuildFacts } from './build-facts.js';
import { staged } from './build.js';
import { stopSignal } from './bun.js';
import { cargoManifestFile, cargoRepository, cargoVersion } from './cargo-manifest.js';
import type { CargoManifest } from './cargo-manifest.js';
import { cannotRun } from './messages.js';
import type { RunHost } from './run-host.js';
import { withSumsLine } from './sha256sums.js';
import { systemErrorCode } from './system-error.js';

/*
 * The Rust adapter's build, under ADR-0223: the release platform of a target triple, the release
 * facts a Rust build bakes through `LOOM_RELEASE`, the host triple `rustc -vV` reports, and the
 * `cargo build` whose binary is copied into place with its line in `SHA256SUMS`.
 */

/** The target triples a release builds, each with the platform its asset name carries. */
const releasePlatforms: ReadonlyMap<string, string> = new Map([
  ['x86_64-unknown-linux-gnu', 'linux-x64'],
  ['aarch64-unknown-linux-gnu', 'linux-arm64'],
  ['x86_64-unknown-linux-musl', 'linux-x64-musl'],
  ['aarch64-unknown-linux-musl', 'linux-arm64-musl'],
  ['x86_64-apple-darwin', 'darwin-x64'],
  ['aarch64-apple-darwin', 'darwin-arm64'],
]);

/**
 * The release platform of a target triple, such as `linux-x64` for `x86_64-unknown-linux-gnu`. A
 * triple outside the table fails, because a release names its binary by the platform.
 */
function releasePlatform(triple: string): string {
  const platform = releasePlatforms.get(triple);
  if (platform === undefined) {
    throw new Error(noReleasePlatform(triple, [...releasePlatforms.keys()]));
  }
  return platform;
}

/** The repository a Rust release names: `--repository`, else the one `Cargo.toml` names. */
function releaseRepository(manifest: CargoManifest, option: string | undefined): string {
  if (option !== undefined) {
    return option;
  }
  const repository = cargoRepository(manifest);
  switch (repository.kind) {
    case 'absent': {
      throw new Error(noCargoRepository(manifest.path));
    }
    case 'unreadable': {
      throw new Error(unreadableCargoRepository(manifest.path));
    }
    case 'address': {
      return repository.repository;
    }
    default: {
      const exhaustive: never = repository;
      return exhaustive;
    }
  }
}

/** What a Rust build asks of the facts: the build, and the release's platform and options. */
interface CargoFactsRequest {
  readonly build: Build;
  readonly manifest: CargoManifest;
  /** The release name, read only for a release, whose asset carries it. */
  readonly name: () => string;
  /** The release options: the platform, `--repository`, and the configuration file's `tagPrefix`. */
  readonly release:
    | {
        readonly platform: string;
        readonly repository: string | undefined;
        readonly tagPrefix: string | undefined;
      }
    | undefined;
}

/**
 * The release facts a Rust build bakes, in the shape and order the TypeScript adapter bakes them:
 * the build, `compiled`, always `true` for a binary cargo builds, and under a release the asset,
 * the repository, the tag prefix when the configuration file sets one, and the version from
 * `Cargo.toml`.
 */
function cargoFacts({ build, manifest, name, release }: CargoFactsRequest): BuildFacts {
  if (release === undefined) {
    return { build, compiled: true };
  }
  return {
    build,
    compiled: true,
    release: {
      asset: releaseAssetName(name(), release.platform),
      repository: releaseRepository(manifest, release.repository),
      ...(release.tagPrefix === undefined ? {} : { tagPrefix: release.tagPrefix }),
      version: cargoVersion(manifest).text,
    },
  };
}

/** One program to run: its words, where it runs, and the sentence for a missing program. */
interface ProgramRun {
  readonly args: readonly string[];
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly missing: string;
}

/**
 * Runs a program through the run's host and waits for it, collecting its stdout while its stderr
 * reaches the operator, so a compiler's diagnostics show as it writes them. Once the run is
 * cancelled, the program receives the signal loom received, and a shutdown that ends before it
 * does kills it. It answers the exit code and stdout, or `undefined` once the run is cancelled. A
 * program that cannot start fails with a sentence that names why.
 */
async function supervise(run: RunHost, call: ProgramRun) {
  const child = run.host.spawn(call.command, call.args, {
    cwd: call.cwd,
    env: call.env,
    stderr: 'inherit',
  });
  const stop = () => {
    child.kill(stopSignal(run.signal));
  };
  const { signal } = run;
  if (signal.aborted) {
    stop();
  } else {
    signal.addEventListener('abort', stop, { once: true });
  }
  const removeKill = run.onShutdown(() => {
    child.kill('SIGKILL');
  });
  try {
    const exit = await child.exited;
    if (exit.kind === 'unstarted') {
      const code = systemErrorCode(exit.error);
      throw new Error(code === 'ENOENT' ? call.missing : cannotRun(call.command, code), {
        cause: exit.error,
      });
    }
    if (signal.aborted) {
      return undefined;
    }
    return { code: exit.kind === 'exited' ? exit.code : 1, stdout: exit.stdout.text };
  } finally {
    removeKill();
    signal.removeEventListener('abort', stop);
  }
}

/**
 * The host triple `rustc -vV` reports, read in the package directory, where rustup picks the
 * package's toolchain.
 */
async function hostTriple(run: RunHost, directory: string): Promise<string> {
  const call = { args: ['-vV'], command: 'rustc', cwd: directory, env: run.host.env };
  const result = await supervise(run, { ...call, missing: missingRustc });
  if (result === undefined) {
    run.signal.throwIfAborted();
    return '';
  }
  if (result.code !== 0) {
    throw new Error(rustcFailed(result.code));
  }
  const host = /^host: (?<triple>\S+)\s*$/mu.exec(result.stdout)?.groups?.triple;
  if (host === undefined) {
    throw new Error(noHostTriple);
  }
  return host;
}

/** The part of a cargo JSON message that names a built executable. */
const artifactTarget = object({ kind: array(string()), name: string() });

const artifactMessage = object({
  executable: nullable(string()),
  reason: literal('compiler-artifact'),
  target: artifactTarget,
});

/** The artifact a line of cargo's JSON messages reports, or `undefined` for any other line. */
function artifactOf(line: string) {
  try {
    const parsed = safeParse(artifactMessage, JSON.parse(line));
    return parsed.success ? parsed.output : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The executable cargo built for the binary target, the last `compiler-artifact` message that names
 * it, or `undefined` when none does. A line that is not such a message is skipped.
 */
function builtExecutable(stdout: string, bin: string): string | undefined {
  const artifact = stdout
    .split('\n')
    .map(artifactOf)
    .findLast((each) => each?.target.name === bin && each.target.kind.includes('bin'));
  return artifact?.executable ?? undefined;
}

/** The SHA-256 digest of a file, in lowercase hexadecimal, as `SHA256SUMS` lists it. */
function digestOf(path: string) {
  const bytes = readFileSync(path);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * One Rust build: the package directory, the binary target cargo builds, the facts it bakes, the
 * file the binary is copied to, and the triple cargo builds for, or `undefined` for cargo's own.
 */
interface CargoPlan {
  readonly bin: string;
  readonly directory: string;
  readonly facts: BuildFacts;
  readonly output: string;
  readonly triple: string | undefined;
}

/**
 * Runs `cargo build --release` for the plan's binary target, selected by the package's manifest and
 * `--bin`, so a workspace member builds its own binary alone, with the facts in `LOOM_RELEASE`. It
 * copies the executable cargo's JSON messages name beside the output and writes its line into a
 * copy of `SHA256SUMS` there, then moves both into place, so a failed or cancelled build changes no
 * output. It answers whether the build finished, which a cancelled one did not.
 */
async function cargoBuild(plan: CargoPlan, run: RunHost): Promise<boolean> {
  const outDirectory = dirname(plan.output);
  const finished = await staged(outDirectory, run, async (staging) => {
    const args = [
      'build',
      '--release',
      '--manifest-path',
      join(plan.directory, cargoManifestFile),
      '--bin',
      plan.bin,
      '--message-format=json-render-diagnostics',
      ...(plan.triple === undefined ? [] : ['--target', plan.triple]),
    ];
    const env = { ...run.host.env, LOOM_RELEASE: JSON.stringify(plan.facts) };
    const call = { args, command: 'cargo', cwd: plan.directory, env, missing: missingCargo };
    const result = await supervise(run, call);
    if (result === undefined) {
      return undefined;
    }
    if (result.code !== 0) {
      throw new Error(cargoBuildFailed);
    }
    const executable = builtExecutable(result.stdout, plan.bin);
    if (executable === undefined) {
      throw new Error(noCargoExecutable(plan.bin));
    }
    const file = basename(plan.output);
    const sums = join(outDirectory, 'SHA256SUMS');
    copyFileSync(executable, join(staging, file));
    const earlier = existsSync(sums) ? readFileSync(sums, 'utf8') : '';
    const digest = digestOf(join(staging, file));
    writeFileSync(join(staging, 'SHA256SUMS'), withSumsLine(earlier, file, digest));
    renameSync(join(staging, file), plan.output);
    renameSync(join(staging, 'SHA256SUMS'), sums);
    return true;
  });
  return finished === true;
}

export { builtExecutable, cargoBuild, cargoFacts, hostTriple, releasePlatform, supervise };
export type { CargoPlan };
