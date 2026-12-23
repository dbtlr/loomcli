/*
 * The text a change leaves in a JSON file the operator owns
 * (docs/core/installation-record.md#installed-files, JSON entries, The text). Each case spells the
 * whole file before and after, so a byte outside the changed array that moves fails it.
 */
import { describe, expect, it, test } from 'vite-plus/test';

import {
  appendItem,
  equalJson,
  holdsItem,
  removeItems,
  replaceItems,
} from '../src/installation/json-text.js';

const pointer = ['hooks', 'Stop'];
const entry = { hooks: [{ command: 'notes x' }] };

describe('adding an item', () => {
  it('the new item follows the last one after a comma and a line break, indented as the file is', () => {
    expect(
      appendItem(
        '{\n    "hooks": {\n        "Stop": [\n            1\n        ]\n    }\n}',
        pointer,
        { value: entry },
      ),
    ).toBe(
      '{\n    "hooks": {\n        "Stop": [\n            1,\n            {\n                "hooks": [\n                    {\n                        "command": "notes x"\n                    }\n                ]\n            }\n        ]\n    }\n}',
    );
  });

  it('a file indented by tabs, or by more than ten spaces, keeps its indentation', () => {
    for (const indent of ['\t', ' '.repeat(12)]) {
      expect(appendItem(`{\n${indent}"hooks": {"Stop": [1]}\n}\n`, pointer, { value: [2] })).toBe(
        `{\n${indent}"hooks": {"Stop": [1,\n${indent.repeat(3)}[\n${indent.repeat(4)}2\n${indent.repeat(3)}]]}\n}\n`,
      );
    }
  });

  it('a file on one line takes two spaces and a line feed, and its other bytes stay', () => {
    expect(appendItem('{"hooks":{"Stop":[{"one":1.0}],"x":"é"}}', pointer, { value: 2 })).toBe(
      '{"hooks":{"Stop":[{"one":1.0},\n      2],"x":"é"}}',
    );
  });

  it('an empty array puts its brackets on lines of their own', () => {
    expect(appendItem('{\n  "hooks": {\n    "Stop": [ ]\n  }\n}\n', pointer, { value: 2 })).toBe(
      '{\n  "hooks": {\n    "Stop": [\n      2\n    ]\n  }\n}\n',
    );
  });

  it('a missing member is created last in its object, with each member under it', () => {
    expect(appendItem('{\n  "model": "x"\n}\n', pointer, { value: 2 })).toBe(
      '{\n  "model": "x",\n  "hooks": {\n    "Stop": [\n      2\n    ]\n  }\n}\n',
    );
    expect(appendItem('{\n  "hooks": {\n    "Other": []\n  }\n}\n', pointer, { value: 2 })).toBe(
      '{\n  "hooks": {\n    "Other": [],\n    "Stop": [\n      2\n    ]\n  }\n}\n',
    );
  });

  it('an empty object puts its braces on lines of their own', () => {
    expect(appendItem('{}\n', pointer, { value: 2 })).toBe(
      '{\n  "hooks": {\n    "Stop": [\n      2\n    ]\n  }\n}\n',
    );
    expect(appendItem('{\n  "hooks": {}\n}\n', pointer, { value: 2 })).toBe(
      '{\n  "hooks": {\n    "Stop": [\n      2\n    ]\n  }\n}\n',
    );
  });

  it('its lines end with the first line break of the file', () => {
    expect(appendItem('{\r\n  "hooks": {}\r\n}', pointer, { value: 2 })).toBe(
      '{\r\n  "hooks": {\r\n    "Stop": [\r\n      2\r\n    ]\r\n  }\r\n}',
    );
  });

  it('a repeated member is read at its last place, as a parser reads it', () => {
    expect(appendItem('{"hooks":{"Stop":[1],"Stop":[2]}}', pointer, { value: 3 })).toBe(
      '{"hooks":{"Stop":[1],"Stop":[2,\n      3]}}',
    );
  });
});

describe('replacing and removing items', () => {
  const file =
    '{\n  "hooks": {\n    "Stop": [\n      1,\n      {"two":2, "one":1},\n      3\n    ]\n  }\n}\n';

  it('each item equal to the recorded value is replaced where it stands', () => {
    expect(replaceItems(file, pointer, { prior: { one: 1, two: 2 }, value: 9 })).toBe(
      '{\n  "hooks": {\n    "Stop": [\n      1,\n      9,\n      3\n    ]\n  }\n}\n',
    );
    expect(replaceItems('{"hooks":{"Stop":[1,2,1]}}', pointer, { prior: 1, value: 7 })).toBe(
      '{"hooks":{"Stop":[7,2,7]}}',
    );
  });

  it.each([
    ['the first item', 1, '{"two":2, "one":1},\n      3\n    ]'],
    ['an item between two', { one: 1, two: 2 }, '1,\n      3\n    ]'],
    ['the last item', 3, '1,\n      {"two":2, "one":1}\n    ]'],
  ])('removing %s takes its comma and the space beside it', (_case, value, rest) => {
    expect(removeItems(file, pointer, value)).toBe(
      `{\n  "hooks": {\n    "Stop": [\n      ${rest}\n  }\n}\n`,
    );
  });

  it('an array left with no item reads [], and every member stays', () => {
    expect(
      removeItems('{\n  "hooks": {\n    "Stop": [\n      1,\n      1\n    ]\n  }\n}\n', pointer, 1),
    ).toBe('{\n  "hooks": {\n    "Stop": []\n  }\n}\n');
  });

  it('an item added after others and then removed gives the file back byte for byte', () => {
    expect(removeItems(appendItem(file, pointer, { value: entry }), pointer, entry)).toBe(file);
  });
});

test('values are equal by members in any order, items in order, and numbers by value', () => {
  expect(
    equalJson(
      { one: [1, { two: null }], zed: 'x' },
      JSON.parse('{"zed":"x","one":[1.0,{"two":null}]}'),
    ),
  ).toBe(true);
  expect(equalJson([1, 2], [2, 1])).toBe(false);
  expect(equalJson({ one: 1 }, { one: 1, two: 2 })).toBe(false);
  expect(equalJson({ one: 1, two: 2 }, { one: 1, zed: 2 })).toBe(false);
  expect(equalJson([], {})).toBe(false);
  expect(equalJson({ 0: 1 }, [1])).toBe(false);
  expect(equalJson('1', 1)).toBe(false);
});

test('a file holds an item only in the array at the pointer', () => {
  const text = '{"hooks":{"Stop":[{"one":1}],"Start":[2]}}';
  expect(holdsItem(text, pointer, { one: 1 })).toBe(true);
  expect(holdsItem(text, pointer, 2)).toBe(false);
  expect(holdsItem(text, ['hooks', 'Missing'], 2)).toBe(false);
});
