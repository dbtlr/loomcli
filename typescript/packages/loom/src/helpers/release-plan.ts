import { posix } from 'node:path';

import {
  boolean,
  check,
  forward,
  minLength,
  nullable,
  object,
  picklist,
  pipe,
  string,
  tupleWithRest,
} from 'valibot';
import type { InferOutput } from 'valibot';

import {
  abandonedVersion,
  carriedPlan,
  changedSinceCut,
  librariesUnpublished,
  libraryState,
  noChangelogSection,
  partlyPublishedElsewhere,
  partlyPublishedUnattested,
  planDecision,
  planHeading,
  planWithoutNotes,
  provenanceConflict,
  releaseState,
  sectionWithoutNotes,
  tagAwayFromPublication,
  tagNamesOther,
  tagState,
  tagWithoutProvenance,
  unreleasedPlan,
} from '../commands/release/messages.js';
import { isUploadedAsset, readRelease, readTagCommit } from './github.js';
import type { HttpPolicy } from './http.js';
import { locateRelease } from './markdown.js';
import { findCutCommit } from './material.js';
import { rootRelativeNotes } from './notes-links.js';
import { readProvenance, readPublished, tarballName } from './registry.js';
import type { RegistryTarget } from './registry.js';
import { binaryAssets } from './release-binaries.js';
import { hasOwnRelease, releaseTag, releaseUnits, unitNames } from './release-units.js';
import type { ReleaseUnit, UnitName } from './release-units.js';
import {
  currentVersion,
  gitLine,
  gitPaths,
  readParticipants,
  readPlacement,
  readRegularFile,
  readUnit,
  requireFullHistory,
  workspaceAt,
} from './repository.js';
import type { Checkout, Participant, UnitPackages } from './repository.js';

type ReleaseAssets = NonNullable<Awaited<ReturnType<typeof readRelease>>>['assets'];

const nonEmpty = pipe(string(), minLength(1));

const librarySchema = object({
  // Relative to the workspace directory the plan ran in, where the workflow passes it to `pnpm --dir`.
  directory: nonEmpty,
  name: nonEmpty,
  published: boolean(),
});

const releaseFactsSchema = object({ present: boolean() });

const tagFactsSchema = object({ commit: nullable(string()), present: boolean() });

// The manifests carry this version until the initial cut.
const unreleasedVersion = '0.0.0';

// A heading, a rule, and raw HTML carry no notes, so a section built only from them says nothing.
const decorations = new Set(['heading', 'html', 'thematicBreak']);

// The notes are the body under the version's heading, up to the next release heading.
function changelogSection(file: string, changelog: string, version: string) {
  const { body, index, nodes, releases } = locateRelease(changelog, version);
  const start = releases[index]?.position?.end.offset;
  if (start === undefined) {
    throw new Error(noChangelogSection(file, version));
  }
  const end = releases[index + 1]?.position?.start.offset ?? body.length;
  const carries = nodes.some((node) => {
    const offset = node.position?.start.offset;
    return offset !== undefined && offset >= start && offset < end && !decorations.has(node.type);
  });
  if (!carries) {
    throw new Error(sectionWithoutNotes(file, version));
  }
  return body.slice(start, end).trim();
}

// A Release is complete once it carries every expected asset as a finished upload.
// The exception: a Release that carries none of the expected assets but carries others was recorded by another process, and it is left alone.
function releaseComplete(assets: ReleaseAssets, expected: string[]) {
  const carriesExpected = expected.some((name) => assets.some((asset) => asset.name === name));
  if (!carriesExpected && assets.length > 0) {
    return true;
  }
  return expected.every((name) =>
    assets.some((asset) => asset.name === name && isUploadedAsset(asset)),
  );
}

function abandon(version: string, reason: string) {
  return new Error(abandonedVersion(version, reason));
}

// Every package of the unit, named without a registry read, because the version has no release of its own.
function unreadLibraries(participants: UnitPackages): ReleasePlan['libraries'] {
  const [first, ...others] = participants;
  const libraries: ReleasePlan['libraries'] = [
    { directory: first.directory, name: first.manifest.name, published: false },
  ];
  for (const other of others) {
    libraries.push({ directory: other.directory, name: other.manifest.name, published: false });
  }
  return libraries;
}

// The registry facts of one participating library at the released version.
async function describeLibrary(
  registry: RegistryTarget,
  participant: Participant,
  version: string,
) {
  const name = participant.manifest.name;
  const published = await readPublished(registry, name, version);
  return { directory: participant.directory, name, published: published !== undefined };
}

// The version the unit carries of the libraries is on the registry before the unit that pins it.
async function requireCarriedPublished(
  checkout: Checkout,
  registry: RegistryTarget,
  carried: ReleaseUnit,
  head: string,
) {
  const packages = await readUnit(checkout, carried, head);
  const version = currentVersion(packages).text;
  const absent: string[] = [];
  for (const { manifest } of packages) {
    if ((await readPublished(registry, manifest.name, version)) === undefined) {
      absent.push(manifest.name);
    }
  }
  if (absent.length > 0) {
    throw new Error(librariesUnpublished(absent, version));
  }
}

// Every published library attests the same build commit, and that commit is where the tag belongs.
async function publishedCommit(
  registry: RegistryTarget,
  libraries: readonly ReleasePlan['libraries'][number][],
  version: string,
) {
  let commit: string | undefined = undefined;
  for (const library of libraries) {
    const provenance = await readProvenance(registry, library.name, version);
    if (provenance === undefined) {
      return undefined;
    }
    if (commit !== undefined && provenance.commit !== commit) {
      throw new Error(provenanceConflict(library.name, version, provenance.commit, commit));
    }
    commit = provenance.commit;
  }
  return commit;
}

/**
 * Refuses to finish a partly published version from another commit. Every package must attest one
 * commit, and npm never takes a version back, so the rest comes from the commit the published
 * packages attest. A package the unit did not hold there joined later, and the version is not
 * partly published for want of it.
 */
async function requireOnePublication(
  checkout: Checkout,
  registry: RegistryTarget,
  unit: ReleaseUnit,
  libraries: ReleasePlan['libraries'],
  version: string,
  head: string,
) {
  const published = libraries.filter((library) => library.published);
  if (published.length === 0) {
    return;
  }
  const commit = await publishedCommit(registry, published, version);
  if (commit === undefined) {
    throw new Error(partlyPublishedUnattested(version));
  }
  if (commit === head) {
    return;
  }
  const started = await readParticipants(checkout, unit, commit);
  const absent = libraries.filter((library) => !library.published);
  if (absent.some(({ name }) => started.some(({ manifest }) => manifest.name === name))) {
    throw new Error(partlyPublishedElsewhere(version, commit, head));
  }
}

// A tag anywhere other than the commit the version was published from fails the run, and recording never moves one.
function requireTagAtPublication(
  tag: string,
  tagCommit: string | undefined,
  provenanceCommit: string | null,
  version: string,
) {
  if (tagCommit === undefined) {
    return;
  }
  if (provenanceCommit === null) {
    throw new Error(tagWithoutProvenance(tag, tagCommit, version));
  }
  if (tagCommit !== provenanceCommit) {
    throw new Error(tagAwayFromPublication(tag, tagCommit, version, provenanceCommit));
  }
}

// The paths whose bytes can reach a published library build, relative to the workspace directory.
// Publication attests the head commit, so a change to any of them after the cut commit would attest bytes the cut did not produce.
// Documentation and root Markdown are absent from this set, so a change to them alone does not refuse a publication that has not started.
// The build also imports `scripts/conformance-apps.mjs`, which only selects private conformance targets, so it is absent too.
// All of `packages` is here, because the libraries bundle code from the private packages beside them.
const sharedBuildInputs = [
  'package.json',
  'packages',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'scripts/build-loom.mjs',
  'scripts/build.mjs',
  'scripts/bundle-libraries.mjs',
  'scripts/bundle-notices.mjs',
  'scripts/clean.mjs',
  'scripts/readme-links.mjs',
  'tsconfig.json',
];

// The Rust authoring skill, relative to the git root, which the build copies into the loom package.
const rustSkillInput = 'rust/skills/loom-rust';

export const planSchema = pipe(
  object({
    cutCommit: nonEmpty,
    head: nonEmpty,
    // A release participates with at least one library, and the record command reads the first one.
    libraries: tupleWithRest([librarySchema], librarySchema),
    notes: string(),
    provenanceCommit: nullable(nonEmpty),
    publish: boolean(),
    record: boolean(),
    release: releaseFactsSchema,
    tag: tagFactsSchema,
    unit: picklist(unitNames),
    version: nonEmpty,
  }),
  // The notes are the body of the Release, so only a version with no release of its own plans without them.
  forward(
    check(
      (plan) => plan.notes !== '' || !hasOwnRelease(releaseUnits[plan.unit], plan.version),
      planWithoutNotes,
    ),
    ['notes'],
  ),
);

export type ReleasePlan = InferOutput<typeof planSchema>;

export interface PlanRequest {
  checkout: Checkout;
  githubApi: string;
  head: string;
  policy: HttpPolicy;
  registry: string;
  repository: string;
  token: string | undefined;
  unit: UnitName;
}

export async function planRelease(request: PlanRequest): Promise<ReleasePlan> {
  const { checkout } = request;
  const unit = releaseUnits[request.unit];
  await requireFullHistory(checkout);
  const head = await gitLine(checkout, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${request.head}^{commit}`,
  ]);
  const participants = await readUnit(checkout, unit, head);
  const version = currentVersion(participants).text;
  const cutCommit = await findCutCommit(checkout, unit, participants, version, head);
  // Such a version has no registry record, no changelog section, and nothing to reconcile.
  if (!hasOwnRelease(unit, version)) {
    return {
      cutCommit,
      head,
      libraries: unreadLibraries(participants),
      notes: '',
      provenanceCommit: null,
      publish: false,
      record: false,
      release: { present: false },
      tag: { commit: null, present: false },
      unit: unit.name,
      version,
    };
  }
  const workspace = await workspaceAt(checkout, head);
  const changelog = await readRegularFile(checkout, `${workspace}${unit.changelog}`, head);
  const { prefix } = await readPlacement(checkout);
  const notes = rootRelativeNotes(
    changelogSection(unit.changelog, changelog, version),
    posix.join(prefix, workspace, posix.dirname(unit.changelog)),
  );
  const [participant, ...others] = participants;
  const registry = { policy: request.policy, registry: request.registry };
  const libraries: ReleasePlan['libraries'] = [
    await describeLibrary(registry, participant, version),
  ];
  for (const other of others) {
    libraries.push(await describeLibrary(registry, other, version));
  }
  const tag = releaseTag(unit, version);
  const target = {
    api: request.githubApi,
    policy: request.policy,
    repository: request.repository,
    token: request.token,
  };
  const tagCommit = await readTagCommit(target, tag);
  const release = await readRelease(target, tag);
  const publish = libraries.some((library) => !library.published);
  let provenanceCommit: string | null = null;
  if (publish) {
    if (unit.carries !== undefined) {
      await requireCarriedPublished(checkout, registry, unit.carries, head);
    }
    await requireOnePublication(checkout, registry, unit, libraries, version, head);
    const placement = await readPlacement(checkout);
    const changed = await gitPaths(checkout, placement, [
      'diff',
      '--name-only',
      '-z',
      cutCommit,
      head,
      '--',
      ...sharedBuildInputs,
      `${placement.up}${rustSkillInput}`,
    ]);
    if (changed.length > 0) {
      throw abandon(version, changedSinceCut(changed, cutCommit, head));
    }
    if (tagCommit !== undefined && tagCommit !== head) {
      throw abandon(version, tagNamesOther(tag, tagCommit, head));
    }
  } else {
    provenanceCommit = (await publishedCommit(registry, libraries, version)) ?? null;
    requireTagAtPublication(tag, tagCommit, provenanceCommit, version);
  }
  const expected = [
    ...libraries.map((library) => tarballName(library.name, version)),
    ...(unit.binaries ? binaryAssets : []),
  ];
  return {
    cutCommit,
    head,
    libraries,
    notes,
    provenanceCommit,
    publish,
    record:
      tagCommit === undefined ||
      release === undefined ||
      !releaseComplete(release.assets, expected),
    release: { present: release !== undefined },
    tag: { commit: tagCommit ?? null, present: tagCommit !== undefined },
    unit: unit.name,
    version,
  };
}

export function renderPlan(plan: ReleasePlan) {
  const unit = releaseUnits[plan.unit];
  if (plan.version === unreleasedVersion) {
    return `${unreleasedPlan(plan.version, plan.head)}\n`;
  }
  if (!hasOwnRelease(unit, plan.version)) {
    return `${carriedPlan(unit.unreleasedThrough, plan.version, plan.head)}\n`;
  }
  const tag = releaseTag(unit, plan.version);
  const lines = [
    planHeading(tag, plan.head, plan.cutCommit),
    ...plan.libraries.map((library) => libraryState(library.name, library.published)),
    tagState(tag, plan.tag.commit),
    releaseState(tag, plan.release.present),
    planDecision(plan.publish, plan.record),
  ];
  return `${lines.join('\n')}\n`;
}
