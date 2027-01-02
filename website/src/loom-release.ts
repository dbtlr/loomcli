import manifest from '../package.json' with { type: 'json' };

/** The released CLI pinned by the TypeScript and Rust setup requests. */
export const loomVersion = '0.23.0';

/** The TypeScript libraries release separately. The examples use this workspace's exact pin. */
export const libraryVersion = manifest.devDependencies['@loomcli/core'];

/** Checked against the published crate pins when the website tests the Rust examples. */
export const rustVersion = '0.23.0';
export const recipeVersions = { typescript: libraryVersion, rust: rustVersion };
