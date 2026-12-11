// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import { describe, expect, it } from 'vite-plus/test';

import { bytes } from '../src/index.js';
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

const sentence = 'Expected a size, such as 512KiB, 10MB, or 1.5GB.';

async function messagesOf(validator: Parameters<typeof verdict>[0], token: string) {
  const result = await verdict(validator, token);
  return result.issues?.map((issue) => issue.message);
}

describe('a size token reads as a whole number of bytes and satisfies the published schema', () => {
  it('accepts decimal, binary, fractional, and trimmed size tokens', async () => {
    const cases: [string, number][] = [
      ['512', 512],
      ['0', 0],
      ['1B', 1],
      ['1kB', 1000],
      ['1KB', 1000],
      ['10MB', 10_000_000],
      ['1.5GB', 1_500_000_000],
      ['1TB', 1_000_000_000_000],
      ['1PB', 1_000_000_000_000_000],
      ['1KiB', 1024],
      ['1Ki', 1024],
      ['.5KiB', 512],
      ['512MiB', 536_870_912],
      ['1GiB', 1_073_741_824],
      ['7PiB', 7_881_299_347_898_368],
      ['9007199254740991', 9_007_199_254_740_991],
      [' 10 MB ', 10_000_000],
    ];
    for (const [token, count] of cases) {
      await expect(verdict(bytes(), token)).resolves.toEqual({ value: count });
      expect(conforms(bytes(), token)).toBe(true);
    }
  });
});

describe('a token that is not a size', () => {
  it('rejects invalid size tokens with one sentence that never repeats the token', async () => {
    for (const token of [
      '',
      'abc',
      '10K',
      '1kiB',
      '1mb',
      '1EB',
      '1GB 500MB',
      '-1',
      '2.5B',
      '8PiB',
      '9007199254740992',
      '1e3',
    ]) {
      await expect(rejection(bytes(), token)).resolves.toEqual(rejectedWith(sentence));
    }
    for (const token of [' ', '.', 'B', '10M', '1.5']) {
      await expect(messagesOf(bytes(), token)).resolves.toEqual([sentence]);
    }
  });
});

describe('the min and max settings', () => {
  it('accepts both bounds themselves and what lies between, in any spelling', async () => {
    const validator = bytes({ max: '10GiB', min: '1MB' });
    await expect(verdict(validator, '1MB')).resolves.toEqual({ value: 1_000_000 });
    await expect(verdict(validator, '1000kB')).resolves.toEqual({ value: 1_000_000 });
    await expect(verdict(validator, '1000000')).resolves.toEqual({ value: 1_000_000 });
    await expect(verdict(validator, '10GiB')).resolves.toEqual({ value: 10_737_418_240 });
    await expect(verdict(validator, '10240Mi')).resolves.toEqual({ value: 10_737_418_240 });
  });

  it('rejects a size outside the bounds, and a token outside the grammar, with the range sentence', async () => {
    const validator = bytes({ max: '10GiB', min: '1MB' });
    const range = rejectedWith('Expected a size from 1MB through 10GiB.');
    await expect(rejection(validator, '999999')).resolves.toEqual(range);
    await expect(rejection(validator, '10737418241')).resolves.toEqual(range);
    await expect(rejection(validator, '11GiB')).resolves.toEqual(range);
    await expect(rejection(validator, 'abc')).resolves.toEqual(range);
    await expect(rejection(validator, '10M')).resolves.toEqual(range);
  });

  it('states a lone lower bound and a lone upper bound in their own sentences', async () => {
    await expect(rejection(bytes({ min: '1MB' }), '1kB')).resolves.toEqual(
      rejectedWith('Expected a size of at least 1MB.'),
    );
    await expect(rejection(bytes({ max: '10GiB' }), '11GiB')).resolves.toEqual(
      rejectedWith('Expected a size of at most 10GiB.'),
    );
    await expect(verdict(bytes({ min: '0' }), '0')).resolves.toEqual({ value: 0 });
  });

  it('formats printed bounds cleanly', async () => {
    for (const [bound, printed] of [
      ['1048576', '1MiB'],
      ['1000000', '1MB'],
      ['1KB', '1kB'],
      ['1.5KiB', '1536B'],
      ['1.5GB', '1500MB'],
      ['7PiB', '7PiB'],
      ['0KiB', '0B'],
    ] as const) {
      await expect(rejection(bytes({ max: bound }), '8PiB')).resolves.toEqual(
        rejectedWith(`Expected a size of at most ${printed}.`),
      );
    }
  });

  it('throws at the call for invalid min or max bounds', () => {
    for (const [bound, name] of [
      ['10M', 'min'],
      ['1.5B', 'min'],
      ['8PiB', 'max'],
      ['-1', 'min'],
      ['abc', 'max'],
    ] as const) {
      expect(faultOf(() => bytes({ [name]: bound }))).toEqual(
        declarationFault(`bytes() ${name} is not a size. Supply a size such as "1MB" or "10GiB".`),
      );
    }
  });

  it('throws at the call for a min above max', () => {
    expect(faultOf(() => bytes({ max: '1MB', min: '10GiB' }))).toEqual(
      declarationFault('bytes() min 10GiB is above max 1MB. Supply a min at or below max.'),
    );
    expect(faultOf(() => bytes({ max: '1000kB', min: '1MB' }))).toBeUndefined();
  });
});

describe('the published schema', () => {
  const number = String.raw`(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)`;
  const unit = '(?:KiB|MiB|GiB|TiB|PiB|Ki|Mi|Gi|Ti|Pi|[kK]B|MB|GB|TB|PB|B)';
  const pattern = String.raw`^\s*${number}\s*${unit}?\s*$`;

  it('is a pattern for the grammar and refuses invalid sizes', () => {
    const schema = { $schema: dialect, pattern, type: 'string' };
    expect(published(bytes())).toEqual(schema);
    expect(published(bytes({ max: '10GiB', min: '1MB' }))).toEqual(schema);
    for (const token of ['', '10M', '1kiB', '1mb', '-1', '1GB 500MB', 'abc']) {
      expect(conforms(bytes(), token)).toBe(false);
    }
  });
});
