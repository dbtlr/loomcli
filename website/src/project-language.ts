export const languages = { typescript: 'TypeScript', rust: 'Rust' } as const;
export type Language = keyof typeof languages;
export const languageIds = Object.keys(languages) as Language[];

export function pathLanguage(pathname: string) {
  const prefix = pathname.split('/')[1];
  return languageIds.find((id) => id === prefix);
}

const preference = 'loom-project-language';

export function preferredLanguage(): Language {
  try {
    const saved = localStorage.getItem(preference);
    return languageIds.find((id) => id === saved) ?? 'typescript';
  } catch {
    return 'typescript';
  }
}

export function rememberLanguage(language: Language) {
  try {
    localStorage.setItem(preference, language);
  } catch {
    // The link still carries the choice when browser storage is disabled.
  }
}
