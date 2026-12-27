import { Command } from '@loomcli/core';
import { createValidator } from '@loomcli/validators';

import { loomConfig } from '../../helpers/loom-config.js';
import { useHttpUrl, useUnit, useWholeNumber } from '../../helpers/messages.js';
import { unitNames } from '../../helpers/release-units.js';

/*
 * Each action imports its work when it runs, so a run of any other command, help included, loads
 * none of it.
 */

const defaultRegistry = 'https://registry.npmjs.org';
const defaultGitHubApi = 'https://api.github.com';

const wholeNumber = /^\d+$/u;

const count = createValidator({
  inputSchema: { type: 'string', pattern: wholeNumber.source },
  parse: (raw) =>
    wholeNumber.test(raw) ? { value: Number(raw) } : { issues: [{ message: useWholeNumber }] },
});

// Whether a value is an http or https URL, which a request can be sent to.
function isHttpUrl(raw: string) {
  if (!URL.canParse(raw)) {
    return false;
  }
  const { protocol } = new URL(raw);
  return protocol === 'http:' || protocol === 'https:';
}

/** An http or https URL, which `--registry` and `--github-api` name before any request is sent. */
const httpUrl = createValidator({
  // The scheme is case-free, as the URL parser reads it, and a JSON Schema pattern has no flags.
  inputSchema: { format: 'uri', pattern: '^[hH][tT][tT][pP][sS]?:', type: 'string' },
  parse: (raw) => (isHttpUrl(raw) ? { value: raw } : { issues: [{ message: useHttpUrl }] }),
});

/** One release unit, which `--unit` names. */
const unitOption = createValidator({
  inputSchema: { enum: [...unitNames], type: 'string' },
  parse: (raw) => {
    const match = unitNames.find((each) => each === raw);
    return match === undefined ? { issues: [{ message: useUnit }] } : { value: match };
  },
});

/** The synchronized cut of this repository's libraries. */
export const releaseCut = new Command('cut', {
  description:
    'Cut the next synchronized release of the libraries: update the changelog, versions, and lockfile, and consume the fragments.',
})
  .option('target', {
    description: 'Select a stable 0.x version at or above the fragment-derived minimum.',
    type: 'string',
  })
  .option('dry-run', {
    description: 'Print the next release section without writing any file.',
    type: 'boolean',
  })
  .option('date', {
    description: 'Date the release as YYYY-MM-DD instead of today.',
    type: 'string',
  })
  .option('initial', {
    description: 'Cut the first release from version 0.0.0.',
    type: 'boolean',
  })
  .option('since', {
    description: 'Name the revision whose changes the release covers.',
    type: 'string',
  })
  .option('narrative', {
    description: 'Read the release narrative from this Markdown file.',
    type: 'string',
  })
  .action(async (context) => {
    const { cutRelease } = await import('./cut.js');
    await cutRelease(context);
  });

export const releasePlan = new Command('plan', {
  description:
    'Reconcile one release unit at the head with the registry and write its release plan.',
})
  .option('unit', {
    description: 'Plan the libraries or the loom tool.',
    required: true,
    type: 'string',
    validate: unitOption,
  })
  .option('repository', {
    description: 'Name the GitHub repository as owner/name.',
    required: true,
    type: 'string',
  })
  .option('output', {
    description: 'Write the release plan JSON to this file.',
    required: true,
    type: 'string',
  })
  .option('registry', {
    default: defaultRegistry,
    description: 'Name the package registry URL.',
    type: 'string',
    validate: httpUrl,
  })
  .option('github-api', {
    default: defaultGitHubApi,
    description: 'Name the GitHub API URL.',
    type: 'string',
    validate: httpUrl,
  })
  .option('head', {
    default: 'HEAD',
    description: 'Name the revision to plan the release for.',
    type: 'string',
  })
  .option('request-timeout-ms', {
    default: '30000',
    description: 'Give the milliseconds each request may take.',
    type: 'string',
    validate: count,
  })
  .action(async (context) => {
    const { writeReleasePlan } = await import('./plan.js');
    await writeReleasePlan(context);
  });

export const releaseRecord = new Command('record', {
  description: 'Record a planned release as a tag and a GitHub release.',
})
  .option('repository', {
    description: 'Name the GitHub repository as owner/name.',
    required: true,
    type: 'string',
  })
  .option('plan', {
    description: 'Read the release plan JSON from this file.',
    required: true,
    type: 'string',
  })
  .option('registry', {
    default: defaultRegistry,
    description: 'Name the package registry URL.',
    type: 'string',
    validate: httpUrl,
  })
  .option('github-api', {
    default: defaultGitHubApi,
    description: 'Name the GitHub API URL.',
    type: 'string',
    validate: httpUrl,
  })
  .option('request-timeout-ms', {
    default: '30000',
    description: 'Give the milliseconds each request may take.',
    type: 'string',
    validate: count,
  })
  .option('retry-attempts', {
    default: '8',
    description: 'Give how many times to retry a pending read.',
    type: 'string',
    validate: count,
  })
  .option('retry-delay-ms', {
    default: '5000',
    description: 'Give the milliseconds to wait between retries.',
    type: 'string',
    validate: count,
  })
  .option('binaries', {
    description:
      "Upload the loom binaries and the SHA256SUMS in this folder to the tool's Release, which requires them.",
    type: 'string',
  })
  .action(async (context) => {
    const { recordPlannedRelease } = await import('./record.js');
    await recordPlannedRelease(context);
  });

export const releaseFormula = new Command('formula', {
  description: 'Write a Homebrew formula for a published release.',
  uses: [loomConfig],
})
  .option('checksums', {
    description: "Read the release's SHA256SUMS from this file.",
    required: true,
    type: 'string',
  })
  .option('output', {
    description: 'Write the formula to this .rb file.',
    required: true,
    type: 'string',
  })
  .option('name', {
    description:
      'Use this application name instead of loom.config.json name or package.json bin, as loom build does.',
    type: 'string',
  })
  .action(async (context) => {
    const { writeReleaseFormula } = await import('./formula.js');
    await writeReleaseFormula(context);
  });

export const release = new Command('release', {
  description: 'Cut, plan, and record a release or write its Homebrew formula.',
  hidden: true,
})
  .command(releaseCut)
  .command(releaseFormula)
  .command(releasePlan)
  .command(releaseRecord);
