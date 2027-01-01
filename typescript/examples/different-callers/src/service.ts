import { FatalError } from '@loomcli/core';

/** A fake ticket service that lives in memory. It has no account, credential, network, or file. */

interface Ticket {
  id: string;
  subject: string;
  workspace: string;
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

/** The service knows no workspace of the name it was asked to read. */
class UnknownWorkspaceError extends FatalError {
  static override readonly code = 'unknown-workspace';

  constructor() {
    super('The desk service does not know that workspace. Use "inbox" or "archive-2026".');
    this.name = 'UnknownWorkspaceError';
  }
}

const workspaces = new Set(['inbox', 'archive-2026']);

// What each profile reads is the service's decision.
const profiles = new Map<string, readonly Ticket[] | 'refused'>([
  [
    'support',
    [
      { id: 'T-14', subject: 'Missing export', workspace: 'inbox' },
      { id: 'T-18', subject: 'Change of address', workspace: 'archive-2026' },
    ],
  ],
  [
    'billing',
    [
      { id: 'B-03', subject: 'Refund for March', workspace: 'inbox' },
      { id: 'B-07', subject: 'Two invoices', workspace: 'archive-2026' },
    ],
  ],
  ['archive', 'refused'],
]);

const calls = { opens: 0, reads: 0 };

const service = {
  /** With no profile named, the service applies its own default. */
  open(profile = 'support') {
    calls.opens += 1;
    const tickets = profiles.get(profile);
    if (tickets === undefined) {
      throw new UnknownProfileError();
    }
    return {
      /** With no workspace named, the service reads them all. */
      read(workspace?: string): Ticket[] {
        calls.reads += 1;
        if (tickets === 'refused') {
          throw new AccessDeniedError();
        }
        if (workspace !== undefined && !workspaces.has(workspace)) {
          throw new UnknownWorkspaceError();
        }
        return tickets.filter(
          (ticket) => workspace === undefined || ticket.workspace === workspace,
        );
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

export { reportCalls, service };
export type { Ticket };
