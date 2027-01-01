import type { Opener } from '@loomcli/core';

import type { desk } from './desk.js';
import { service } from './service.js';

const open: Opener<typeof desk> = () => service;

export default open;
