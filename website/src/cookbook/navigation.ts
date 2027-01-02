import { pathLanguage } from '../project-language.ts';
import { tasks } from './tasks.ts';

const related =
  /^\/(?:typescript|rust)\/(?:cookbook\/|plugins\/format\/|reference\/command-routing\/)/u;

function isCookbookLink(link: HTMLAnchorElement) {
  return (
    link.origin === location.origin && related.test(link.pathname) && !link.pathname.endsWith('.md')
  );
}

/** Search links arrive after setup. They can carry the tested edition but never a recipe return. */
export function applySearchEdition(results: HTMLElement) {
  const edition = new URLSearchParams(location.search).get('edition');
  const tested =
    document.querySelector<HTMLTemplateElement>('template[data-tested]')?.dataset.tested;
  if (!edition || edition !== tested) return;
  for (const link of results.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!isCookbookLink(link)) continue;
    const target = new URL(link.href);
    target.searchParams.set('edition', edition);
    link.href = target.href;
  }
}

/** A shared rule may be opened from a Guide or a bookmark. Only a known recipe can supply a return. */
export function setupCookbook() {
  const available = document.querySelector<HTMLTemplateElement>('template[data-tested]');
  const language = pathLanguage(location.pathname);
  if (!available || !language) return;
  const params = new URLSearchParams(location.search);
  const from = params.get('from');
  const task = tasks.find(
    (entry) =>
      entry.slug === from &&
      '/' + language + '/' + entry.reference.split('#')[0] === location.pathname,
  );
  const back = document.querySelector<HTMLAnchorElement>('[data-recipe-return]');
  const edition = params.get('edition');
  const missing = Boolean(edition && edition !== available.dataset.tested);
  if (missing) {
    document.documentElement.dataset.missingEdition = '';
    available.content.querySelector('[data-requested]')!.textContent = edition;
    // The static template knows the path. Only the browser sees the answer fragment.
    const recovery = available.content.querySelector<HTMLAnchorElement>('[data-available-page]')!;
    const target = new URL(recovery.href, location.href);
    target.hash = location.hash;
    if (task) target.searchParams.set('from', task.slug);
    recovery.href = target.href;
    const heading = document.querySelector('main h1')!;
    heading.textContent = 'This edition is unavailable';
    heading.after(available.content);
    document.title = 'This edition is unavailable · Loom';
    document
      .querySelectorAll('nav.sidebar [aria-current]')
      .forEach((item) => item.removeAttribute('aria-current'));
  }
  // Before the directory existed, the two TypeScript recipes contained the full example.
  if (
    !missing &&
    language === 'typescript' &&
    location.hash &&
    !document.getElementById(location.hash.slice(1)) &&
    /^\/typescript\/cookbook\/(keep-a-script-working|migrate-one-command)\/$/u.test(
      location.pathname,
    )
  ) {
    const example = new URL(location.href);
    example.pathname += 'example/';
    location.replace(example);
    return;
  }
  if (back && task) {
    back.href = '/' + language + '/cookbook/' + task.slug + '/#rule';
    back.textContent = '← Back to ' + task.title;
    back.hidden = false;
  }
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (!isCookbookLink(link)) continue;
    const selector = link.matches('[data-project-language] a');
    const target = new URL(link.href);
    const samePageSection = target.pathname === location.pathname && target.hash;
    if ((selector || samePageSection) && task && back) target.searchParams.set('from', task.slug);
    if (edition && (!missing || selector)) target.searchParams.set('edition', edition);
    if (target.href !== link.href) link.href = target.href;
  }
}
