// Acceptance plan: see packages/plugins/tests/mcp.test.ts.
import { describe, expect, it } from 'vite-plus/test';

import { resultOf } from './mcp-helpers.js';

describe('a completed call', () => {
  it('runs the Command by name with arguments and options split, and answers its output as text', async () => {
    await expect(
      resultOf('calls', 'echo', { file: 'doc.json', loud: true, times: 3, word: 'hi' }),
    ).resolves.toEqual({
      content: [
        {
          text: '{"args":{"word":"hi"},"file":"doc.json","loud":true,"times":"3"}\n',
          type: 'text',
        },
      ],
      isError: false,
    });
  });

  it('a call supplies a tuple for an arity option, one occurrence each', async () => {
    await expect(
      resultOf('calls', 'draw', {
        point: [
          ['3', '4'],
          [5, 6],
        ],
      }),
    ).resolves.toEqual({
      content: [{ text: '[["3","4"],["5","6"]]\n', type: 'text' }],
      isError: false,
    });
  });

  it('a Command that names a mapped JSON view for MCP answers that view as structured content', async () => {
    await expect(resultOf('calls', 'members')).resolves.toEqual({
      content: [{ text: '[\n  "a",\n  "b"\n]\n', type: 'text' }],
      isError: false,
      structuredContent: ['a', 'b'],
    });
  });

  it('a Command that names a text piped view answers text alone although it declares a JSON view', async () => {
    await expect(resultOf('piped', 'chosen')).resolves.toEqual({
      content: [{ text: 'a\n', type: 'text' }],
      isError: false,
    });
  });

  it('a Command whose piped view is JSON answers its text and as structured content', async () => {
    await expect(resultOf('piped', 'wired')).resolves.toEqual({
      content: [{ text: '{\n  "key": "a"\n}\n', type: 'text' }],
      isError: false,
      structuredContent: { key: 'a' },
    });
  });

  it('mcpCommand view json on a Command whose piped view is text answers structured content', async () => {
    await expect(resultOf('piped', 'named')).resolves.toEqual({
      content: [{ text: '{\n  "key": "a"\n}\n', type: 'text' }],
      isError: false,
      structuredContent: { key: 'a' },
    });
  });

  it('mcpCommand naming a text view on a JSON-piped Command answers text alone', async () => {
    await expect(resultOf('piped', 'tabled')).resolves.toEqual({
      content: [{ text: 'a\n', type: 'text' }],
      isError: false,
    });
  });

  it('a Command with no application/json piped view renders its piped view', async () => {
    await expect(resultOf('piped', 'unjsoned')).resolves.toEqual({
      content: [{ text: '{"key":"a"}\n', type: 'text' }],
      isError: false,
    });
  });

  it('a jsonl view stays text', async () => {
    await expect(resultOf('calls', 'lines')).resolves.toEqual({
      content: [{ text: '1\n2\n', type: 'text' }],
      isError: false,
    });
  });

  it('a view whose application/json text does not parse answers the text alone', async () => {
    await expect(resultOf('calls', 'lies')).resolves.toEqual({
      content: [{ text: 'not json\n', type: 'text' }],
      isError: false,
    });
  });

  it('answers the output, then the messages, as two text items', async () => {
    await expect(resultOf('calls', 'warned')).resolves.toEqual({
      content: [
        { text: 'the value\n', type: 'text' },
        { text: '⚠ a warning\n', type: 'text' },
      ],
      isError: false,
    });
  });

  it('reads no columns and leaves a lane unwrapped, with COLUMNS set', async () => {
    await expect(resultOf('columns', 'measure')).resolves.toEqual({
      content: [
        { text: 'undefined\n', type: 'text' },
        { text: '⚠ a warning long enough to wrap at twenty columns\n', type: 'text' },
      ],
      isError: false,
    });
  });

  it('answers a table and records byte for byte at their natural width, with COLUMNS set', async () => {
    const answer = await resultOf('fitted', 'grid');
    const text = Object(answer)
      .content.map((item: { text: string }) => item.text)
      .join('');
    expect(text).toBe(
      [
        `A${' '.repeat(12)}right`,
        'x y z  hello world',
        'second line',
        'q               zz',
        'second line',
        'key   one',
        'kind  first',
        'second words here',
        '',
        '1 record',
        '',
      ].join('\n'),
    );
  });

  it('a run that writes nothing answers one empty text item', async () => {
    await expect(resultOf('calls', 'quiet')).resolves.toEqual({
      content: [{ text: '', type: 'text' }],
      isError: false,
    });
  });
});

describe('a failed call', () => {
  it("answers the failure's report as text and its form as structured content", async () => {
    await expect(resultOf('calls', 'missing')).resolves.toEqual({
      content: [{ text: 'Nothing is at "x". Read another path.\n', type: 'text' }],
      isError: true,
      structuredContent: {
        exitCode: 65,
        failure: {
          code: 'missing',
          exitCode: 65,
          hints: [],
          message: 'Nothing is at "x". Read another path.',
        },
      },
    });
  });

  it('answers the messages, then any partial output', async () => {
    expect(Object(await resultOf('calls', 'partial')).content).toEqual([
      { text: 'The rest is missing.\n', type: 'text' },
      { text: 'half\n', type: 'text' },
    ]);
  });

  it('a defect reads the generic defect message from a distributed build', async () => {
    await expect(resultOf('calls', 'crash')).resolves.toEqual({
      content: [{ text: 'calls: Something went wrong.\n', type: 'text' }],
      isError: true,
      structuredContent: {
        exitCode: 1,
        failure: { code: 'internal', exitCode: 1, hints: [], message: 'Something went wrong.' },
      },
    });
  });

  it('a failure whose view renders nothing answers one empty text item', async () => {
    await expect(resultOf('calls', 'silent')).resolves.toEqual({
      content: [{ text: '', type: 'text' }],
      isError: true,
      structuredContent: {
        exitCode: 1,
        failure: { code: 'silent', exitCode: 1, hints: [], message: 'Nothing to say.' },
      },
    });
  });

  it('a missing required argument reports by name, with an invalid-input form', async () => {
    await expect(resultOf('calls', 'echo', {})).resolves.toEqual({
      content: [
        {
          text: 'calls: Argument "word" requires a value. Supply a value for "word".\n',
          type: 'text',
        },
      ],
      isError: true,
      structuredContent: {
        exitCode: 2,
        failure: {
          code: 'invalid-input',
          exitCode: 2,
          hints: [],
          message: 'Argument "word" requires a value. Supply a value for "word".',
        },
      },
    });
  });

  it('a value of the wrong shape reaches invoke, which reports it by name', async () => {
    await expect(resultOf('calls', 'echo', { word: { nested: true } })).resolves.toMatchObject({
      content: [{ text: 'calls: Argument "word": Use a string or a number.\n', type: 'text' }],
      isError: true,
      structuredContent: { exitCode: 2, failure: { code: 'invalid-input' } },
    });
  });

  it('a key outside the input schema is a tool execution error, and no run starts', async () => {
    await expect(resultOf('calls', 'echo', { extra: 1, word: 'hi' })).resolves.toEqual({
      content: [
        {
          text: 'Tool "echo" takes no argument "extra". Use a property its input schema lists.',
          type: 'text',
        },
      ],
      isError: true,
    });
  });

  it("a hidden or control option's name is outside the input schema", async () => {
    for (const key of ['internal', 'style', 'trace', 'mode']) {
      await expect(resultOf('listing', 'read', { [key]: true, path: 'a' })).resolves.toEqual({
        content: [
          {
            text: `Tool "read" takes no argument "${key}". Use a property its input schema lists.`,
            type: 'text',
          },
        ],
        isError: true,
      });
    }
  });
});
