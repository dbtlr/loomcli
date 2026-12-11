// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import { describe, expect, it } from 'vite-plus/test';

import { duration } from '../src/index.js';
import { conforms, declarationFault, faultOf, published, verdict } from './support.js';

const dialect = 'https://json-schema.org/draft/2020-12/schema';

const sentence = 'Expected a duration, such as 90s, 2h30m, or 1.5h.';

const capitalMSentence = 'Expected a duration; write minutes as m or min, because M is ambiguous.';

/** The messages a rejected token earns. The sentence's own examples may contain a short token. */
async function messagesOf(validator: Parameters<typeof verdict>[0], token: string) {
  const result = await verdict(validator, token);
  return result.issues?.map((issue) => issue.message);
}

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;
const week = 7 * day;

describe('a duration token', () => {
  it('parses standard, fractional, compound, and systemd duration forms', async () => {
    const cases: [string, number][] = [
      ['90s', 90 * second],
      ['2h30m', 2 * hour + 30 * minute],
      ['1.5h', 1.5 * hour],
      ['1w2d3h4m5s6ms', week + 2 * day + 3 * hour + 4 * minute + 5 * second + 6],
      ['0', 0],
      ['30', 30 * second],
      ['.5s', 500],
      ['250msec', 250],
      ['2 seconds', 2 * second],
      ['4 minutes', 4 * minute],
      ['1 hour 30 min', hour + 30 * minute],
      ['3 days', 3 * day],
      ['2 weeks', 2 * week],
      ['  1 hour 30 min  ', hour + 30 * minute],
    ];
    for (const [token, milliseconds] of cases) {
      await expect(verdict(duration(), token)).resolves.toEqual({ value: milliseconds });
      expect(conforms(duration(), token)).toBe(true);
    }
  });
});

describe('a capital M', () => {
  it('rejects capital M as ambiguous and non-ambiguous M tokens as ordinary failures', async () => {
    for (const token of ['5M', '1h 5M', '2h30M']) {
      await expect(messagesOf(duration(), token)).resolves.toEqual([capitalMSentence]);
      await expect(messagesOf(duration({ max: '1h', min: '1s' }), token)).resolves.toEqual([
        capitalMSentence,
      ]);
    }
    for (const token of ['M', '5Ms', '5Month']) {
      await expect(messagesOf(duration(), token)).resolves.toEqual([sentence]);
    }
  });
});

describe('a token that is not a duration', () => {
  it('rejects invalid duration tokens with one sentence', async () => {
    for (const token of [
      '',
      '-1s',
      '+1s',
      '1h30',
      '1h, 30m',
      '1 month',
      '1 year',
      '1H',
      'abc',
      '1e3s',
      'PT1H',
      '1ns',
      '9999999999999999999w',
    ]) {
      await expect(messagesOf(duration(), token)).resolves.toEqual([sentence]);
    }
  });
});

describe('the min and max settings', () => {
  it('accepts both bounds themselves and what lies between', async () => {
    const validator = duration({ max: '24h', min: '30' });
    await expect(verdict(validator, '30')).resolves.toEqual({ value: 30 * second });
    await expect(verdict(validator, '30s')).resolves.toEqual({ value: 30 * second });
    await expect(verdict(validator, '1h')).resolves.toEqual({ value: hour });
    await expect(verdict(validator, '24h')).resolves.toEqual({ value: day });
    await expect(verdict(validator, '1d')).resolves.toEqual({ value: day });
  });

  it('reads a bound written in the long forms', async () => {
    const validator = duration({ max: '1 day', min: '30 seconds' });
    await expect(verdict(validator, '30s')).resolves.toEqual({ value: 30 * second });
    await expect(verdict(validator, '24 hours')).resolves.toEqual({ value: day });
    const range = ['Expected a duration from 30s through 1d.'];
    await expect(messagesOf(validator, '29 sec')).resolves.toEqual(range);
    await expect(messagesOf(validator, '1 day 1 ms')).resolves.toEqual(range);
    await expect(verdict(duration({ max: '1 hour 30 min' }), '90m')).resolves.toEqual({
      value: 90 * minute,
    });
  });

  it('rejects a duration outside the bounds with the range sentence', async () => {
    const validator = duration({ max: '24h', min: '30' });
    const range = ['Expected a duration from 30s through 1d.'];
    await expect(messagesOf(validator, '29s')).resolves.toEqual(range);
    await expect(messagesOf(validator, '29999ms')).resolves.toEqual(range);
    await expect(messagesOf(validator, '24h1ms')).resolves.toEqual(range);
    await expect(messagesOf(validator, '25h')).resolves.toEqual(range);
    await expect(messagesOf(validator, 'abc')).resolves.toEqual(range);
  });

  it('states a lone lower bound and a lone upper bound in their own sentences', async () => {
    await expect(messagesOf(duration({ min: '1h30m' }), '1h')).resolves.toEqual([
      'Expected a duration of at least 1h30m.',
    ]);
    await expect(messagesOf(duration({ max: '250ms' }), '1s')).resolves.toEqual([
      'Expected a duration of at most 250ms.',
    ]);
    await expect(verdict(duration({ min: '0' }), '0')).resolves.toEqual({ value: 0 });
  });

  it('reads a bound in the operator grammar, units in any order', async () => {
    const validator = duration({ min: '30m2h' });
    await expect(verdict(validator, '2h30m')).resolves.toEqual({ value: 2 * hour + 30 * minute });
    await expect(verdict(validator, '2h29m')).resolves.toHaveProperty('issues');
  });

  it('throws at the call for invalid min or max bounds', () => {
    for (const [bound, name] of [
      ['abc', 'min'],
      ['-1s', 'min'],
      ['5M', 'min'],
      ['1 month', 'max'],
      ['1h30', 'max'],
    ] as const) {
      expect(faultOf(() => duration({ [name]: bound }))).toEqual(
        declarationFault(
          `duration() ${name} is not a duration. Supply a duration such as "30s" or "2h30m".`,
        ),
      );
    }
  });

  it('throws at the call for a min above max', () => {
    expect(faultOf(() => duration({ max: '30s', min: '1h' }))).toEqual(
      declarationFault('duration() min 1h is above max 30s. Supply a min at or below max.'),
    );
    expect(faultOf(() => duration({ max: '1h', min: '1h' }))).toBeUndefined();
  });
});

describe('the published schema', () => {
  const number = String.raw`(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)`;
  const unit =
    '(?:minutes|seconds|minute|second|hours|weeks|days|hour|msec|week|day|min|sec|hr|ms|d|h|m|s|w)';
  const pattern = String.raw`^\s*${number}(?:\s*${unit}(?:\s*${number}\s*${unit})*)?\s*$`;

  it('is a pattern for the grammar, with or without bounds', () => {
    const schema = { $schema: dialect, pattern, type: 'string' };
    expect(published(duration())).toEqual(schema);
    expect(published(duration({ max: '24h', min: '30' }))).toEqual(schema);
  });

  it('admits valid durations and refuses invalid ones', () => {
    for (const token of ['30', '.5', '90s', '1w2d3h4m5s6ms', '1 hour 30 min', ' 2 weeks ']) {
      expect(conforms(duration(), token)).toBe(true);
    }
    for (const token of ['', '-1s', '1H', '1h30', '1 month', '5M', '1h and 30m']) {
      expect(conforms(duration(), token)).toBe(false);
    }
  });
});
