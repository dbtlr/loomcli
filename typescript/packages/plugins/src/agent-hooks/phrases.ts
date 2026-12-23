/*
 * The phrases of the agent hooks plugin's sentences: each names its export in `messages.ts` and
 * carries its values, so core renders it in the run's language.
 */
import { phrases } from '@loomcli/core';

import * as sentences from './messages.js';

/** Says one sentence of `agent-hooks/messages.ts` with its values. */
export const hooksPhrase = phrases('@loomcli/plugins').module('agent-hooks', sentences);
