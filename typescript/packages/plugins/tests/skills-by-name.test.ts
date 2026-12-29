/*
 * Acceptance plan for choosing skills (docs/plugins/skills.md#choosing-skills).
 *
 * The fixture application ships the default skills `notes` and `review` and the optional skill
 * `digest`. Choosing is proven when isolated runs produce these results:
 *
 * - Installing. A plain install writes the default skills and leaves an installed optional one as it
 *   is, on disk and in the record. A named install writes those skills alone, in install order and
 *   each once, and calls no other skill's loader. With every skill optional, a plain install writes
 *   none and says so.
 * - Updating. A plain update brings every recorded skill up to date, an optional one included, adds
 *   none, and prints one line for each default skill that is not installed. An operator who had every
 *   skill keeps them all when a version makes one optional. A renamed skill's old folder goes and its
 *   new name is mentioned. A named update acts on that skill alone, where it is recorded.
 * - Uninstalling. A named uninstall removes that skill alone, a skill the application no longer
 *   declares included, and the last one takes the record and the created directories with it. With
 *   none to remove, the line speaks for the home folder, or for the one target `--agent` gave.
 * - Overlapping. A run that plans before another commits removes only the folders its own plan named:
 *   an install, an update, and an uninstall of the only skill it read each leave the skill another
 *   run installed since, on disk and in the record.
 * - One folder by two paths. A skill recorded through a link to the folder `CLAUDE_CONFIG_DIR` names is
 *   the skill there: `status`, `update`, and a forced install act on it at its recorded path, and it
 *   stays on disk and recorded once. A record a stopped run left with both paths loses neither the
 *   skill nor an entry. A folder recorded elsewhere is still removed.
 * - Names. An unknown name fails `install`, `update`, and `status` with exit 2 before a loader runs,
 *   listing every skill. A skill that is not installed gets a line from `update` and `uninstall`.
 * - Refusing. A skill in the way stops only a child that acts on it, and the step that forces past it
 *   names the skill and reaches no folder that did not refuse.
 * - Status. An optional skill nobody installed is `available`, and each note's step names its skill.
 * - Projects. `--project` installs and reports the same skills.
 * - A folder's skills. Entries without files make a folder's skill optional.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { Application, Command } from '@loomcli/core';
import { skills } from '@loomcli/plugins/skills';
import { describe, expect, it } from 'vite-plus/test';

import { runOnMock } from './fixtures/in-process.js';
import {
  folderOf,
  loaded,
  pinned,
  projectFolder,
  recordPath,
  recorded,
  run,
  sandbox,
  tree,
} from './fixtures/skills-sandbox.js';
import type { Box, SkillEntry } from './fixtures/skills-sandbox.js';

/** A skill whose one file says its name and version. */
function skill(name: string, extra: Partial<SkillEntry> = {}, version = 1): SkillEntry {
  return { files: [{ content: `# ${name} v${version}\n`, path: 'SKILL.md' }], name, ...extra };
}

const shipped = [skill('notes'), skill('review'), skill('digest', { optional: true })];

/** The same skills in the application's next version, each with new content. */
const revised = [
  skill('notes', {}, 2),
  skill('review', {}, 2),
  skill('digest', { optional: true }, 2),
];

/** Runs a `skills` child with the shipped skills, or the ones given, and pins the home folder. */
async function child(
  box: Box,
  words: string,
  entries: readonly SkillEntry[] = shipped,
  env: Record<string, string> = {},
) {
  const result = await run(box, ['skills', ...words.split(' ')], { env, skills: entries });
  return { lines: result.stderr === '' ? [] : pinned(box, result.stderr), ...result };
}

/** The skill folders a target holds, each with the first line of its `SKILL.md`. */
function held(box: Box, target: 'claude' | 'agents' = 'claude') {
  return Object.fromEntries(
    ['notes', 'review', 'digest', 'old'].flatMap((name) => {
      const file = join(folderOf(box, target, name), 'SKILL.md');
      return existsSync(file) ? [[name, readFileSync(file, 'utf8').trim()]] : [];
    }),
  );
}

/** The names of the skills a target's record lists, in the record's order. */
function listed(box: Box, target: 'claude' | 'agents' = 'claude'): string[] {
  return recorded(box, target).folders.map((path) => path.slice(path.lastIndexOf('/') + 1));
}

describe('installing', () => {
  it('writes the default skills when no name is given', async () => {
    const box = sandbox();
    const result = await child(box, 'install');
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Installed notes for claude in HOME/.claude/skills/notes.',
      'Installed review for claude in HOME/.claude/skills/review.',
      'Installed notes for agents in HOME/.agents/skills/notes.',
      'Installed review for agents in HOME/.agents/skills/review.',
    ]);
    expect(loaded(box)).toEqual(['notes', 'review']);
  });

  it('writes the named skills alone, in install order and each once', async () => {
    const box = sandbox();
    const result = await child(box, 'install digest notes digest --agent claude');
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Installed notes for claude in HOME/.claude/skills/notes.',
      'Installed digest for claude in HOME/.claude/skills/digest.',
    ]);
    expect(loaded(box)).toEqual(['notes', 'digest']);
    expect(listed(box)).toEqual(['notes', 'digest']);
  });

  it('leaves every skill it does not act on as it is', async () => {
    const box = sandbox();
    await child(box, 'install notes digest --agent claude');
    await child(box, 'install review --agent claude', revised);
    expect(held(box)).toEqual({
      digest: '# digest v1',
      notes: '# notes v1',
      review: '# review v2',
    });
    await child(box, 'install --agent claude', revised);
    expect(held(box)).toEqual({
      digest: '# digest v1',
      notes: '# notes v2',
      review: '# review v2',
    });
    expect(listed(box)).toEqual(['notes', 'digest', 'review']);
  });

  it('removes a skill no longer declared when no name is given, and keeps it when one is', async () => {
    const box = sandbox();
    await child(box, 'install --agent claude', [skill('notes'), skill('old')]);
    await child(box, 'install digest --agent claude');
    expect(listed(box)).toEqual(['notes', 'old', 'digest']);
    const result = await child(box, 'install --agent claude');
    expect(result.lines).toContain('Removed HOME/.claude/skills/old.');
    expect(listed(box)).toEqual(['notes', 'digest', 'review']);
  });

  it('writes nothing and names the skills when every one is optional', async () => {
    const box = sandbox();
    const entries = [skill('review', { optional: true }), skill('digest', { optional: true })];
    const result = await child(box, 'install', entries);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Every skill of notes is optional, so none was installed. Name one to install it: review, digest.',
    ]);
    expect(existsSync(recordPath(box, 'claude'))).toBe(false);
  });
});

describe('updating', () => {
  it('updates what is installed, adds nothing, and names each default skill that is not', async () => {
    const box = sandbox();
    await child(box, 'install notes digest');
    const result = await child(box, 'update', revised);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Updated notes for claude in HOME/.claude/skills/notes.',
      'Updated digest for claude in HOME/.claude/skills/digest.',
      'Updated notes for agents in HOME/.agents/skills/notes.',
      'Updated digest for agents in HOME/.agents/skills/digest.',
      'notes also has the skill review, which is not installed. Run notes skills install review to install it.',
    ]);
    expect(held(box)).toEqual({ digest: '# digest v2', notes: '# notes v2' });
  });

  it('names the one target it acts on in the step', async () => {
    const box = sandbox();
    await child(box, 'install notes --agent agents');
    const result = await child(box, 'update');
    expect(result.lines).toEqual([
      'HOME/.agents/skills/notes is unchanged.',
      'notes also has the skill review, which is not installed. Run notes skills install review --agent agents to install it.',
    ]);
  });

  it('keeps every skill of an operator who had them all when a version makes one optional', async () => {
    const box = sandbox();
    await child(box, 'install --agent claude', [skill('notes'), skill('review'), skill('digest')]);
    const result = await child(box, 'update', revised);
    expect(result.lines).toEqual([
      'Updated notes for claude in HOME/.claude/skills/notes.',
      'Updated review for claude in HOME/.claude/skills/review.',
      'Updated digest for claude in HOME/.claude/skills/digest.',
    ]);
  });

  it('removes a renamed skill, mentions its new name, and drops the empty record', async () => {
    const box = sandbox();
    await child(box, 'install --agent claude', [skill('old')]);
    const result = await child(box, 'update', [skill('notes')]);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Removed HOME/.claude/skills/old.',
      'notes also has the skill notes, which is not installed. Run notes skills install notes --agent claude to install it.',
    ]);
    expect(existsSync(recordPath(box, 'claude'))).toBe(false);
  });

  it('acts on a named skill alone, where it is recorded', async () => {
    const box = sandbox();
    await child(box, 'install notes review --agent claude');
    await child(box, 'install notes --agent agents');
    const result = await child(box, 'update review digest', revised);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Updated review for claude in HOME/.claude/skills/review.',
      'notes has not installed the skill digest in your home folder, so there is nothing to update. Run notes skills install digest to install it.',
    ]);
    expect(held(box)).toEqual({ notes: '# notes v1', review: '# review v2' });
    expect(held(box, 'agents')).toEqual({ notes: '# notes v1' });
  });

  it('moves a skill recorded under an earlier CLAUDE_CONFIG_DIR and leaves the others', async () => {
    const box = sandbox();
    await child(box, 'install notes digest --agent claude');
    const moved = join(box.root, 'moved');
    const result = await run(box, ['skills', 'update', 'digest'], {
      env: { CLAUDE_CONFIG_DIR: moved },
      skills: revised,
    });
    expect(result.status).toBe(0);
    expect(held(box)).toEqual({ notes: '# notes v1' });
    expect(readFileSync(join(moved, 'skills', 'digest', 'SKILL.md'), 'utf8')).toBe('# digest v2\n');
  });
});

describe('uninstalling', () => {
  it('removes the named skills alone, one no longer declared included', async () => {
    const box = sandbox();
    await child(box, 'install', [skill('notes'), skill('old'), skill('review')]);
    const result = await child(box, 'uninstall review old digest');
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Removed HOME/.claude/skills/old.',
      'Removed HOME/.claude/skills/review.',
      'Removed HOME/.agents/skills/old.',
      'Removed HOME/.agents/skills/review.',
      'notes has not installed the skill digest in your home folder, so there is nothing to remove.',
    ]);
    expect(held(box)).toEqual({ notes: '# notes v1' });
    expect(listed(box)).toEqual(['notes']);
  });

  it('names the one target --agent gave when the skill is installed for the other', async () => {
    const box = sandbox();
    await child(box, 'install review --agent agents');
    const result = await child(box, 'uninstall review --agent claude');
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'notes has not installed the skill review for claude, so there is nothing to remove.',
    ]);
    expect(held(box, 'agents')).toEqual({ review: '# review v1' });
  });

  it('speaks for the home folder, or for the one target --agent gave, with none to remove', async () => {
    const box = sandbox();
    await child(box, 'install --agent agents');
    const one = await child(box, 'uninstall --agent claude');
    expect(one.status).toBe(0);
    expect(one.lines).toEqual([
      'notes has no skills installed for claude, so there is nothing to remove.',
    ]);
    expect(held(box, 'agents')).toEqual({ notes: '# notes v1', review: '# review v1' });
    await child(box, 'uninstall');
    const both = await child(box, 'uninstall');
    expect(both.lines).toEqual([
      'notes has no skills installed in your home folder, so there is nothing to remove.',
    ]);
  });

  it('removes the record and the created directories with the last skill', async () => {
    const box = sandbox();
    await child(box, 'install notes review --agent claude');
    rmSync(folderOf(box, 'claude', 'review'), { recursive: true });
    const first = await child(box, 'uninstall review');
    expect(first.lines).toEqual(['HOME/.claude/skills/review was already gone.']);
    const last = await child(box, 'uninstall notes');
    expect(last.lines).toEqual(['Removed HOME/.claude/skills/notes.']);
    expect(existsSync(recordPath(box, 'claude'))).toBe(false);
    expect(existsSync(join(box.home, '.claude'))).toBe(false);
  });
});

describe('overlapping another run', () => {
  // Every command checks both targets, then acts on claude and prints its line, then acts on agents.
  it.each([
    ['install review', { digest: '# digest v2', notes: '# notes v1', review: '# review v2' }],
    ['update notes', { digest: '# digest v2', notes: '# notes v2' }],
    ['uninstall notes', { digest: '# digest v2' }],
  ])('%s keeps a skill another run installed since it read the record', async (words, left) => {
    const box = sandbox();
    await child(box, 'install notes');
    const result = await run(box, ['skills', ...words.split(' ')], {
      afterFirstLine: () => child(box, 'install digest --agent agents', revised),
      skills: revised,
    });
    expect(result.status).toBe(0);
    expect(held(box, 'agents')).toEqual(left);
    expect(listed(box, 'agents').toSorted()).toEqual(Object.keys(left));
  });

  it('a stopped run leaves an install that writes and removes nothing with every skill in place', async () => {
    const box = sandbox();
    const optional = [skill('notes', { optional: true }), skill('digest', { optional: true })];
    await child(box, 'install notes digest --agent claude', optional);
    const file = recordPath(box, 'claude');
    const record: { folders: readonly { files: unknown; path: string }[] } = JSON.parse(
      readFileSync(file, 'utf8'),
    );
    const folders = record.folders.map(({ files, path }) => ({
      intended: files,
      path,
      prior: files,
    }));
    writeFileSync(file, `${JSON.stringify({ ...record, folders, state: 'pending' })}\n`);
    const result = await child(box, 'install --agent claude', optional);
    expect(result.status).toBe(0);
    expect(Object.keys(held(box))).toEqual(['notes', 'digest']);
    expect(listed(box)).toEqual(['notes', 'digest']);
  });
});

/** Installs through a `~/.claude` that links to a folder, which `CLAUDE_CONFIG_DIR` then names. */
async function linked(words = 'install notes review --agent claude') {
  const box = sandbox();
  const real = join(box.elsewhere, 'claude');
  mkdirSync(real);
  symlinkSync(real, join(box.home, '.claude'));
  await child(box, words);
  return { box, env: { CLAUDE_CONFIG_DIR: real }, real };
}

describe('one folder by two paths', () => {
  it('reports and updates the skill at its recorded path', async () => {
    const { box, env } = await linked();
    const before = await child(box, 'status notes --agent claude', shipped, env);
    expect(pinned(box, before.stdout)).toEqual([
      'notes for claude: current',
      '  folder  HOME/.claude/skills/notes',
    ]);
    const result = await child(box, 'update', revised, env);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'Updated notes for claude in HOME/.claude/skills/notes.',
      'Updated review for claude in HOME/.claude/skills/review.',
    ]);
    expect(held(box)).toEqual({ notes: '# notes v2', review: '# review v2' });
    expect(recorded(box, 'claude').folders).toEqual([
      folderOf(box, 'claude', 'notes'),
      folderOf(box, 'claude', 'review'),
    ]);
  });

  it('leaves the skill a forced install wrote on disk and recorded once', async () => {
    const { box, env } = await linked();
    const result = await child(box, 'install notes --agent claude --force', revised, env);
    expect(result.status).toBe(0);
    expect(result.lines).toEqual(['Installed notes for claude in HOME/.claude/skills/notes.']);
    expect(held(box)).toEqual({ notes: '# notes v2', review: '# review v1' });
    expect(listed(box)).toEqual(['notes', 'review']);
  });

  it('takes a `..` after a folder that does not exist as the folder it names', async () => {
    const box = sandbox();
    await child(box, 'install notes --agent claude');
    const env = { CLAUDE_CONFIG_DIR: `${box.home}/.config/../.claude` };
    const status = await child(box, 'status notes --agent claude', shipped, env);
    expect(status.stdout).toContain('notes for claude: current');
    const result = await child(box, 'update notes', revised, env);
    expect(result.lines).toEqual(['Updated notes for claude in HOME/.claude/skills/notes.']);
    expect(held(box)).toEqual({ notes: '# notes v2' });
    expect(recorded(box, 'claude').folders).toEqual([folderOf(box, 'claude', 'notes')]);
    expect(existsSync(join(box.home, '.config'))).toBe(false);
  });

  it('refuses a folder whose link is gone, and a forced install then records it', async () => {
    const { box, env, real } = await linked('install notes --agent claude');
    unlinkSync(join(box.home, '.claude'));
    const refused = await child(box, 'update', revised, env);
    expect(refused.status).toBe(1);
    const result = await child(box, 'install notes --agent claude --force', revised, env);
    expect(result.status).toBe(0);
    expect(recorded(box, 'claude').folders).toEqual([join(real, 'skills', 'notes')]);
    expect(readFileSync(join(real, 'skills', 'notes', 'SKILL.md'), 'utf8')).toBe('# notes v2\n');
  });

  it.each(['update', 'install notes --agent claude --force'])(
    '%s keeps the skill a stopped run left recorded by both paths',
    async (words) => {
      const { box, env, real } = await linked('install notes --agent claude');
      const file = recordPath(box, 'claude');
      const record = JSON.parse(readFileSync(file, 'utf8'));
      const [{ files, path }] = record.folders;
      const current = join(real, 'skills', 'notes');
      const folders = [
        { intended: null, path, prior: files },
        { intended: files, path: current, prior: null },
      ];
      writeFileSync(file, JSON.stringify({ ...record, folders, state: 'pending' }));
      const result = await child(box, words, revised, env);
      expect(result.status).toBe(0);
      expect(result.stderr).not.toContain('Removed');
      expect(readFileSync(join(current, 'SKILL.md'), 'utf8')).toBe('# notes v2\n');
      expect(recorded(box, 'claude')).toMatchObject({
        folders: [path, current],
        state: 'committed',
      });
      const status = await child(box, 'status notes --agent claude', revised, env);
      expect(status.stdout).toContain('notes for claude: current');
    },
  );

  it('removes a folder recorded at another place', async () => {
    const { box, real } = await linked('install notes --agent claude');
    const other = join(box.elsewhere, 'other');
    const env = { CLAUDE_CONFIG_DIR: other };
    const result = await child(box, 'update', revised, env);
    expect(result.status).toBe(0);
    expect(existsSync(join(real, 'skills', 'notes'))).toBe(false);
    expect(existsSync(join(other, 'skills', 'notes'))).toBe(true);
    expect(recorded(box, 'claude').folders).toEqual([join(other, 'skills', 'notes')]);
  });
});

describe('unknown names', () => {
  it.each(['install', 'update', 'status', 'install --project', 'status --project'])(
    '%s exits 2, lists every skill, and calls no loader',
    async (words) => {
      const box = sandbox();
      const result = await child(box, `${words} notes reveiw nots reveiw`);
      expect(result.status).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(
        'Argument "skill" names reveiw, which is not a skill of notes. Name one of: notes, review, digest.',
      );
      expect(result.stderr).toContain(
        'Argument "skill" names nots, which is not a skill of notes. Name one of: notes, review, digest.',
      );
      expect(result.stderr.split('names reveiw')).toHaveLength(2);
      expect(loaded(box)).toEqual([]);
      expect(tree(box.home)).toEqual({ '.': 'directory' });
    },
  );

  it('uninstall says that skill is not installed', async () => {
    const box = sandbox();
    const result = await child(box, 'uninstall reveiw');
    expect(result.status).toBe(0);
    expect(result.lines).toEqual([
      'notes has not installed the skill reveiw in your home folder, so there is nothing to remove.',
    ]);
  });
});

/** Puts a folder something else wrote where a target keeps a skill. */
function obstruct(box: Box, target: 'claude' | 'agents', name: string) {
  mkdirSync(folderOf(box, target, name), { recursive: true });
  writeFileSync(join(folderOf(box, target, name), 'mine.md'), 'mine');
}

/** The skills with one Command reference each, which an operator's edit makes modified. */
const referencing = shipped.map((entry) => ({ ...entry, commands: [['ping']] }));

/** Edits the generated reference of an installed skill. */
function edit(box: Box, target: 'claude' | 'agents', name: string) {
  const file = join(folderOf(box, target, name), 'references', 'commands', 'notes-ping.md');
  writeFileSync(file, 'edited\n');
}

const refusal = (step: string, verb = 'install') =>
  `notes skills ${verb} changed nothing, because folders it did not install, or whose command references changed since it installed them, are in the way. Copy any file you want to keep out of them, then remove them or run ${step} to replace them.`;

describe('refusing', () => {
  it('stops only a child that acts on the skill in the way', async () => {
    const box = sandbox();
    obstruct(box, 'claude', 'digest');
    const plain = await child(box, 'install');
    expect(plain.status).toBe(0);
    const updated = await child(box, 'update');
    expect(updated.status).toBe(0);
    const result = await child(box, 'install digest notes');
    expect(result.status).toBe(1);
    expect(result.lines).toEqual([
      'HOME/.claude/skills/digest was not installed by notes skills install.',
      refusal('notes skills install digest --agent claude --force'),
    ]);
  });

  it('forces past one skill and leaves the others installed and recorded', async () => {
    const box = sandbox();
    await child(box, 'install notes review --agent claude', referencing);
    edit(box, 'claude', 'review');
    const result = await child(box, 'install review --agent claude --force', referencing);
    expect(result.status).toBe(0);
    expect(held(box)).toEqual({ notes: '# notes v1', review: '# review v1' });
    expect(listed(box)).toEqual(['notes', 'review']);
  });

  it('names no target in the step when both refused the same skills', async () => {
    const box = sandbox();
    await child(box, 'install', referencing);
    for (const target of ['claude', 'agents'] as const) {
      edit(box, target, 'review');
      edit(box, target, 'notes');
    }
    const result = await child(box, 'update', referencing);
    expect(result.lines.at(-1)).toBe(
      refusal('notes skills install notes review --force', 'update'),
    );
  });

  it('gives one step for each target when they refused different skills', async () => {
    const box = sandbox();
    await child(box, 'install notes --agent claude', referencing);
    await child(box, 'install review --agent agents', referencing);
    edit(box, 'claude', 'notes');
    edit(box, 'agents', 'review');
    const result = await child(box, 'update', referencing);
    expect(result.status).toBe(1);
    expect(result.lines.at(-1)).toBe(
      refusal(
        'notes skills install notes --agent claude --force and notes skills install review --agent agents --force',
        'update',
      ),
    );
  });
});

/** One status run, which exits 0 whatever it reports. */
async function states(box: Box, words: string, entries: readonly SkillEntry[] = shipped) {
  const result = await child(box, `status ${words}`.trim(), entries);
  expect(result.status).toBe(0);
  return result;
}

describe('status', () => {
  it('reports a default skill as missing and an optional one as available', async () => {
    const box = sandbox();
    const result = await states(box, '--agent claude');
    expect(result.stdout.replaceAll(box.home, 'HOME')).toBe(
      [
        'notes for claude: missing',
        '  folder  HOME/.claude/skills/notes',
        '  note    Run notes skills install notes --agent claude to install it.',
        '',
        'review for claude: missing',
        '  folder  HOME/.claude/skills/review',
        '  note    Run notes skills install review --agent claude to install it.',
        '',
        'digest for claude: available',
        '  folder  HOME/.claude/skills/digest',
        '  note    Run notes skills install digest --agent claude to add it.',
        '',
      ].join('\n'),
    );
  });

  it('reports an optional skill the record lists and the disk lacks as missing', async () => {
    const box = sandbox();
    await child(box, 'install digest --agent claude');
    rmSync(folderOf(box, 'claude', 'digest'), { recursive: true });
    const result = await states(box, 'digest --agent claude');
    expect(result.stdout).toContain('digest for claude: missing\n');
  });

  it('reports the named skills alone, and no line for a skill no longer declared', async () => {
    const box = sandbox();
    await child(box, 'install --agent claude', [skill('notes'), skill('old')]);
    const all = await states(box, '--agent claude', revised);
    expect(all.stdout).toContain(
      'Run notes skills update notes to bring it up to date, once no copy of it reads modified.',
    );
    expect(all.lines).toEqual([
      'notes skills install recorded HOME/.claude/skills/old, a skill this version no longer declares. Run notes skills uninstall old --agent claude to remove it.',
    ]);
    const named = await states(box, 'digest --agent claude', revised);
    expect(named.stdout).toContain('digest for claude: available\n');
    expect(named.stdout).not.toContain('notes for claude');
    expect(named.stderr).toBe('');
  });

  it('never calls a declared skill recorded elsewhere one no longer declared', async () => {
    const box = sandbox();
    await child(box, 'install digest --agent claude');
    const result = await run(box, ['skills', 'status', '--agent', 'claude'], {
      env: { CLAUDE_CONFIG_DIR: join(box.root, 'moved') },
      skills: shipped,
    });
    expect(result.stdout).toContain('digest for claude: missing\n');
    expect(result.stderr).toBe('');
  });
});

describe('projects', () => {
  it('installs and reports the default skills, or the named ones', async () => {
    const box = sandbox();
    mkdirSync(join(box.repo, '.git'));
    await child(box, 'install digest --project --agent claude');
    const digest = join(projectFolder(box.repo, 'claude', 'digest'), 'SKILL.md');
    const plain = await child(box, 'install --project --agent claude', revised);
    expect(plain.lines).toHaveLength(2);
    expect(readFileSync(digest, 'utf8')).toBe('# digest v1\n');
    const stale = await states(box, 'digest --project --agent claude', revised);
    expect(stale.stdout).toContain(
      "Run notes skills install digest --project --agent claude to replace it with this version's.",
    );
    const absent = await states(box, 'digest --project --agent agents');
    expect(absent.stdout).toContain('digest for agents: available\n');
    expect(absent.stdout).toContain(
      'Run notes skills install digest --project --agent agents to add it.',
    );
  });
});

describe('a skills folder', () => {
  it('an entry without files makes a skill of the folder optional', async () => {
    const box = sandbox();
    const folder = join(box.root, 'source');
    for (const name of ['digest', 'notes']) {
      mkdirSync(join(folder, name), { recursive: true });
      writeFileSync(join(folder, name, 'SKILL.md'), `# ${name}\n`);
    }
    const notes = () =>
      new Application('notes', {
        plugins: [skills({ folder, skills: [{ name: 'digest', optional: true }] })],
      }).command(new Command('ping').action(({ out }) => out.print('pong')));
    const invoke = (argv: string[]) =>
      runOnMock(notes(), {
        argv,
        cwd: box.repo,
        env: { HOME: box.home, XDG_STATE_HOME: box.state },
        home: box.home,
        platform: 'linux',
        release: { build: 'source' },
      });
    await invoke(['skills', 'install', '--agent', 'claude']);
    expect(held(box)).toEqual({ notes: '# notes' });
    await invoke(['skills', 'install', 'digest', '--agent', 'claude']);
    expect(held(box)).toEqual({ digest: '# digest', notes: '# notes' });
  });
});
