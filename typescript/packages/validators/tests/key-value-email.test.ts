// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import { describe, expect, expectTypeOf, it } from 'vite-plus/test';

import { email, keyValue } from '../src/index.js';
import type { Validator } from '../src/index.js';
import {
  conforms,
  declarationFault,
  faultOf,
  published,
  rejectedWith,
  rejection,
  verdict,
} from './support.js';

const dialect = 'https://json-schema.org/draft/2020-12/schema';

// A line terminator and a space beyond ASCII, written by code point so they stay visible.
const lineSeparator = String.fromCodePoint(0x20_28);
const noBreakSpace = String.fromCodePoint(0xa0);

describe('keyValue', () => {
  it('the output is a key and a value, both strings', () => {
    expectTypeOf(keyValue()).toEqualTypeOf<Validator<{ key: string; value: string }>>();
  });

  it('splits at the first default or custom separator', async () => {
    for (const [token, key, value] of [
      ['env=prod', 'env', 'prod'],
      ['a=b=c', 'a', 'b=c'],
      ['a=', 'a', ''],
      ['multi\nline=x\ny', 'multi\nline', 'x\ny'],
      ['ключ=значение', 'ключ', 'значение'],
    ] as const) {
      await expect(verdict(keyValue(), token)).resolves.toEqual({ value: { key, value } });
      expect(conforms(keyValue(), token)).toBe(true);
    }
    for (const [separator, token, key, value] of [
      [':', 'host:port', 'host', 'port'],
      ['::', 'a::b::c', 'a', 'b::c'],
      ['=>', 'a=>b', 'a', 'b'],
      ['.*', 'a.*b', 'a', 'b'],
      ['\\', String.raw`a\b`, 'a', 'b'],
    ] as const) {
      const validator = keyValue({ separator });
      await expect(verdict(validator, token)).resolves.toEqual({ value: { key, value } });
      expect(conforms(validator, token)).toBe(true);
    }
  });

  it('rejects missing keys or separators', async () => {
    for (const token of ['env', '', '=prod', '==', 'a:b']) {
      await expect(rejection(keyValue(), token)).resolves.toEqual(
        rejectedWith('Expected a key and a value as key=value.'),
      );
    }
    const result = await verdict(keyValue(), '=');
    expect(result.issues?.map((issue) => issue.message)).toEqual([
      'Expected a key and a value as key=value.',
    ]);
  });

  it('names its own separator in the sentence', async () => {
    await expect(rejection(keyValue({ separator: ':' }), 'a=b')).resolves.toEqual(
      rejectedWith('Expected a key and a value as key:value.'),
    );
    await expect(rejection(keyValue({ separator: '::' }), ':x')).resolves.toEqual(
      rejectedWith('Expected a key and a value as key::value.'),
    );
  });

  it('publishes an escaped separator pattern and refuses invalid tokens', () => {
    expect(published(keyValue())).toEqual(published(keyValue({ separator: '=' })));
    for (const [separator, pattern] of [
      ['=', String.raw`^[\s\S]+=`],
      ['.*', String.raw`^[\s\S]+\.\*`],
      ['\\', String.raw`^[\s\S]+\\`],
      ['{$^}', String.raw`^[\s\S]+\{\$\^\}`],
    ] as const) {
      expect(published(keyValue({ separator }))).toEqual({
        $schema: dialect,
        pattern,
        type: 'string',
      });
    }
    for (const token of ['', 'env', '=prod']) {
      expect(conforms(keyValue(), token)).toBe(false);
    }
  });

  it('throws at the call for empty or whitespace separators', () => {
    expect(faultOf(() => keyValue({ separator: '' }))).toEqual(
      declarationFault(
        'keyValue() separator is empty. Supply one character or more with no whitespace, such as "=" or ":".',
      ),
    );
    for (const separator of [' ', 'a b', '\t', '=\n', noBreakSpace, lineSeparator]) {
      expect(faultOf(() => keyValue({ separator }))).toEqual(
        declarationFault(
          'keyValue() separator holds whitespace. Supply one character or more with no whitespace, such as "=" or ":".',
        ),
      );
    }
  });
});

describe('email', () => {
  const longLabel = 'a'.repeat(63);

  it('accepts valid email addresses and rejects invalid ones', async () => {
    for (const token of [
      'name@example.com',
      'ops@localhost',
      'A.Name@Example.COM',
      "o'brien+tag@example.co.uk",
      `x@${longLabel}.example`,
    ]) {
      await expect(verdict(email(), token)).resolves.toEqual({ value: token });
      expect(conforms(email(), token)).toBe(true);
    }
    for (const token of [
      '',
      'ops',
      '@example.org',
      'ops@',
      'ops@-example.org',
      'ops@example..org',
      'ops@example.org.',
      'ops@exa_mple.org',
      '"john doe"@example.org',
      'ops@[192.0.2.1]',
      'a@b@example.org',
      `ops@${longLabel}a.example`,
    ]) {
      await expect(rejection(email(), token)).resolves.toEqual(
        rejectedWith('Expected an email address, such as name@example.com.'),
      );
    }
  });

  it('publishes the WHATWG production as a pattern, not the email format', () => {
    const label = '[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?';
    expect(published(email())).toEqual({
      $schema: dialect,
      pattern: String.raw`^[a-zA-Z0-9.!#$%&'*+/=?^_${'`'}{|}~-]+@${label}(?:\.${label})*$`,
      type: 'string',
    });
    for (const token of ['ops', '"john doe"@example.org', 'ops@example.org.']) {
      expect(conforms(email(), token)).toBe(false);
    }
  });
});
