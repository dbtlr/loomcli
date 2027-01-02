import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

import { wholeCodeWords } from './src/code-words.ts';
import { groups } from './src/cookbook/tasks.ts';
import { languageIds, languages } from './src/project-language.ts';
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
      // The shared Guides and routing answer render in both languages outside the docs collection.
      markdown: { processedDirs: ['./src/components'] },
      components: {
        PageTitle: './src/components/DocsTitle.astro',
        Search: './src/components/DocsSearch.astro',
        Sidebar: './src/components/DocsSidebar.astro',
        MobileTableOfContents: './src/components/DocsOutline.astro',
        ThemeProvider: './src/components/ThemeProvider.astro',
        ThemeSelect: './src/components/ThemeSelect.astro',
      },
      favicon: '/favicon.svg',
      logo: { alt: '', src: '../brand/app.svg' },
      routeMiddleware: './src/docs-navigation.ts',
      sidebar: languageIds.map((id) => ({
        label: languages[id],
        items: [
          `${id}/getting-started`,
          {
            label: 'Guides',
            items: [
              { label: 'Build with an agent', link: `/${id}/guides/build-with-an-agent/` },
              { label: 'Move one command to Loom', link: `/${id}/guides/move-one-command/` },
              { label: 'Add JSON output', link: `/${id}/guides/add-json-output/` },
            ],
          },
          {
            label: 'Cookbook',
            items: [
              { label: 'All recipes', link: `/${id}/cookbook/` },
              ...groups.map((group) => ({
                label: group.name,
                items: group.tasks.map((task) => ({
                  label: task.title,
                  link: `/${id}/cookbook/${task.slug}/`,
                })),
              })),
            ],
          },
          { label: 'Plugins', items: [`${id}/plugins/format`] },
          {
            label: 'Reference',
            items: [{ label: 'Command routing', link: `/${id}/reference/command-routing/` }],
          },
        ],
      })),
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
