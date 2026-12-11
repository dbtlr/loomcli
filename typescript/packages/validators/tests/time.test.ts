// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import { describe, expect, it } from 'vite-plus/test';

import { time } from '../src/index.js';
import { conforms, declarationFault, faultOf, published, verdict } from './support.js';

const dialect = 'https://json-schema.org/draft/2020-12/schema';

const sentence = 'Expected a time of day, such as 09:30 or 17:45:30.';

/** The messages a rejected token earns. The sentence's own examples may contain a short token. */
async function messagesOf(validator: Parameters<typeof verdict>[0], token: string) {
  const result = await verdict(validator, token);
  return result.issues?.map((issue) => issue.message);
}

describe('a time of day in the default grammar', () => {
  it('parses valid times and rejects invalid ones', async () => {
    for (const [token, value] of [
      ['00:00', 0],
      ['09:30', 34_200_000],
      ['17:45:30', 63_930_000],
      ['23:59:59.5', 86_399_500],
      ['23:59:59.9999', 86_399_999],
    ] as const) {
      await expect(verdict(time(), token)).resolves.toEqual({ value });
      expect(conforms(time(), token)).toBe(true);
    }
    for (const token of [
      '',
      '9:30',
      '24:00',
      '23:60',
      '23:59:60',
      '09:30Z',
      '09:30.5',
      '9:30pm',
      'noon',
    ]) {
      await expect(messagesOf(time(), token)).resolves.toEqual([sentence]);
    }
  });

  it('publishes the default grammar whole as a pattern, never format time', () => {
    expect(published(time())).toEqual({
      $schema: dialect,
      pattern: String.raw`^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]+)?)?$`,
      type: 'string',
    });
  });
});

describe('bounds in the default grammar', () => {
  it('enforces min and max bounds and rejects invalid bound declarations', async () => {
    for (const [bounds, token, value] of [
      [{ max: '17:00', min: '09:00' }, '09:00', 32_400_000],
      [{ max: '17:00', min: '09:00' }, '17:00', 61_200_000],
      [{ min: '09:00' }, '23:59:59.999', 86_399_999],
      [{ max: '17:00' }, '00:00', 0],
    ] as const) {
      await expect(verdict(time(bounds), token)).resolves.toEqual({ value });
    }
    for (const [bounds, token, message] of [
      [{ max: '17:00', min: '09:00' }, '08:59:59.999', 'Expected a time from 09:00 through 17:00.'],
      [{ max: '17:00', min: '09:00' }, '17:00:00.001', 'Expected a time from 09:00 through 17:00.'],
      [{ min: '09:00' }, '08:00', 'Expected a time of at least 09:00.'],
      [{ max: '17:00' }, '18:00', 'Expected a time of at most 17:00.'],
      [{ min: '09:00:00.50' }, '09:00', 'Expected a time of at least 09:00:00.5.'],
    ] as const) {
      await expect(messagesOf(time(bounds), token)).resolves.toEqual([message]);
    }
    for (const [name, bound] of [
      ['min', '9:00'],
      ['max', '24:00'],
      ['min', '09:00Z'],
    ] as const) {
      expect(faultOf(() => time({ [name]: bound }))).toEqual(
        declarationFault(
          `time() ${name} is not a time of day. Supply a time of day such as "09:00" or "17:30".`,
        ),
      );
    }
    expect(faultOf(() => time({ max: '09:00', min: '17:00:30' }))).toEqual(
      declarationFault('time() min 17:00:30 is above max 09:00. Supply a min at or below max.'),
    );
    expect(faultOf(() => time({ max: '09:00', min: '09:00' }))).toBeUndefined();
    expect(published(time({ max: '17:00', min: '09:00' }))).toEqual(published(time()));
  });
});

describe('time layouts', () => {
  const twelveHour = ['%I:%M%p'] as const;
  const twelveHourSentence = 'Expected a time of day as hh:mm or hh:mmAM, such as 09:30.';

  it('parses and rejects custom time layouts', async () => {
    for (const [layouts, token, value] of [
      [twelveHour, '9:30pm', 77_400_000],
      [twelveHour, '12:00AM', 0],
      [twelveHour, '12:00PM', 43_200_000],
      [twelveHour, '09:30', 34_200_000],
      [['%I:%M:%S %p'], '11:59:59 PM', 86_399_000],
      [['%H%M'], '0930', 34_200_000],
      [['%H.%M.%S'], '9.30.15', 34_215_000],
    ] as const) {
      await expect(verdict(time({ layouts }), token)).resolves.toEqual({ value });
      expect(conforms(time({ layouts }), token)).toBe(true);
    }
    for (const token of ['13:00PM', '0:30AM', '9:30', '9:60pm', '9:30 pm']) {
      await expect(messagesOf(time({ layouts: twelveHour }), token)).resolves.toEqual([
        twelveHourSentence,
      ]);
    }
    await expect(messagesOf(time({ layouts: ['%I:%M%p', '%H.%M'] }), 'nope')).resolves.toEqual([
      'Expected a time of day as hh:mm, hh:mmAM, or hh.mm, such as 09:30.',
    ]);
  });

  it('answers the bounds sentence alone, whatever the layouts, and bounds a layout reading', async () => {
    const office = time({ layouts: twelveHour, max: '17:00', min: '09:00' });
    await expect(verdict(office, '9:00am')).resolves.toEqual({ value: 32_400_000 });
    await expect(verdict(office, '5:00PM')).resolves.toEqual({ value: 61_200_000 });
    await expect(messagesOf(office, '8:59am')).resolves.toEqual([
      'Expected a time from 09:00 through 17:00.',
    ]);
    await expect(
      messagesOf(time({ layouts: twelveHour, max: '17:00' }), '6:00pm'),
    ).resolves.toEqual(['Expected a time of at most 17:00.']);
  });

  it('publishes the default pattern, then a pattern for each layout', () => {
    expect(published(time({ layouts: ['%I:%M%p', '%H%M%S', '%H.%M'] }))).toEqual({
      $schema: dialect,
      anyOf: [
        { pattern: String.raw`^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]+)?)?$` },
        { pattern: '^[0-9]{1,2}:[0-9]{1,2}[AaPp][Mm]$' },
        { pattern: '^[0-9]{2}[0-9]{2}[0-9]{1,2}$' },
        { pattern: String.raw`^[0-9]{1,2}\.[0-9]{1,2}$` },
      ],
      type: 'string',
    });
  });
});
