import { createHash } from 'node:crypto';

import { driftedManagedFile } from '../commands/init/messages.js';

/**
 * The header line of a managed Markdown file, which records the checksum of the file's content. A
 * skill file's header also names the version of the `loom` that wrote it, under ADR-0228, as in
 * `<!-- Managed by loom init 0.21.0. sha256:… -->`.
 */
const markdownHeader =
  /^<!-- Managed by loom init(?: (?<version>\d+\.\d+\.\d+(?:-[\dA-Za-z.-]+)?))?\. sha256:(?<checksum>[\da-f]{64}) -->$/u;

/** The header line of a managed shell file, which records the checksum of the file's content. */
const shellHeader = /^# Managed by loom init\. sha256:(?<checksum>[\da-f]{64})$/u;

/**
 * The `#!` line a shell file opens with, and its line ending. Any `#!` line counts, so a managed
 * script whose `#!/bin/sh` line was edited, such as to `#!/usr/bin/env sh`, keeps its header and
 * reads as drift instead of leaving management.
 */
const shebang = /^#![^\n]*\n/u;

/**
 * YAML frontmatter at the start of a file: a `---` line, its body as the `yaml` group, and a
 * closing `---` line.
 */
const frontmatter = /^---\r?\n(?<yaml>(?:[\s\S]*?\r?\n)?)---(?:\r?\n|$)/u;

/** The empty lines at the start of a text. */
const blankLines = /^(?:\r?\n)*/u;

/**
 * A managed file read apart: the checksum its header records, its content without the header, and
 * the version of the `loom` that wrote it when the header names one.
 */
export interface ManagedFile {
  readonly checksum: string;
  readonly content: string;
  readonly version?: string;
}

/** The comment a managed file that opens with no `#!` line carries its header in. */
export type ManagedSyntax = 'markdown' | 'toml';

/**
 * Reads a managed file's header. In a shell file, one that opens with a `#!` line, the header is a
 * `#` comment on the second line. Otherwise it is a Markdown comment on the file's first line, or,
 * when the file opens with YAML frontmatter, on the first non-blank line after the closing `---`
 * line, because a Markdown formatter separates the frontmatter from the next block with a blank
 * line. In a TOML file, `syntax: 'toml'`, such as `clippy.toml`, it is the `#` comment on the first
 * line. The content without the header is the file's whole text with exactly that line and its line
 * ending, `\n` or `\r\n`, removed, so the `#!` line, the frontmatter, the blank lines before the
 * header, and every byte after it stay. The checksum a header records covers that content with each
 * CRLF read as LF, so a checkout that converts line endings, as `core.autocrlf=true` does, does not
 * read as drift. A file whose header line is not a managed header is not managed, and reads
 * `undefined`. A Markdown header that names the writer's version gives it as `version`.
 */
export function readManaged(
  text: string,
  syntax: ManagedSyntax = 'markdown',
): ManagedFile | undefined {
  const toml = syntax === 'toml';
  const shell = toml ? undefined : shebang.exec(text)?.[0].length;
  const opening = toml || shell !== undefined ? undefined : frontmatter.exec(text)?.[0].length;
  const start =
    shell ??
    (opening === undefined ? 0 : opening + (blankLines.exec(text.slice(opening))?.[0].length ?? 0));
  const newline = text.indexOf('\n', start);
  const end = newline === -1 ? text.length : newline + 1;
  const line = text.slice(start, end).replace(/\r?\n$/u, '');
  const header = toml || shell !== undefined ? shellHeader : markdownHeader;
  const groups = header.exec(line)?.groups;
  const checksum = groups?.checksum;
  if (checksum === undefined) {
    return undefined;
  }
  const content = text.slice(0, start) + text.slice(end);
  const version = groups?.version;
  return version === undefined ? { checksum, content } : { checksum, content, version };
}

/**
 * The checksum a header records for content: the SHA-256 of its UTF-8 bytes with each CRLF read as
 * LF, in lowercase hex.
 */
export function managedChecksum(content: string): string {
  return createHash('sha256').update(content.replaceAll('\r\n', '\n'), 'utf8').digest('hex');
}

/**
 * A managed file's text for its content. Shell content, which opens with a `#!` line such as
 * `#!/bin/sh`, takes a `#` header on the line after it. Other content takes a Markdown header on the
 * first line, or, when the content opens with YAML frontmatter, after the frontmatter and the one
 * blank line that follows it in the content, so a Markdown formatter finds the blank line it would
 * insert already there. TOML content, under `syntax: 'toml'`, takes the `#` header on its first
 * line. The header records the checksum of the content itself, so `readManaged` reads the content
 * back exactly and finds it undrifted. A Markdown header names `version` when one is given, as a
 * skill file's does.
 */
export function renderManaged(
  content: string,
  syntax: ManagedSyntax = 'markdown',
  version?: string,
): string {
  const checksum = managedChecksum(content);
  const hashHeader = `# Managed by loom init. sha256:${checksum}\n`;
  if (syntax === 'toml') {
    return `${hashHeader}${content}`;
  }
  const shell = shebang.exec(content)?.[0].length;
  if (shell !== undefined) {
    return `${content.slice(0, shell)}${hashHeader}${content.slice(shell)}`;
  }
  const opening = frontmatter.exec(content)?.[0].length;
  const start =
    opening === undefined ? 0 : opening + (/^\r?\n/u.exec(content.slice(opening))?.[0].length ?? 0);
  const writer = version === undefined ? '' : ` ${version}`;
  const line = `<!-- Managed by loom init${writer}. sha256:${checksum} -->`;
  return `${content.slice(0, start)}${line}\n${content.slice(start)}`;
}

/**
 * The warning a managed file draws once its content no longer matches its header, which `loom
 * init` prints.
 */
export function driftWarning(path: string) {
  return driftedManagedFile(path);
}

/** Whether a managed file has drifted: its content no longer matches the checksum its header records. */
export function hasDrifted(file: ManagedFile): boolean {
  return managedChecksum(file.content) !== file.checksum;
}

export { frontmatter };
