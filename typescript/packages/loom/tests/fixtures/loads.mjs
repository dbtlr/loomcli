import { recordBundleLoads } from '../../../../scripts/record-bundle-loads.mjs';

await recordBundleLoads();

await import('../../dist/main.js');
