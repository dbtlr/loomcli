import { appendFileSync } from 'node:fs';

import { recordBundleLoads } from '../../../../scripts/record-bundle-loads.mjs';

await recordBundleLoads();

// Node lists every built-in it has loaded, by a static import or by process.getBuiltinModule alike.
process.on('exit', () => {
  if (process.moduleLoadList.includes('NativeModule crypto')) {
    appendFileSync(process.env.LOOM_FIXTURE_MARKS, 'node:crypto\n');
  }
});
