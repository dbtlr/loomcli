import { loomVersion } from './loom-release.ts';

/**
 * The request a visitor gives their coding agent, for each language. Backticks mark code. The
 * pages show it as code, and the copied text leaves the backticks out.
 */
export const setupRequests = {
  rust: `Set up Loom in this project. Create \`Cargo.toml\` if needed. If another program uses the name \`loom\`, run \`cargo install loomcli --bin cargo-loom\`. Otherwise run \`cargo install loomcli\`. Pin \`cli-version = "${loomVersion}"\` under \`[package.metadata.loom]\`, or in a workspace under \`[workspace.metadata.loom]\` in the root \`Cargo.toml\`. Run \`cargo loom init --only skill --language rust --no-input\`. Document \`loom-rust\` and \`cargo loom\` in \`AGENTS.md\`. Keep the manifest, skills and \`AGENTS.md\` in Git. Preserve app code.`,
  typescript: `Set up Loom in this project. Create a named \`package.json\` if needed. Install and pin \`@loomcli/loom\` \`${loomVersion}\` as an exact dev dependency. Run the local \`loom init --only skill --language typescript --no-input\`. Document \`loom-typescript\` and the local CLI in \`AGENTS.md\`. Keep the manifest, lockfile, skills and \`AGENTS.md\` in Git. Preserve app code.`,
};
