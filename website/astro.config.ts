import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';

export default defineConfig({
  integrations: [
    starlight({
      customCss: ['./src/styles/docs.css'],
      favicon: '/favicon.svg',
      logo: { alt: '', src: '../brand/app.svg' },
      sidebar: [
        'getting-started',
        { items: ['guides/add-json-output'], label: 'Guides' },
        { items: ['cookbook/keep-a-script-working'], label: 'Cookbook' },
        { items: ['plugins/format'], label: 'Plugins' },
      ],
      title: 'Loom',
    }),
  ],
  // The pages read the logo and icon from the repository's brand/ directory.
  vite: {
    server: { fs: { allow: ['.', '../brand'] } },
    // Vite must load the fonts' license files itself. Node cannot import them in development.
    ssr: { noExternal: [/^@fontsource-variable\//] },
  },
});
