import { provider } from '@loomcli/core';
import type { Provider } from '@loomcli/core';

import type { service } from './service.js';

/**
 * A Command that lists tickets reaches the service through this provider, so a run that stops
 * before its action, such as help or rejected input, never opens the service.
 */
export const desk: Provider<'desk', typeof service> = provider('desk', {
  load: () => import('./open-desk.js'),
});
