import type { Opener } from '@loomcli/core';

import type { session } from './profiles.js';
import { service } from './service.js';

const open: Opener<typeof session> = ({ options }) =>
  options.profile === undefined ? undefined : service.open(options.profile);

export default open;
