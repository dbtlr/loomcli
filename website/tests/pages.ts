/** Keep the crawl independent of the routes the site generates. */
export const recipeNames = [
  'keep-a-script-working',
  'change-piped-output',
  'select-fields',
  'stream-json-lines',
  'migrate-one-command',
] as const;

function languagePages(language: string) {
  return [
    `/${language}/getting-started/`,
    `/${language}/guides/build-with-an-agent/`,
    ...(language === 'typescript'
      ? ['/typescript/guides/move-one-command/', '/typescript/guides/add-json-output/']
      : []),
    `/${language}/cookbook/`,
    ...recipeNames.flatMap((name) =>
      ['', 'markdown/', 'example/'].map((part) => `/${language}/cookbook/${name}/${part}`),
    ),
    `/${language}/plugins/format/`,
    `/${language}/reference/command-routing/`,
  ];
}
export const docsPages = ['typescript', 'rust'].flatMap(languagePages);
export const pages = ['/', ...docsPages];
