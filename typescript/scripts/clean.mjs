import { rm } from 'node:fs/promises';

import { conformanceApps } from './conformance-apps.mjs';

await Promise.all(
  [
    'packages/core/dist',
    'packages/eslint-plugin/dist',
    'packages/json/dist',
    'packages/loom/dist',
    'packages/loom/skills/loom-rust',
    'packages/mcp/dist',
    'packages/plugins/dist',
    'packages/prompts/dist',
    'packages/testing/dist',
    'packages/validators/dist',
    ...conformanceApps().map((name) => `conformance/apps/${name}/dist`),
  ].map((path) => rm(new URL(`../${path}`, import.meta.url), { force: true, recursive: true })),
);
