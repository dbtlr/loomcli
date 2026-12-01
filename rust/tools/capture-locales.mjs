// Capture locale aliases and parity cases with Node 24 / CLDR 48.
// Pass a cldr-json checkout and its tag (for example, 48.0.0). Cargo reads only the captured files.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { node, icu, cldr } = process.versions;
if (node.split('.')[0] !== '24' || cldr !== '48.0') {
  throw new Error('Run with Node 24 and CLDR 48.');
}

const [source, tag] = process.argv.slice(2);
if (!source || !tag) {
  throw new Error('Pass the cldr-json checkout path and its tag.');
}

const json = (path) => JSON.parse(readFileSync(join(source, path), 'utf8'));
const core = 'cldr-json/cldr-core/supplemental';
const bcp47 = 'cldr-json/cldr-bcp47/bcp47';
const aliases = json(`${core}/aliases.json`).supplemental.metadata.alias;
const likely = json(`${core}/likelySubtags.json`).supplemental.likelySubtags;
const compare = ([a], [b]) => a < b ? -1 : Number(a > b);
const data = new Map();
const cases = new Map();

function canonical(tag) {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

function remember(tag) {
  const result = canonical(tag);
  cases.set(tag, result ?? 'en');
  return result;
}

function put(section, key, value) {
  const stored = (`[${section}]\t` + key).toLowerCase();
  data.set(stored, value.toLowerCase());
}

for (const [key, { _replacement: replacement }] of Object.entries(aliases.languageAlias)) {
  const result = remember(key);
  if (result === undefined) continue;

  const bare = !key.includes('-');
  const expanded = bare ? remember(`${key}-Zzzz`) : undefined;
  if (bare && result === key && expanded?.split('-')[0] !== key) {
    // V8 can return a lowercase bare tag directly where ICU resolves the full alias.
    put('bare-language', key, result);
    put('language', key, expanded.split('-')[0]);
    remember(key.toUpperCase());
    remember(`en-t-${key}`);
  } else if (result.toLowerCase() !== key.toLowerCase()) {
    put('language', key, bare ? result : replacement);
    // ICU recognizes some grandfathered prefixes before applying CLDR's alias rules.
    if (/^[a-z]{2,3}-[A-Z]{2}$/.test(key) && result !== replacement) {
      put('language-prefix', key, result);
      const [language, region] = key.split('-');
      remember(`${language}-Latn-${region}`);
      remember(`${key}-u-ca-gregory`);
    }
  }
}
for (const [key, { _replacement: replacement }] of Object.entries(aliases.scriptAlias)) {
  remember(`en-${key}`);
  put('script', key, replacement);
}
const regionChoices = new Map();
for (const [key, { _replacement: replacement }] of Object.entries(aliases.territoryAlias)) {
  if (remember(`und-${key}`) === undefined) continue;
  const regions = replacement.split(' ');
  put('region', key, regions.join(','));
  if (regions.length > 1) regionChoices.set(key, regions);
}
for (const [key, { _replacement: replacement }] of Object.entries(aliases.variantAlias)) {
  remember(`en-${key}`);
  put('variant', key, replacement);
}

// Only a region offered by some split territory can ever change the answer. Keep the region
// for every maximization key (and the explicit language/script pairs) that changes a choice.
// A script pair whose region differs from its language is stored even when it selects no region,
// so an explicit script cannot accidentally use the language's default.
const offered = new Set([...regionChoices.values()].flat());
for (const key of Object.keys(likely)) {
  if (!/^(?:[a-z]{2,3}|[a-z]{5,8})(?:-[A-Z][a-z]{3})?$/.test(key)) continue;
  const tag = new Intl.Locale(key);
  const region = tag.maximize().region;
  const languageRegion = new Intl.Locale((tag.language ?? 'und')).maximize().region;
  if (!offered.has(region) && !(tag.script && offered.has(languageRegion))) continue;
  if (region === undefined) continue;
  put('likely-region', tag.baseName, region);
  for (const [alias, choices] of regionChoices) {
    if (choices.includes(region) || choices.includes(languageRegion)) remember(`${key}-${alias}`);
  }
}

function extension(kind, key, value) {
  const input = `und-${kind}-${key}-${value}`.toLowerCase();
  const result = remember(input);
  const prefix = `und-${kind}-`;
  if (result === undefined || result === input || !result.startsWith(prefix)) return;
  const response = result.slice(prefix.length);
  put(kind, `${key}-${value}`, response);
}

for (const name of readdirSync(join(source, bcp47))) {
  for (const [kind, keys] of Object.entries(json(`${bcp47}/${name}`).keyword)) {
    for (const [key, record] of Object.entries(keys)) {
      if (record._alias) {
        for (const alias of record._alias.split(' ')) remember(`und-${kind}-${alias}`);
      }
      for (const [name, item] of Object.entries(record)) {
        if (name.startsWith('_') || (!item._preferred && !item._alias)) continue;
        extension(kind, key, name);
        for (const alias of (item._alias ?? '').split(' ').filter(Boolean)) {
          extension(kind, key, alias);
        }
      }
    }
  }
}
for (const alias of Object.keys(aliases.subdivisionAlias)) {
  extension('u', 'sd', alias);
  extension('u', 'rg', alias);
}
for (const tag of [
  'en-posix', 'en-posix-u-va-test', 'en-1901-posix-u-ca-japanese', 'en-t-en-posix',
  'de-t-en-posix-m0', 'de-t-en-posix-m0-ascii', 'de-t-en-posix-a0-12',
  'de-t-m0-names-m0-ascii', 'DE-lAtN-de-u-cA-islamiCC-co-phonebk-a-zE-x-ONE',
  'en-u-foo-foo-kn-ca-gregory-ca-buddhist', 'en-u-11', 'en-u-a1', 'en-u-1a', 'en-u-kn-true-yes',
  'tst-z-foo-a-bar-x-tail', 'en-1901-heploc-alalc97', 'en-aaland-1901', 'und-arevela',
  'sgn-Latn-BR', 'aa-IT-saaho', 'hy-Latn-SU', 'uk-Latn-SU', 'und-Arab-SU', 'en-t-uk-Latn-SU',
  'de-a', 'x-foo', 'root', 'en-Latn-Latn', 'en-cyrl-01', 'zh-yue', 'en-t-m0', 'en-x-a-b',
  'en-u-va-no', 'en-u-va-false', 'en-u-va-yes', 'en-u-zz-yes', 'en-u-va-no-ca-yes',
  'en-u-attr-attr', 'ca-valencia-valencia', 'en-GB-u-rg-suzzzz', 'az-Arab-SU',
]) remember(tag);

const posix = [
  ['de_AT.UTF-8', 'de-AT'], ['C', 'en'], ['C.UTF-8', 'en'], ['POSIX', 'en'],
  ['sr_RS@latin', 'sr-Latn-RS'], ['uz_UZ.UTF-8@cyrillic', 'uz-Cyrl-UZ'],
  ['ks_IN@DEVANAGARI', 'ks-Deva-IN'], ['ca_ES@valencia', 'ca-ES-valencia'],
  ['de_DE@euro', 'de-DE'], ['de_DE@constructor', 'de-DE'], ['iw_IL', 'he-IL'],
  ['sh_BA', 'sr-Latn-BA'], ['deu', 'de'], ['tl', 'fil'], ['not a locale!', 'en'],
];
for (const pair of posix) cases.set(...pair);

const header = `# CLDR ${cldr} aliases from cldr-json ${tag}, captured with Node ${node} (ICU ${icu}). See tools/capture-locales.mjs and locale_data_LICENSE.txt.\n`;
const crate = new URL('../crates/loomcli-core/', import.meta.url);
for (const [file, entries] of [
  ['src/host/locale_aliases.tsv', data],
  ['tests/fixtures/intl-locales.tsv', cases],
]) {
  const lines = [...entries].sort(compare).map((pair) => pair.join('\t')).join('\n');
  writeFileSync(new URL(file, crate), header + lines + '\n');
}
