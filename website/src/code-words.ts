import type { AstroIntegration } from 'astro';

/** Longer words may break at a hyphen, so that a path still fits a phone. */
const LONGEST_WHOLE_WORD = 28;

/** Splits code at its spaces, and marks the words that must not break at a hyphen. */
export function codeWords(code: string) {
  return code.split(/( )/u).map((word) => ({
    isWhole: word.includes('-') && word.length <= LONGEST_WHOLE_WORD,
    word,
  }));
}

interface Text {
  type: 'text';
  value: string;
}

interface Element {
  type: 'element';
  tagName: string;
  properties: Record<string, unknown>;
  children: (Element | Text)[];
}

/** Keeps names and options such as `--limit` on one line in the inline code of a page. */
const plugin = {
  element: {
    filter: ['code'],
    visit(node: Element): Element | undefined {
      const [text, ...rest] = node.children;
      if (text?.type !== 'text' || rest.length > 0 || text.value.includes('\n')) {
        return undefined;
      }
      const children = codeWords(text.value).map(({ isWhole, word }): Element | Text => {
        const value: Text = { type: 'text', value: word };
        return isWhole
          ? {
              children: [value],
              properties: { className: ['whole'] },
              tagName: 'span',
              type: 'element',
            }
          : value;
      });
      return { ...node, children };
    },
  },
  name: 'loom-code-words',
};

/** Adds the plugin to the Markdown processor Astro configured, as Starlight's highlighter does. */
export function wholeCodeWords(): AstroIntegration {
  return {
    hooks: {
      'astro:config:setup': ({ config }) => {
        const { options } = config.markdown.processor as { options?: { hastPlugins?: unknown[] } };
        if (!Array.isArray(options?.hastPlugins)) {
          throw new TypeError(
            'Astro’s Markdown processor takes no hastPlugins. Update src/code-words.ts.',
          );
        }
        options.hastPlugins.push(plugin);
      },
    },
    name: 'loom-code-words',
  };
}
