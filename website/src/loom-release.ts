import manifest from '../package.json' with { type: 'json' };

/** The released CLI pinned by the TypeScript and Rust setup requests. */
export const loomVersion = '0.23.0';

/** The TypeScript libraries release separately. The examples use this workspace's exact pin. */
export const libraryVersion = manifest.devDependencies['@loomcli/core'];
