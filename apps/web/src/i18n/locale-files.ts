/**
 * Discovery of the locale files `locales/{en,ar}/<namespace>.json`. A module adds its strings by
 * adding two files (one per language) and never edits a list: the namespaces below are read from
 * the file names. Pure functions, so the rules are unit tested without Vite.
 */
export const LOCALE_LANGUAGES = ['en', 'ar'] as const;
export type LocaleLanguage = (typeof LOCALE_LANGUAGES)[number];

export interface LocaleFile {
  readonly language: LocaleLanguage;
  readonly namespace: string;
}

/** Reads `.../locales/en/shell.json` into `{ language: 'en', namespace: 'shell' }`; other paths give `undefined`. */
export function parseLocalePath(path: string): LocaleFile | undefined {
  const match = /locales\/(en|ar)\/([^/]+)\.json$/.exec(path);
  const language = match?.[1];
  const namespace = match?.[2];
  return (language === 'en' || language === 'ar') && namespace
    ? { language, namespace }
    : undefined;
}

/** The namespaces present in each language, sorted, from a list of file paths. */
export function discoverNamespaces(paths: Iterable<string>): Record<LocaleLanguage, string[]> {
  const found: Record<LocaleLanguage, Set<string>> = { en: new Set(), ar: new Set() };
  for (const path of paths) {
    const file = parseLocalePath(path);
    if (file) found[file.language].add(file.namespace);
  }
  return { en: [...found.en].sort(), ar: [...found.ar].sort() };
}

/** Groups the contents of discovered files as `{ en: { <namespace>: tree }, ar: { ... } }`. */
export function groupByLanguage<Tree>(
  files: Readonly<Record<string, Tree>>,
): Record<LocaleLanguage, Record<string, Tree>> {
  const grouped: Record<LocaleLanguage, Record<string, Tree>> = { en: {}, ar: {} };
  for (const [path, tree] of Object.entries(files)) {
    const file = parseLocalePath(path);
    if (file) grouped[file.language][file.namespace] = tree;
  }
  return grouped;
}
