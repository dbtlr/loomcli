import { readdir, readFile } from 'node:fs/promises';

import { expect, test } from 'vite-plus/test';

/** Every package in the repository, each of whose `src` directories ships to authors. */
const packages = new URL('../../', import.meta.url);

/**
 * The seams where validated `unknown` values meet declaration-inferred types, by path under
 * `packages`, across every package's sources. Nothing else.
 * `build.ts` binds validated globals to the action's declared global type.
 * `option-sets.ts` types the one runtime set class as the set of the record `optionSet()` received.
 * `ledger.ts` reads one input's value as its config's output, and an option set's values as the
 * record its configs name.
 * `extension.ts` reads a stored output back from the record the graph keys by string identity,
 * after the descriptor that produced it has been compared by reference. `view.ts` reads one stored
 * view function back under the key `override()` typed it against. `output.ts` hands one result to
 * the view its own declaration named, out of the record that erased the data type on the way in.
 * `invoke.ts` hands a call with no failure handler the failure itself as the outcome's `Mapped`,
 * which such a call infers as its default, `LoomError`. The MCP plugin's `serve.ts` hands
 * `invoke` a client's named values, which `invoke` judges at run time as it judges any caller's.
 * `providers.ts` returns the provider value as the type its declaration's annotation states, and
 * reads the values core built for a `uses` list, which reach it from openers as unknown, as the
 * record that list's type names. The configuration plugin's `plugin.ts` hands its provider the
 * plugin's identity under a rule that stays unresolved while the directory option's name is a type
 * parameter. The testing package's `unstated-style.ts` types the proxy an
 * unstated style is as core's `ContextualStyle`, whose brand core does not export. The testing package's `action-context.ts` returns a context that
 * always carries `passthrough`, as the type of a handler whose Command declares the mode, whose stated
 * values leave it optional.
 */
const allowed = {
  'core/src/commands/build.ts': 1,
  'core/src/commands/option-sets.ts': 1,
  'core/src/inputs/ledger.ts': 2,
  'core/src/invocation/invoke.ts': 1,
  'core/src/output/output.ts': 1,
  'core/src/output/view.ts': 1,
  'core/src/plugins/extension.ts': 1,
  'core/src/plugins/providers.ts': 2,
  'core/src/style/style.ts': 1,
  'plugins/src/config/plugin.ts': 2,
  'plugins/src/mcp/serve.ts': 1,
  'testing/src/action-context.ts': 1,
  'testing/src/unstated-style.ts': 1,
};

/**
 * Any lint disable that would let an unsafe assertion through: one that names the rule, or one
 * that names no rule at all. Line and file scopes count alike.
 */
const disable = /(?:oxlint|eslint)-disable(?:-next-line|-line)?(?<rules>[^*\n]*)/u;

/** Compiler escapes are not assertions, but they bypass the same check, so none may appear. */
const escapes = /@ts-(?:ignore|expect-error|nocheck)/u;

interface Site {
  file: string;
  line: number;
  comment: string;
}

/** The comment block above a directive, so the justification reads without opening the file. */
function commentAbove(lines: string[], index: number) {
  const block: string[] = [];
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const text = lines[cursor]?.trim() ?? '';
    if (!text.startsWith('//') && !text.startsWith('*') && !text.startsWith('/*')) {
      break;
    }
    block.unshift(text);
  }
  return block.join('\n');
}

function disablesAssertions(line: string) {
  const rules = disable.exec(line)?.groups?.rules?.trim() ?? null;
  return rules !== null && (rules === '' || rules.includes('no-unsafe-type-assertion'));
}

/** Every TypeScript source file under a package's `src`, by path under `packages`. */
async function sourceFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const name of await readdir(packages)) {
    const source = `${name}/src/`;
    const entries = await readdir(new URL(source, packages), { recursive: true }).catch(() => []);
    files.push(...entries.filter((entry) => entry.endsWith('.ts')).map((entry) => source + entry));
  }
  return files;
}

async function collectSites(): Promise<{ escapes: string[]; sites: Site[] }> {
  const found: Site[] = [];
  const escaped: string[] = [];
  for (const file of await sourceFiles()) {
    const contents = await readFile(new URL(file, packages), 'utf8');
    const lines = contents.split('\n');
    lines.forEach((line, index) => {
      if (disablesAssertions(line)) {
        found.push({ comment: commentAbove(lines, index), file, line: index + 1 });
      }
      if (escapes.test(line)) {
        escaped.push(`${file}:${index + 1}`);
      }
    });
  }
  return { escapes: escaped, sites: found };
}

test("every unsafe type assertion in a package's sources is a documented last resort", async () => {
  const { escapes: found, sites } = await collectSites();
  expect(found).toEqual([]);
  const counts: Record<string, number> = {};
  for (const site of sites) {
    counts[site.file] = (counts[site.file] ?? 0) + 1;
  }
  expect(counts).toEqual(allowed);
  const documented = sites.map((site) => ({
    holds: /it holds because/iu.test(site.comment),
    lastResort: /last resort/iu.test(site.comment),
    noTypedPath: /no typed path/iu.test(site.comment),
    where: `${site.file}:${site.line}`,
  }));
  expect(documented).toEqual(
    documented.map(({ where }) => ({ holds: true, lastResort: true, noTypedPath: true, where })),
  );
});
