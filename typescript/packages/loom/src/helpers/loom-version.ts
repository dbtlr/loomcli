/*
 * The manifests of `@loomcli/loom` and `@loomcli/core`, imported so the bundle carries them: the
 * published bin reads no file to learn its own version or the libraries'.
 */
import coreManifest from '../../../core/package.json' with { type: 'json' };
import manifest from '../../package.json' with { type: 'json' };

/** The running toolchain's version, which `--version` prints and `loom init` pins. */
export const loomVersion = manifest.version;

/**
 * The version of the TypeScript libraries this `loom` was built with, which `loom init` pins them
 * to. They share one version, which core's manifest names, and release apart from the tool.
 */
export const libraryVersion = coreManifest.version;

/**
 * The TypeScript range `@loomcli/loom` declares as its optional peer, which `loom init` pins as a
 * new scaffold's compiler, which its `check` script runs as `tsc --noEmit`.
 */
export const typescriptRange = manifest.peerDependencies.typescript;
