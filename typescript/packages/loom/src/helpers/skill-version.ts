import { parse } from 'yaml';

import {
  skillInvalidYaml,
  skillVersionNotString,
  skillWithoutFrontmatter,
  skillWithoutVersion,
} from '../commands/pr/messages.js';
import { frontmatter } from './managed.js';

/** The string `metadata.version` of a skill's frontmatter, or the reason there is none. */
function skillVersion(text: string): { reason: string } | { version: string } {
  const source = frontmatter.exec(text)?.groups?.yaml;
  if (source === undefined) {
    return { reason: skillWithoutFrontmatter };
  }
  let data: unknown = undefined;
  try {
    data = parse(source);
  } catch (error) {
    return { reason: skillInvalidYaml(String(error)) };
  }
  const metadata =
    typeof data === 'object' && data !== null && 'metadata' in data ? data.metadata : undefined;
  const version =
    typeof metadata === 'object' && metadata !== null && 'version' in metadata
      ? metadata.version
      : undefined;
  if (version === undefined || version === null) {
    return { reason: skillWithoutVersion };
  }
  return typeof version === 'string' ? { version } : { reason: skillVersionNotString };
}

export { skillVersion };
