import { FatalError } from '@loomcli/core';

/** A fake ticket service that lives in memory. It has no account, credential, network, or file. */

interface Ticket {
  id: string;
  subject: string;
}

interface Connection {
  read: () => Ticket[];
}

/** The service refuses a profile that may not read tickets. */
class AccessDeniedError extends FatalError {
  static override readonly code = 'access-denied';

  constructor() {
    super('The "archive" profile may not read tickets. Ask its owner for access.');
    this.name = 'AccessDeniedError';
  }
}

/** The service knows no profile of the name it was asked to open. */
class UnknownProfileError extends FatalError {
  static override readonly code = 'unknown-profile';

  constructor() {
    super('The desk service does not know that profile. Use "support" or "billing".');
    this.name = 'UnknownProfileError';
  }
}

// What each profile reads is the service's decision.
const profiles = new Map<string, readonly Ticket[] | 'refused'>([
  [
    'support',
    [
      { id: 'T-14', subject: 'Missing export' },
      { id: 'T-18', subject: 'Change of address' },
    ],
  ],
  [
    'billing',
    [
      { id: 'B-03', subject: 'Refund for March' },
      { id: 'B-07', subject: 'Two invoices' },
    ],
  ],
  ['archive', 'refused'],
]);

const calls = { opens: 0, reads: 0 };

const service = {
  /** With no profile named, the service applies its own default. */
  open(profile = 'support'): Connection {
    calls.opens += 1;
    const tickets = profiles.get(profile);
    if (tickets === undefined) {
      throw new UnknownProfileError();
    }
    return {
      read() {
        calls.reads += 1;
        if (tickets === 'refused') {
          throw new AccessDeniedError();
        }
        return tickets.map(({ id, subject }) => ({ id, subject }));
      },
    };
  },
};

/** A teaching aid: with `DESK_TRACE=1`, say how often this process called the service. */
function reportCalls(): void {
  if (process.env.DESK_TRACE === '1') {
    process.stderr.write(`service: opens ${calls.opens}, reads ${calls.reads}\n`);
  }
}

export { AccessDeniedError, reportCalls, service, UnknownProfileError };
export type { Connection, Ticket };
