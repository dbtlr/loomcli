// Acceptance plan: see packages/validators/tests/catalog.test.ts.

import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@loomcli/core';
import { describe, expect, it } from 'vite-plus/test';

import { integer, number, port } from '../src/index.js';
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

type NumberValidator = StandardSchemaV1<string, number> & StandardJSONSchemaV1<string, number>;

/** What one accepted token reads as, whether that number satisfies the schema, and whether it is `-0`. */
async function acceptance(validator: NumberValidator, token: string) {
  const result = await verdict(validator, token);
  const value = result.issues === undefined ? result.value : undefined;
  return {
    conforms: value !== undefined && conforms(validator, value),
    negativeZero: Object.is(value, -0),
    value,
  };
}

describe('integer', () => {
  it('accepts valid integers within bounds and rejects invalid or out-of-range inputs', async () => {
    const accepted: [NumberValidator, string, number][] = [
      [integer(), '0', 0],
      [integer(), '42', 42],
      [integer(), '-5', -5],
      [integer(), '-0', 0],
      [integer(), '9007199254740991', Number.MAX_SAFE_INTEGER],
      [integer(), '-9007199254740991', Number.MIN_SAFE_INTEGER],
      [integer({ max: 10, min: 1 }), '1', 1],
      [integer({ max: 10, min: 1 }), '10', 10],
    ];
    for (const [validator, token, value] of accepted) {
      await expect(acceptance(validator, token)).resolves.toEqual({
        conforms: true,
        negativeZero: false,
        value,
      });
    }
    for (const token of ['abc', '', ' 1', '+1', '3.0', '1e3', '0x10', '9007199254740992']) {
      await expect(rejection(integer(), token)).resolves.toEqual(
        rejectedWith('Expected a whole number.'),
      );
    }
    await expect(rejection(integer({ max: 9, min: 2 }), '1')).resolves.toEqual(
      rejectedWith('Expected a whole number from 2 through 9.'),
    );
    await expect(rejection(integer({ min: 1 }), '0')).resolves.toEqual(
      rejectedWith('Expected a whole number of at least 1.'),
    );
    await expect(rejection(integer({ max: 10 }), '11')).resolves.toEqual(
      rejectedWith('Expected a whole number of at most 10.'),
    );
  });

  it('publishes the type and each bound and checks bound declarations', () => {
    expect(published(integer())).toEqual({ $schema: dialect, type: 'integer' });
    expect(published(integer({ max: 10, min: 1 }))).toEqual({
      $schema: dialect,
      maximum: 10,
      minimum: 1,
      type: 'integer',
    });
    expect(
      faultOf(() => Reflect.apply(integer, undefined, [{ max: Number.POSITIVE_INFINITY }])),
    ).toEqual(declarationFault('integer() max is not a finite number. Supply a finite number.'));
    expect(faultOf(() => Reflect.apply(integer, undefined, [{ max: 1, min: 5 }]))).toEqual(
      declarationFault('integer() min 5 is above max 1. Supply a min at or below max.'),
    );
  });
});

describe('number', () => {
  it('accepts finite numbers within bounds and rejects invalid or out-of-range inputs', async () => {
    const accepted: [NumberValidator, string, number][] = [
      [number(), '1', 1],
      [number(), '-2.5', -2.5],
      [number(), '1e-3', 0.001],
      [number(), '-0.0', 0],
      [number(), '1.7976931348623157e308', Number.MAX_VALUE],
      [number({ max: 1, min: 0 }), '0.5', 0.5],
    ];
    for (const [validator, token, value] of accepted) {
      await expect(acceptance(validator, token)).resolves.toEqual({
        conforms: true,
        negativeZero: false,
        value,
      });
    }
    for (const token of ['.5', '5.', 'Infinity', 'NaN', ' 1', '+1', '', '1e999']) {
      await expect(rejection(number(), token)).resolves.toEqual(rejectedWith('Expected a number.'));
    }
    await expect(rejection(number({ max: 1, min: 0 }), '2')).resolves.toEqual(
      rejectedWith('Expected a number from 0 through 1.'),
    );
    await expect(rejection(number({ min: 0 }), '-3')).resolves.toEqual(
      rejectedWith('Expected a number of at least 0.'),
    );
    await expect(rejection(number({ max: 1 }), '2')).resolves.toEqual(
      rejectedWith('Expected a number of at most 1.'),
    );
  });

  it('publishes the type and each bound and checks bound declarations', () => {
    expect(published(number())).toEqual({ $schema: dialect, type: 'number' });
    expect(published(number({ max: 1, min: 0 }))).toEqual({
      $schema: dialect,
      maximum: 1,
      minimum: 0,
      type: 'number',
    });
    expect(faultOf(() => Reflect.apply(number, undefined, [{ min: Number.NaN }]))).toEqual(
      declarationFault('number() min is not a finite number. Supply a finite number.'),
    );
    expect(faultOf(() => Reflect.apply(number, undefined, [{ max: 0, min: 1 }]))).toEqual(
      declarationFault('number() min 1 is above max 0. Supply a min at or below max.'),
    );
  });
});

describe('port', () => {
  it('accepts ports 1-65535, rejects out-of-range inputs, and publishes the range', async () => {
    for (const [token, value] of [
      ['1', 1],
      ['8080', 8080],
      ['65535', 65_535],
    ] as const) {
      await expect(acceptance(port(), token)).resolves.toEqual({
        conforms: true,
        negativeZero: false,
        value,
      });
    }
    for (const token of ['0', '65536', '-1', 'abc', '']) {
      await expect(rejection(port(), token)).resolves.toEqual(
        rejectedWith('Expected a port number from 1 through 65535.'),
      );
    }
    expect(published(port())).toEqual({
      $schema: dialect,
      maximum: 65_535,
      minimum: 1,
      type: 'integer',
    });
  });
});
