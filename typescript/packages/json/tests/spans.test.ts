import { expect, test } from 'vite-plus/test';

import { childrenAt } from '../src/index.js';

/** The text of each child, and each member's name. */
function read(text: string, start = 0) {
  const found = childrenAt(text, start);
  return (
    found && {
      children: found.children.map((child) => ({
        ...('name' in child ? { name: child.name } : {}),
        text: text.slice(child.start, child.end),
        value: text.slice(child.value, child.end),
      })),
      kind: found.kind,
      text: text.slice(found.start, found.end),
    }
  );
}

test('an array answers the span of each item, containers and brackets in strings included', () => {
  expect(read(' [ 1,\n {"a": [2, "]"]} , "x,y" ] ')).toEqual({
    children: [
      { text: '1', value: '1' },
      { text: '{"a": [2, "]"]}', value: '{"a": [2, "]"]}' },
      { text: '"x,y"', value: '"x,y"' },
    ],
    kind: 'array',
    text: '[ 1,\n {"a": [2, "]"]} , "x,y" ]',
  });
});

test('an object answers each member by its decoded name, a repeated name included', () => {
  expect(read(String.raw`{"a" : {"b": 1}, "\u0061": [ ]}`)).toEqual({
    children: [
      { name: 'a', text: '"a" : {"b": 1}', value: '{"b": 1}' },
      { name: 'a', text: String.raw`"\u0061": [ ]`, value: '[ ]' },
    ],
    kind: 'object',
    text: String.raw`{"a" : {"b": 1}, "\u0061": [ ]}`,
  });
});

test('a container is read at the offset given, and an empty one has no child', () => {
  const text = '{"a": [ ]}';
  expect(read(text, 6)).toEqual({ children: [], kind: 'array', text: '[ ]' });
  expect(read('{\n}')).toEqual({ children: [], kind: 'object', text: '{\n}' });
});

test('a value that is not a container has no children', () => {
  expect(childrenAt('"[1]"', 0)).toBeUndefined();
  expect(childrenAt('12', 0)).toBeUndefined();
});
