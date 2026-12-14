import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { ActionHandler } from '@loomcli/core';

import { releaseAssetName } from '../../helpers/build-facts.js';
import { cargoReleaseName, readCargoManifest } from '../../helpers/cargo-manifest.js';
import { packagePaths } from '../../helpers/loom-config.js';
import { shown } from '../../helpers/modules.js';
import { report } from '../../helpers/report.js';
import { cargoBuild, cargoFacts, hostTriple, releasePlatform } from '../../helpers/rust-build.js';
import type { buildCommand } from './command.js';
import {
  built,
  builtBinary,
  outputIsDirectory,
  repositoryNeedsRelease,
  typeScriptOption,
  typeScriptTarget,
} from './messages.js';
import { optionError } from './option-error.js';

/** What the build's action receives. */
type BuildContext = Parameters<ActionHandler<typeof buildCommand>>[0];

/**
 * Fails each option that names a TypeScript module or Bun's work with exit code 2, under ADR-0223:
 * `--entry`, `--application`, `--watch`, `--define`, and the `node`, `bun`, `bun-<platform>`, and
 * `npm` targets. Any other `--target` is a triple cargo reads.
 */
function refuseTypeScriptOptions(options: BuildContext['options']): void {
  for (const name of ['entry', 'application'] as const) {
    if (options[name] !== undefined) {
      throw optionError(name, typeScriptOption(`--${name}`));
    }
  }
  for (const name of ['watch', 'define'] as const) {
    if (options[name]) {
      throw optionError(name, typeScriptOption(`--${name}`));
    }
  }
  const { target } = options;
  if (target !== undefined && (target.kind !== 'other' || target.name.startsWith('bun-'))) {
    throw optionError('target', typeScriptTarget(target.name));
  }
}

/**
 * Builds a Rust package's binary with cargo, or prints its facts, under ADR-0223. A release with no
 * `--target` builds for the host triple `rustc -vV` reports, passed to cargo, so a default target in
 * cargo's configuration cannot build a binary its asset name does not match.
 */
export async function buildRustPackage(context: BuildContext, directory: string): Promise<void> {
  const { host, onShutdown, options, out, provided, signal } = context;
  refuseTypeScriptOptions(options);
  if (options.repository !== undefined && !options.release) {
    throw optionError('repository', repositoryNeedsRelease);
  }
  await report({ out, signal }, async () => {
    const { cwd } = host;
    const run = { host, onShutdown, signal };
    const manifest = readCargoManifest(directory);
    const requested = options.target?.name;
    const triple = requested ?? (options.release ? await hostTriple(run, directory) : undefined);
    const platform = options.release && triple !== undefined ? releasePlatform(triple) : undefined;
    const name = () => cargoReleaseName(manifest, options.name ?? provided.config.name);
    const facts = cargoFacts({
      build: options.build ?? 'distributed',
      manifest,
      name,
      release:
        platform === undefined
          ? undefined
          : { platform, repository: options.repository, tagPrefix: provided.config.tagPrefix },
    });
    if (options.facts) {
      return `${JSON.stringify(facts)}\n`;
    }
    const bin = cargoReleaseName(manifest, undefined);
    const file = platform === undefined ? name() : releaseAssetName(name(), platform);
    const output =
      options.out === undefined
        ? join(packagePaths(directory, provided.config).out, file)
        : resolve(cwd, options.out);
    if (statSync(output, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(outputIsDirectory(shown(cwd, output)));
    }
    const finished = await cargoBuild({ bin, directory, facts, output, triple }, run);
    // A cancelled build undid what it wrote, so it reports nothing built.
    if (!finished) {
      return '';
    }
    const path = shown(cwd, output);
    return `${triple === undefined ? builtBinary(path) : built(path, triple)}\n`;
  });
}
