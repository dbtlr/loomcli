/*
 * Creating the folder of the service's output, whose failures name the folder and a step.
 */
import { FatalError } from '@loomcli/core';

import { errorCode } from '../installation/disk.js';
import { outputFolderBlocked, outputFolderUnwritable } from './command-phrases.js';
import type { Subject } from './command-phrases.js';

/** Runs what creates the output folder, or tells the operator how to make it available. */
function creatingOutputFolder(subject: Subject, folder: string, create: () => void): void {
  try {
    create();
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOTDIR' || code === 'EEXIST') {
      throw new FatalError(outputFolderBlocked(subject, folder));
    }
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
      throw new FatalError(outputFolderUnwritable(subject, folder, code === 'EROFS'));
    }
    throw error;
  }
}

export { creatingOutputFolder };
