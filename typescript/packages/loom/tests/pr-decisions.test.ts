// Acceptance plan: see packages/loom/tests/pr.test.ts.
import { afterEach, expect, test } from 'vite-plus/test';

import { commit, put, removeRoots } from './fixture.js';
import {
  acceptedFirst,
  acceptedFirstIndex,
  decisionCut,
  proposedRecord,
  proposedThird,
  releaseCheck,
} from './pr-helpers.js';

afterEach(() => {
  removeRoots();
});

test('a release cut may mark shipped decisions accepted and leave another proposed', async () => {
  const { base, root } = await decisionCut();
  put(root, 'docs/decisions/0001-first.md', acceptedFirst);
  put(
    root,
    'docs/decisions/0003-third.md',
    proposedThird
      .replace('status: proposed', 'status: accepted')
      .replace('modified: 2026-09-02', 'modified: 2026-09-07')
      .replace(
        'Proposed with the contract. It moves to accepted in the release PR that ships it.',
        'Accepted in 0.4.8.',
      ),
  );
  put(
    root,
    'docs/decisions/README.md',
    acceptedFirstIndex.replace('| The third.     | proposed |', '| The third.     | accepted |'),
  );
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toEqual({
    status: 0,
    stderr: '',
    stdout: 'PR checks passed.\n',
  });
});

test.each([
  {
    edit: 'its context',
    files: {
      'docs/decisions/0001-first.md': acceptedFirst.replace('The context.', 'New context.'),
    },
  },
  {
    edit: 'a changelog entry',
    files: { 'docs/decisions/0001-first.md': `${acceptedFirst}- 2026-09-07: Accepted.\n` },
  },
  {
    edit: 'a Status section without the release',
    files: {
      'docs/decisions/0001-first.md': acceptedFirst.replace('Accepted in 0.4.8.', 'Accepted.'),
    },
  },
  {
    edit: 'a modified date other than the release date',
    files: {
      'docs/decisions/0001-first.md': acceptedFirst.replace(
        'modified: 2026-09-07',
        'modified: 2026-09-08',
      ),
    },
  },
  {
    edit: 'another proposed record',
    files: {
      'docs/decisions/0002-second.md': proposedRecord('0002').replace('The context.', 'New.'),
    },
  },
  { edit: 'a new record', files: { 'docs/decisions/0004-fourth.md': proposedRecord('0004') } },
])('a release cut that changes $edit fails naming the record', async ({ files }) => {
  const { base, root } = await decisionCut();
  put(root, 'docs/decisions/0001-first.md', acceptedFirst);
  put(root, 'docs/decisions/README.md', acceptedFirstIndex);
  for (const [path, body] of Object.entries(files)) {
    put(root, path, body);
  }
  commit(root);
  await expect(releaseCheck(root, base, '0.4.8')).resolves.toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      `${Object.keys(files)[0]}: a release cut changes a decision record only to mark a proposed decision accepted`,
    ),
  });
});
