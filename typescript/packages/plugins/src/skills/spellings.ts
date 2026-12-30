/*
 * The options of `skills install` as a command line types them, for the steps that run it.
 */
import type { OwnSpellings } from '../own-option.js';
import type { InstallOptions } from './wording.js';

const install = ['skills', 'install'] as const;

function installOptions({ typed }: OwnSpellings): InstallOptions {
  return {
    agent: typed(install, 'agent'),
    directory: typed(install, 'directory'),
    force: typed(install, 'force'),
    project: typed(install, 'project'),
  };
}

export { installOptions };
