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
  for (const key of ['prev', 'next'] as const) {
    const link = route.pagination[key];
    if (link && pathLanguage(link.href) !== language) route.pagination[key] = undefined;
  }
});
