import { Command } from '@loomcli/core';
import { createValidator } from '@loomcli/validators';

import { ownerName } from '../../helpers/build-facts.js';
import { targetOption } from '../../helpers/build-target.js';
import { loomConfig } from '../../helpers/loom-config.js';
import { useBuild, useOwnerName } from '../../helpers/messages.js';

/*
 * The action imports its work when it runs, so a run of any other command, help included, loads
 * none of it.
 */

const builds = ['development', 'distributed'] as const;

const buildOption = createValidator({
  inputSchema: { type: 'string', enum: [...builds] },
  parse: (raw) => {
    const match = builds.find((each) => each === raw);
    return match === undefined ? { issues: [{ message: useBuild }] } : { value: match };
  },
});

const repositoryOption = createValidator({
  inputSchema: { type: 'string', pattern: ownerName.source },
  parse: (raw) => (ownerName.test(raw) ? { value: raw } : { issues: [{ message: useOwnerName }] }),
});

export const buildCommand = new Command('build', {
  description: "Build the package's application for one target with its release facts baked in.",
  uses: [loomConfig],
})
  .option('target', {
    description:
      'Build for node, bun, a Bun compile target, or npm, the launcher and platform packages, by default the host compile target on Linux and macOS, or in a Rust package for a target triple cargo builds.',
    type: 'string',
    validate: targetOption,
  })
  .option('out', {
    description:
      "Write to this path: a bundle's directory, by default paths.out, dist/ by convention, a binary's file, by default <paths.out>/<name>, or <paths.out>/<name>-<platform> for a Rust release, or the npm packages' directory, by default <paths.out>/npm.",
    type: 'string',
  })
  .option('entry', {
    description:
      'Build from this module, which calls run(), instead of paths.entry, by default src/main.ts.',
    type: 'string',
  })
  .option('application', {
    description:
      'Bundle this module, which exports the Application, instead of paths.application, by default src/application.ts.',
    type: 'string',
  })
  .option('build', {
    description: 'Bake this build into the artifact instead of distributed.',
    type: 'string',
    validate: buildOption,
  })
  .option('watch', {
    description: 'Rebuild a development artifact on each change until stopped.',
    type: 'boolean',
  })
  .option('release', {
    description:
      'Bake the release group from the version and repository of package.json, or Cargo.toml in a Rust package.',
    type: 'boolean',
  })
  .option('repository', {
    description:
      "Name the release repository as owner/name instead of the manifest's repository field.",
    type: 'string',
    validate: repositoryOption,
  })
  .option('name', {
    description:
      "Name the application for a binary's path and asset instead of loom.config.json name, package.json bin, or a Rust package's binary target.",
    type: 'string',
  })
  .option('facts', {
    description: 'Print the release facts JSON and build nothing.',
    type: 'boolean',
  })
  .option('define', {
    description: 'Print the define pair __LOOM_RELEASE__=<json> and build nothing.',
    type: 'boolean',
  })
  .action(async (context) => {
    const { buildApplication } = await import('./build.js');
    await buildApplication(context);
  });
