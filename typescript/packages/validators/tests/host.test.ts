// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import { describe, expect, it } from 'vite-plus/test';

import { host } from '../src/index.js';
import { conforms, published, rejectedWith, rejection, verdict } from './support.js';

const dialect = 'https://json-schema.org/draft/2020-12/schema';

const hostSentence = 'Expected a host name, such as example.com.';
const hostOrIpSentence =
  'Expected a host name or an IP address, such as example.com, 192.0.2.1, or [2001:db8::1].';

const label63 = 'a'.repeat(63);

/** A name of exactly 253 characters: three labels of 63 and one of 61. */
const longest = `${label63}.${label63}.${label63}.${'b'.repeat(61)}`;

/** Host names and the lowercase output each gives, under either configuration. */
const names: [string, string][] = [
  ['example.com', 'example.com'],
  ['EXAMPLE.COM', 'example.com'],
  ['localhost', 'localhost'],
  ['a-b.c', 'a-b.c'],
  ['xn--bcher-kva.example', 'xn--bcher-kva.example'],
  ['123.example', '123.example'],
  [label63, label63],
  [longest, longest],
];

/** Tokens that are not host names, under either configuration. */
const notNames = [
  '',
  'example.org.',
  '.example.org',
  'example..org',
  '-example.org',
  'exa_mple.org',
  'bücher.example',
  'example.org:80',
  'http://example.org',
  'a'.repeat(64),
  `${longest}c`,
  '0x7f000001',
  '123',
  '192.0.2.01',
  '[192.0.2.10]',
  '[fe80::1%eth0]',
];

describe('host', () => {
  it('accepts valid host names and normalizes to lowercase', async () => {
    for (const [token, name] of names) {
      await expect(verdict(host(), token)).resolves.toEqual({ value: name });
      expect(conforms(host(), token)).toBe(true);
    }
  });

  it('rejects invalid host names and bare IP addresses', async () => {
    for (const token of [...notNames, '192.0.2.10', '::1', '[::1]']) {
      await expect(rejection(host(), token)).resolves.toEqual(rejectedWith(hostSentence));
    }
  });

  it('publishes the hostname format', () => {
    expect(published(host())).toEqual({ $schema: dialect, format: 'hostname', type: 'string' });
    expect(published(host({ ip: false }))).toEqual(published(host()));
  });
});

describe('host with ip', () => {
  const withIp = host({ ip: true });

  it('accepts host names, IPv4 addresses, and bracketed IPv6 addresses', async () => {
    for (const [token, value] of [
      ...names,
      ['192.0.2.1', '192.0.2.1'],
      ['[2001:DB8::1]', '2001:db8::1'],
      ['[::1]', '::1'],
      ['[::ffff:c000:201]', '::ffff:192.0.2.1'],
    ] as const) {
      await expect(verdict(withIp, token)).resolves.toEqual({ value });
      expect(conforms(withIp, token)).toBe(true);
    }
  });

  it('rejects invalid host names and unbracketed IPv6 addresses', async () => {
    for (const token of [...notNames, '2001:db8::2', '::2', '[::1]:80']) {
      await expect(rejection(withIp, token)).resolves.toEqual(rejectedWith(hostOrIpSentence));
    }
  });

  it('publishes the hostname and ipv4 formats beside a pattern for a bracketed address', () => {
    expect(published(withIp)).toEqual({
      $schema: dialect,
      anyOf: [
        { format: 'hostname' },
        { format: 'ipv4' },
        { pattern: String.raw`^\[[0-9A-Fa-f:.]+\]$` },
      ],
      type: 'string',
    });
    for (const token of ['[]', '[g::]', '2001:db8::1', 'exa_mple.org']) {
      expect(conforms(withIp, token)).toBe(false);
    }
  });
});
