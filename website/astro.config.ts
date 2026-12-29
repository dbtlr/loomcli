import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

import { wholeCodeWords } from './src/code-words.ts';
import wrangler from './wrangler.json' with { type: 'json' };

// The production domain has one setting, the custom domain in wrangler.json. Without it Astro skips
// the sitemap and warns, and the pages name no canonical address.
const routes: { pattern: string }[] = wrangler.routes;
const domain = routes[0]?.pattern;

export default defineConfig({
  ...(domain === undefined ? {} : { site: `https://${domain}` }),
  integrations: [
    starlight({
      customCss: ['./src/styles/docs.css'],
      favicon: '/favicon.svg',
      logo: { alt: '', src: '../brand/app.svg' },
      sidebar: [
        'getting-started',
        {
          items: ['guides/start-a-new-tool', 'guides/move-one-command', 'guides/add-json-output'],
          label: 'Guides',
        },
        {
          items: ['cookbook/migrate-one-command', 'cookbook/keep-a-script-working'],
          label: 'Cookbook',
        },
        { items: ['plugins/format'], label: 'Plugins' },
      ],
      title: 'Loom',
    }),
    wholeCodeWords(),
  ],
  // The pages read the logo and icon from the repository's brand/ directory.
  vite: {
    server: { fs: { allow: ['.', '../brand'] } },
    // Vite must load the fonts' license files itself. Node cannot import them in development.
    ssr: { noExternal: [/^@fontsource-variable\//] },
  },
});
