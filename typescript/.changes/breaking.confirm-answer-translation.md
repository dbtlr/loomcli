- Change the answered line of a confirm question to translate only the answer the question gave. Under a phrasebook, `answeredLine` printed the translation for any data whose `kind` is `confirm` and whose `answer` is `yes` or `no`. It now prints that word as written for data an application draws itself, and for a copy of a question's data that a replacement passes to `answeredLine.render`. See [Translated text in a view's data](../docs/core/localization.md#translated-text-in-a-views-data).

### Migration

**Affected surface.** No compile error: the text changes at run time. The surface is an application whose phrasebook for `@loomcli/prompts` holds `yesAnswer` or `noAnswer`, and that either replaces `answeredLine` and passes a spread or other copy of the data to `answeredLine.render`, or draws its own `{ kind: 'confirm', answer: 'yes' }` or `'no'` through `answeredLine`. English output is unchanged.

**Why.** The translation now comes from the phrase kept beside the question's data, which `localizedText` reads, and no longer from matching the words `yes` and `no`. A copy of the data does not keep the phrase of a string.

**Before and after.**

Before, a replacement passed a copy, and Loom's view translated its answer:

```ts
import { override } from '@loomcli/core';
import { answeredLine } from '@loomcli/prompts/views';

export const setupLine = override(answeredLine, {
  render: (data, context) =>
    answeredLine.render({ ...data, message: `[setup] ${data.message}` }, context),
});
```

After, the copy holds the translated answer:

```ts
import { localizedText, override } from '@loomcli/core';
import { answeredLine } from '@loomcli/prompts/views';

export const setupLine = override(answeredLine, {
  render: (data, context) =>
    answeredLine.render(
      {
        ...data,
        answer: localizedText(data, 'answer', context),
        message: `[setup] ${data.message}`,
      },
      context,
    ),
});
```

Before, an application drew a line of its own:

```ts
await context.out.draw({ answer: 'yes', kind: 'confirm', message: 'Sure?' }, answeredLine);
```

After, it makes the data from a phrase of its own, where `say` is the maker `phrases()` gives for the application's message module:

```ts
await context.out.draw(
  phrasedData({ answer: say('yes'), kind: 'confirm' as const, message: 'Sure?' }),
  answeredLine,
);
```

**Steps.**

1. Find each replacement of `answeredLine` that calls `answeredLine.render` with a copy of its data, and set `answer` in the copy to `localizedText(data, 'answer', context)`.
2. Find each confirm line the application draws itself. Give `answer` the word to show, or make the data with `phrasedData` and a phrase of the application's own, and add that phrase's translation to a phrasebook for the application.

**Validation.** Run the application under `mockProcess({ locale: 'de-DE' })`, or the language of your phrasebook, with the phrasebook installed. Answer a confirm question, and check that each answered line prints the translated word.
