import { getEntry } from 'astro:content';

import { libraryVersion } from './loom-release.ts';

const question = 'Will adding JSON break my script?';

/**
 * The Formatter page as plain Markdown. Its source is Markdown too, apart from one import and the
 * Loom version, so a component added there would reach these files as code.
 */
export async function formatterPage() {
  const entry = await getEntry('docs', 'typescript/plugins/format');
  if (entry?.body === undefined) {
    throw new Error(
      'The Formatter page is missing. Restore src/content/docs/typescript/plugins/format.mdx.',
    );
  }
  const body = entry.body
    .trim()
    .replace(/^import .*\n+/u, '')
    .replaceAll('{libraryVersion}', libraryVersion);
  return `# ${entry.data.title}\n\n${body}\n`;
}

/** The one section other pages link to, as a document of its own. */
export async function formatterAnswer() {
  const sections = (await formatterPage()).split(/^## /mu);
  const answer = sections.find((section) => section.startsWith(`${question}\n`));
  if (answer === undefined) {
    throw new Error(`The Formatter page has no "${question}" section. Restore its heading.`);
  }
  return `# ${answer.trimEnd()}\n`;
}

export function markdownResponse(text: string) {
  return new Response(text, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
}
