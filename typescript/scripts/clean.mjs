import { rm } from 'node:fs/promises';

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
    'conformance/apps/doctor/dist',
    'conformance/apps/explain/dist',
    'conformance/apps/textstat/dist',
    'conformance/apps/agents/dist',
    'conformance/apps/interrupted/dist',
    'conformance/apps/outcomes/dist',
    'conformance/apps/projections/dist',
    'conformance/apps/projections-flat/dist',
    'conformance/apps/sources/dist',
    'conformance/apps/jsonkit/dist',
  ].map((path) => rm(new URL(`../${path}`, import.meta.url), { force: true, recursive: true })),
);
