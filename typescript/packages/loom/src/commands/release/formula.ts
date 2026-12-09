import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import type { ActionHandler } from '@loomcli/core';

import { loomPackage } from '../../helpers/package-directory.js';
import {
  cargoFormulaPackage,
  npmFormulaPackage,
  renderReleaseFormula,
} from '../../helpers/release-formula.js';
import { report } from '../../helpers/report.js';
import type { releaseFormula } from './command.js';
import { wroteFormula } from './messages.js';

export const writeReleaseFormula: ActionHandler<typeof releaseFormula> = async ({
  host,
  options,
  out,
  provided,
  signal,
}) => {
  await report({ out, signal }, () => {
    const { checksums, name, output } = options;
    const { directory, language } = loomPackage(host.cwd, provided.config);
    const sums = { path: checksums, text: readFileSync(resolve(host.cwd, checksums), 'utf8') };
    // The release name: `--name`, else the configuration's `name`, else the manifest's, under ADR-0214.
    const releaseName = name ?? provided.config.name;
    const manifest = join(directory, 'package.json');
    const formulaPackage =
      language === 'rust'
        ? cargoFormulaPackage(directory, releaseName)
        : npmFormulaPackage({ path: manifest, text: readFileSync(manifest, 'utf8') }, releaseName);
    const formula = renderReleaseFormula({
      checksums: sums,
      output,
      package: formulaPackage,
      tagPrefix: provided.config.tagPrefix,
    });
    const target = resolve(host.cwd, output);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, formula);
    return wroteFormula(output);
  });
};
