import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

import { languages, pathLanguage } from './project-language.ts';

// Starlight computes adjacent pages before middleware. Discard links that
// would cross from the last page of one language into the next language.
export const onRequest = defineRouteMiddleware(({ locals, url }) => {
  const language = pathLanguage(url.pathname);
  if (!language) return;
  const route = locals.starlightRoute;
  const group = route.sidebar.find((entry) => entry.label === languages[language]);
  if (group?.type !== 'group') throw new Error(`Missing documentation group for ${language}`);
  route.sidebar = group.entries;
  const [, , area, slug] = url.pathname.split('/');
  if (area === 'cookbook' && slug) {
    const cookbook = group.entries.find((entry) => entry.label === 'Cookbook');
    if (cookbook?.type !== 'group') throw new Error('Missing Cookbook sidebar');
    route.sidebar = cookbook.entries.slice();
    const directory = route.sidebar[0];
    if (directory?.type === 'link')
      route.sidebar[0] = { ...directory, href: directory.href + '#' + slug };
    route.pagination = { prev: undefined, next: undefined };
  }
  for (const key of ['prev', 'next'] as const) {
    const link = route.pagination[key];
    if (link && pathLanguage(link.href) !== language) route.pagination[key] = undefined;
  }
});
